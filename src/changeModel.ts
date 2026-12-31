// Turns what Git reports into the list of changed files. No VS Code API calls, so it can be unit tested.

export type ChangeKind = "New" | "Changed" | "Renamed" | "Deleted" | "Conflict";

export interface ReportedChange {
  path: string;
  originalPath: string;
  status: number;
}

export interface ChangedFile {
  path: string;
  /** Where the file was before. Differs from the path after a rename. */
  originalPath: string;
  kind: ChangeKind;
}

// Status numbers of the Git extension.
const ADDED = new Set([1, 4, 7, 9]);
const DELETED = new Set([2, 6]);
const RENAMED = new Set([3, 10]);
const IGNORED = 8;
export const UNTRACKED = 7;

/** The changed files, by path. Later lists win when a file is in more than one. */
export function changedFiles(...lists: ReportedChange[][]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const change of lists.flat()) {
    if (change.status === IGNORED) {
      continue;
    }
    files.set(change.path, { path: change.path, originalPath: change.originalPath, kind: kindOf(change.status) });
  }
  return [...files.values()].sort(comparePath);
}

function kindOf(status: number): ChangeKind {
  if (ADDED.has(status)) {
    return "New";
  }
  if (DELETED.has(status)) {
    return "Deleted";
  }
  if (RENAMED.has(status)) {
    return "Renamed";
  }
  // Everything from 12 on is a merge that needs a decision.
  return status >= 12 ? "Conflict" : "Changed";
}

/** Files in the same folder stay together, with the files of a folder before its subfolders. */
function comparePath(a: ChangedFile, b: ChangedFile): number {
  return folderOf(a.path).localeCompare(folderOf(b.path)) || a.path.localeCompare(b.path);
}

export function folderOf(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export interface ChangedFolder<T> {
  /** Several names joined with a slash when a folder holds nothing but one other folder. */
  name: string;
  path: string;
  folders: ChangedFolder<T>[];
  files: T[];
}

/** Puts files in folders below the root. */
export function groupByFolder<T extends { file: ChangedFile }>(rows: T[], root: string): ChangedFolder<T> {
  const top: ChangedFolder<T> = { name: "", path: root, folders: [], files: [] };
  for (const row of rows) {
    let folder = top;
    for (const name of folderBelow(row.file.path, root).split("/").filter(Boolean)) {
      let next = folder.folders.find(function matches(child) { return child.name === name; });
      if (!next) {
        next = { name: name, path: folder.path + "/" + name, folders: [], files: [] };
        folder.folders.push(next);
      }
      folder = next;
    }
    folder.files.push(row);
  }
  top.folders = top.folders.map(joinSingleFolders);
  return top;
}

function joinSingleFolders<T>(folder: ChangedFolder<T>): ChangedFolder<T> {
  const folders = folder.folders.map(joinSingleFolders);
  if (folders.length === 1 && folder.files.length === 0) {
    return { ...folders[0], name: folder.name + "/" + folders[0].name };
  }
  return { ...folder, folders: folders };
}

export interface SameName<T> {
  name: string;
  files: T[];
}

/**
 * Groups files that differ only in what follows the name, such as Order.cs, Order.xsd, and Order.Designer.cs.
 * Expects the files of one folder. A name that only one file has stays as that file.
 */
export function groupByName<T extends { file: { path: string } }>(rows: T[]): (T | SameName<T>)[] {
  const names = new Set<string>();
  for (const row of rows) {
    names.add(withoutExtension(row.file.path).toLowerCase());
  }
  const groups = new Map<string, SameName<T>>();
  for (const row of rows) {
    const own = withoutExtension(row.file.path);
    const name = own.slice(0, sharedLength(own.toLowerCase(), names));
    const group = groups.get(name.toLowerCase()) ?? { name: name, files: [] };
    group.files.push(row);
    groups.set(name.toLowerCase(), group);
  }
  return [...groups.values()].map(unwrapSingle);
}

/** The other files of a folder that are in the same group as this one, by name. */
export function sameNameAs(file: string, folder: string[]): string[] {
  const rows = folder.map(function toRow(name) { return { file: { path: name } }; });
  for (const group of groupByName(rows)) {
    const files = "files" in group ? group.files.map(function nameOfRow(row) { return row.file.path; }) : [];
    if (files.includes(file)) {
      return files.filter(function isOther(name) { return name !== file; }).sort(names.compare);
    }
  }
  return [];
}

/** Without case, and with Step2 before Step10. */
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "accent" });

/**
 * The rows of the list: files and groups from all folders, by name and then by folder.
 * Takes the files that aren't shown too, so the others stay in the same place and group.
 */
export function listByName<T extends { file: ChangedFile }>(rows: T[], isShown: (row: T) => boolean): (T | SameName<T>)[] {
  const folders = new Map<string, T[]>();
  for (const row of rows) {
    const folder = folderOf(row.file.path);
    folders.set(folder, [...folders.get(folder) ?? [], row]);
  }
  const list: (T | SameName<T>)[] = [];
  for (const item of [...folders.values()].flatMap(groupByName<T>).sort(compareItems)) {
    if (!("files" in item)) {
      list.push(...[item].filter(isShown));
      continue;
    }
    const files = item.files.filter(isShown).sort(compareItems);
    if (files.length > 0) {
      list.push(unwrapSingle({ name: item.name, files: files }));
    }
  }
  return list;
}

function compareItems<T extends { file: ChangedFile }>(a: T | SameName<T>, b: T | SameName<T>): number {
  const first = pathOf(a);
  const second = pathOf(b);
  return names.compare(nameOf(first), nameOf(second)) || names.compare(first, second) || first.localeCompare(second);
}

/** For a group, the path that a file with only its name would have. */
function pathOf<T extends { file: ChangedFile }>(item: T | SameName<T>): string {
  return "files" in item ? folderOf(item.files[0].file.path) + "/" + item.name : item.file.path;
}

/** Whether a file of the same folder belongs in the group with this name. */
export function hasGroupName(path: string, name: string): boolean {
  return (withoutExtension(path) + ".").toLowerCase().startsWith(name.toLowerCase() + ".");
}

function unwrapSingle<T>(group: SameName<T>): T | SameName<T> {
  return group.files.length === 1 ? group.files[0] : group;
}

/** The length of the shortest name in the folder that this one starts with, up to a dot. */
function sharedLength(name: string, names: Set<string>): number {
  for (let dot = name.indexOf(".", 1); dot !== -1; dot = name.indexOf(".", dot + 1)) {
    if (names.has(name.slice(0, dot))) {
      return dot;
    }
  }
  return name.length;
}

function withoutExtension(path: string): string {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".");
  // A dot at the start, as in .gitignore, is part of the name.
  return dot > 0 ? name.slice(0, dot) : name;
}

export function folderBelow(path: string, root: string): string {
  return folderOf(path).slice(root.length).replace(/^\//, "");
}

/** The gray text of a row in the list: what happened to the file, and its folder. */
export function describeChange(file: ChangedFile, root: string): string {
  const folder = folderBelow(file.path, root);
  return folder ? `${whatChanged(file)} \u00B7 ${folder}` : whatChanged(file);
}

/** Draws a line through a name. VS Code has no such style for tree rows, so each letter gets a combining line. The longer U+0336 looks like an underline in the Windows font. */
export function strikeThrough(name: string): string {
  return Array.from(name, function strike(letter) { return letter + "\u0335"; }).join("");
}

export function whatChanged(file: ChangedFile): string {
  return file.kind === "Renamed" && nameOf(file.originalPath) !== nameOf(file.path)
    ? "Renamed from " + nameOf(file.originalPath)
    : file.kind === "Renamed" ? "Moved" : file.kind;
}
