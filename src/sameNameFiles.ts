import * as vscode from "vscode";
import { sameNameAs } from "./changeModel";

const READ_DELAY = 100;

/** Keeps the other files in the folder of the open file that share its name, such as Order.xsd for Order.cs. */
export class SameNameFiles implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  private file: vscode.Uri | undefined;
  private found: vscode.Uri[] = [];
  private watcher: vscode.FileSystemWatcher | undefined;
  private folder = "";
  private timer: NodeJS.Timeout | undefined;
  private request = 0;

  dispose(): void {
    clearTimeout(this.timer);
    this.request++;
    this.watcher?.dispose();
    this.changed.dispose();
  }

  /** Sets the open file. Without one, nothing is watched. */
  want(file: vscode.Uri | undefined): void {
    if (file?.toString() === this.file?.toString()) {
      return;
    }
    this.file = file;
    this.found = [];
    this.watchFolder();
    void this.read();
  }

  files(): vscode.Uri[] {
    return this.found;
  }

  private watchFolder(): void {
    const folder = this.file && vscode.Uri.joinPath(this.file, "..");
    if ((folder?.toString() ?? "") === this.folder) {
      return;
    }
    this.watcher?.dispose();
    this.watcher = undefined;
    this.folder = folder?.toString() ?? "";
    if (folder && vscode.workspace.fs.isWritableFileSystem(folder.scheme) !== undefined) {
      // Not for changes inside files. A rename is a deleted and a new file.
      this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "*"), false, true, false);
      this.watcher.onDidCreate(this.readSoon, this);
      this.watcher.onDidDelete(this.readSoon, this);
    }
  }

  /** Once for many files, such as after switching the branch. */
  private readSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.read.bind(this), READ_DELAY);
  }

  private async read(): Promise<void> {
    clearTimeout(this.timer);
    const request = ++this.request;
    const found = this.file ? await findSameName(this.file) : [];
    if (request === this.request && found.join("\n") !== this.found.join("\n")) {
      this.found = found;
      this.changed.fire();
    }
  }
}

async function findSameName(file: vscode.Uri): Promise<vscode.Uri[]> {
  const folder = vscode.Uri.joinPath(file, "..");
  try {
    const entries = await vscode.workspace.fs.readDirectory(folder);
    const names = entries.filter(isFile).map(function nameOf([name]) { return name; });
    return sameNameAs(file.path.slice(file.path.lastIndexOf("/") + 1), names).map(function toUri(name) { return vscode.Uri.joinPath(folder, name); });
  } catch {
    // A file that isn't saved yet, or an older version from Git, has no folder to read.
    return [];
  }
}

function isFile([, type]: [string, vscode.FileType]): boolean {
  return (type & vscode.FileType.File) !== 0;
}
