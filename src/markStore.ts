import * as vscode from "vscode";
import { Anchor } from "./anchor";
import { ColorName } from "./colors";

export interface StoredMember {
  id: string;
  color: ColorName;
  /** The line with the member's name. Missing before 0.11. */
  anchor?: Anchor;
  /** True when other members had the same name. */
  repeats?: boolean;
}

export interface StoredHighlight {
  color: ColorName;
  anchor: Anchor;
}

export interface StoredMarks {
  members: StoredMember[];
  highlights: StoredHighlight[];
}

const KEY = "marks";

/** Saves marks for each file in VS Code's own storage on this machine. */
export class MarkStore {
  constructor(private readonly memory: vscode.Memento) {}

  read(uri: vscode.Uri): StoredMarks {
    return this.all()[uri.toString()] ?? { members: [], highlights: [] };
  }

  async write(uri: vscode.Uri, marks: StoredMarks): Promise<void> {
    const all = this.all();
    if (marks.members.length === 0 && marks.highlights.length === 0) {
      delete all[uri.toString()];
    } else {
      all[uri.toString()] = marks;
    }
    await this.memory.update(KEY, all);
  }

  /** The marks of every file, by URI. */
  readAll(): Record<string, StoredMarks> {
    return this.all();
  }

  async writeAll(marks: Record<string, StoredMarks>): Promise<void> {
    await this.memory.update(KEY, marks);
  }

  /** Moves the marks of a renamed file, or of every file in a renamed folder. */
  async rename(from: vscode.Uri, to: vscode.Uri): Promise<void> {
    const all = this.all();
    const oldPath = from.toString();
    for (const path of Object.keys(all)) {
      if (path === oldPath || path.startsWith(oldPath + "/")) {
        all[to.toString() + path.slice(oldPath.length)] = all[path];
        delete all[path];
      }
    }
    await this.memory.update(KEY, all);
  }

  private all(): Record<string, StoredMarks> {
    return { ...this.memory.get<Record<string, StoredMarks>>(KEY, {}) };
  }
}
