import * as vscode from "vscode";
import { Note } from "./noteModel";

const KEY = "notes";

/** Saves notes in VS Code's own storage on this machine. */
export class NoteStore {
  constructor(private readonly memory: vscode.Memento) {}

  read(): Note[] {
    return structuredClone(this.memory.get<Note[]>(KEY, []));
  }

  async write(notes: Note[]): Promise<void> {
    await this.memory.update(KEY, structuredClone(notes.filter(hasText)));
  }
}

export function hasText(note: Note): boolean {
  return note.text.trim() !== "";
}
