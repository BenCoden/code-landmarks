import { createHash } from "node:crypto";
import * as vscode from "vscode";
import { GitRepository } from "./gitApi";
import { CODE_LENGTH } from "./lineMarks";

/** Stands for the version of a file that doesn't exist: a new file before, or a deleted file now. */
export const NO_FILE = "none";

/** Changes when the content of a file changes. Undefined when the file can't be read. */
export async function contentOf(uri: vscode.Uri): Promise<string | undefined> {
  const text = await readText(uri);
  return text === undefined ? undefined : fingerprint(text);
}

/** The content with one character for each byte, whatever its encoding. */
export async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return toText(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

export function toText(bytes: Uint8Array): string {
  // Git can change line endings when it checks out a file, which isn't an edit.
  return Buffer.from(bytes).toString("latin1").replace(/\r\n/g, "\n");
}

export function fingerprint(text: string): string {
  return createHash("sha1").update(text, "latin1").digest("hex");
}

/** A short code for a line. The chance that an edit keeps the code is 1 in 16 million. */
export function lineCode(line: string): string {
  return createHash("sha1").update(line, "latin1").digest("base64").slice(0, CODE_LENGTH);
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
