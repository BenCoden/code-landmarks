// Turns what Git reports into the list of changed files. No VS Code API calls, so it can be unit tested.

export type ChangeKind = "New" | "Changed" | "Renamed" | "Conflict";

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

/** The changed files that still exist, by path. Later lists win when a file is in more than one. */
export function changedFiles(...lists: ReportedChange[][]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const change of lists.flat()) {
    if (DELETED.has(change.status) || change.status === IGNORED) {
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

function folderBelow(path: string, root: string): string {
  return folderOf(path).slice(root.length).replace(/^\//, "");
}

/** The gray text of a row in the list: what happened to the file, and its folder. */
export function describeChange(file: ChangedFile, root: string): string {
  const folder = folderBelow(file.path, root);
  return folder ? `${whatChanged(file)} \u00B7 ${folder}` : whatChanged(file);
}

export function whatChanged(file: ChangedFile): string {
  return file.kind === "Renamed" && nameOf(file.originalPath) !== nameOf(file.path)
    ? "Renamed from " + nameOf(file.originalPath)
    : file.kind === "Renamed" ? "Moved" : file.kind;
}
