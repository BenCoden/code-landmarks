import { createHash } from "node:crypto";
import * as vscode from "vscode";
import { GitRepository } from "./gitApi";

/** Stands for the version of a file that doesn't exist: a new file before, or a deleted file now. */
export const NO_FILE = "none";

/** Changes when the content of a file changes. Undefined when the file can't be read. */
export async function contentOf(uri: vscode.Uri): Promise<string | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    // Git can change line endings when it checks out a file, which isn't an edit.
    const text = Buffer.from(bytes).toString("latin1").replace(/\r\n/g, "\n");
    return createHash("sha1").update(text, "latin1").digest("hex");
  } catch {
    return undefined;
  }
}

/** Reads which version of a file a commit has. A commit never changes, so the answers are kept. */
export class BaseVersions {
  private readonly known = new Map<string, string>();

  async of(repository: GitRepository, commit: string | undefined, uri: vscode.Uri): Promise<string | undefined> {
    if (!commit) {
      return NO_FILE;
    }
    const key = commit + ":" + uri.toString();
    const known = this.known.get(key);
    if (known) {
      return known;
    }
    try {
      const version = (await repository.getObjectDetails(commit, uri.fsPath)).object;
      this.known.set(key, version);
      return version;
    } catch {
      return undefined;
    }
  }
}
