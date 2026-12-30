import * as vscode from "vscode";
import { nameOf } from "./changeModel";
import { RevertStep } from "./revertModel";

const KEPT = 10;
const LIST = "revert.json";

/** One reverted file, with everything needed to put it back. */
export interface SavedFile {
  /** Where the file was. */
  uri: string;
  /** Where the revert put it. Differs from the first after a rename. */
  revertedUri: string;
  step: RevertStep;
  /** The version before, as the name of a file in the backup. Undefined when there was none. */
  content?: string;
  /** The permissions before. */
  mode?: number;
  /** The fingerprint of what the revert left. Undefined when it left no file. */
  left?: string;
  /** The text with unsaved edits, as the name of a file in the backup. */
  unsaved?: string;
  root: string;
  /** What was staged before and after, when the revert changed that. */
  staged?: { paths: string[]; before: string[]; after: string[] };
}

export interface SavedRevert {
  folder: vscode.Uri;
  files: SavedFile[];
}

/** Keeps what the last reverts replaced, so they can be undone after a restart too. */
export class RevertBackup {
  constructor(private readonly storage: vscode.Uri) {}

  async create(): Promise<vscode.Uri> {
    const names = await this.names();
    for (const old of names.slice(0, Math.max(0, names.length - KEPT + 1))) {
      await this.remove(vscode.Uri.joinPath(this.storage, old));
    }
    // Names sort by time. A second revert in the same millisecond can't happen, because each one is saved first.
    const folder = vscode.Uri.joinPath(this.storage, new Date().toISOString().replace(/:/g, "-"));
    await vscode.workspace.fs.createDirectory(folder);
    return folder;
  }

  /** Returns the name to find it again. The original name stays in there, for people who look in the folder. */
  async keep(folder: vscode.Uri, index: number, uri: vscode.Uri, content: Uint8Array, suffix = ""): Promise<string> {
    const name = `${index + 1}${suffix}-${nameOf(uri.path)}`;
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, name), content);
    return name;
  }

  read(revert: SavedRevert, name: string): Thenable<Uint8Array> {
    return vscode.workspace.fs.readFile(vscode.Uri.joinPath(revert.folder, name));
  }

  async save(revert: SavedRevert): Promise<void> {
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(revert.folder, LIST), Buffer.from(JSON.stringify(revert.files, undefined, 2)));
  }

  /** The newest one that isn't undone. */
  async last(): Promise<SavedRevert | undefined> {
    for (const name of (await this.names()).reverse()) {
      const folder = vscode.Uri.joinPath(this.storage, name);
      try {
        const files = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, LIST))).toString("utf8")) as SavedFile[];
        if (files.length > 0) {
          return { folder: folder, files: files };
        }
      } catch {
        // VS Code was closed before anything was reverted.
      }
    }
    return undefined;
  }

  async remove(folder: vscode.Uri): Promise<void> {
    await vscode.workspace.fs.delete(folder, { recursive: true });
  }

  private async names(): Promise<string[]> {
    try {
      const entries = await vscode.workspace.fs.readDirectory(this.storage);
      return entries.map(function nameIn([name]) { return name; }).sort();
    } catch {
      return [];
    }
  }
}
