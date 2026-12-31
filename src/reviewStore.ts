import * as vscode from "vscode";
import { DeletedFiles, emptyReview, ReviewState } from "./reviewModel";

const KEY = "review";
const DELETED_FILES_KEY = "deletedFiles";

/** Saves what is reviewed and hidden in each repository, in VS Code's own storage on this machine. */
export class ReviewStore {
  private readonly states: Record<string, ReviewState>;

  constructor(private readonly memory: vscode.Memento) {
    this.states = structuredClone(memory.get<Record<string, ReviewState>>(KEY, {}));
  }

  /** The state of a repository. Call save after changing it. */
  of(root: vscode.Uri): ReviewState {
    return this.states[root.toString()] ??= emptyReview();
  }

  deletedFiles(): DeletedFiles {
    return this.memory.get<DeletedFiles>(DELETED_FILES_KEY, "shown");
  }

  async saveDeletedFiles(filter: DeletedFiles): Promise<void> {
    await this.memory.update(DELETED_FILES_KEY, filter);
  }

  async save(): Promise<void> {
    await this.memory.update(KEY, structuredClone(this.states));
  }
}
