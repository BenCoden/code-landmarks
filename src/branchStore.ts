import * as vscode from "vscode";
import { BranchChoices } from "./branchChoice";

const KEY = "branchesToCompare";

/** Saves the chosen branches of each repository, in VS Code's own storage on this machine. */
export class BranchStore {
  constructor(private readonly memory: vscode.Memento) {}

  of(root: vscode.Uri): BranchChoices {
    return this.all()[root.toString()] ?? { only: [] };
  }

  async save(root: vscode.Uri, choices: BranchChoices): Promise<void> {
    await this.memory.update(KEY, { ...this.all(), [root.toString()]: choices });
  }

  private all(): Record<string, BranchChoices> {
    return this.memory.get<Record<string, BranchChoices>>(KEY, {});
  }
}
