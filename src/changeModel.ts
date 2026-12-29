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

/** The gray text of a row: what happened to the file and its folder. */
export function describeChange(file: ChangedFile, root: string): string {
  const folder = folderOf(file.path).slice(root.length).replace(/^\//, "");
  const what = file.kind === "Renamed" && nameOf(file.originalPath) !== nameOf(file.path)
    ? "Renamed from " + nameOf(file.originalPath)
    : file.kind === "Renamed" ? "Moved" : file.kind;
  return folder ? `${what} \u00B7 ${folder}` : what;
}
