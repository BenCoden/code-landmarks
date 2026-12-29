import * as vscode from "vscode";
import { Range } from "./mapModel";

export function linesOf(document: vscode.TextDocument): string[] {
  return document.getText().split(/\r\n|\r|\n/);
}

export function toRange(range: Range): vscode.Range {
  return new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character);
}

export function isInside(uri: vscode.Uri, folder: vscode.Uri): boolean {
  return uri.toString() === folder.toString() || uri.toString().startsWith(folder.toString() + "/");
}

export function canRemember(document: vscode.TextDocument): boolean {
  if (document.isUntitled) {
    void vscode.window.showInformationMessage("Save the file first, so what you add can be remembered.");
    return false;
  }
  return true;
}

/** Where the cursor is. In the indentation of a line, that is the start of its code. */
export function cursorPosition(editor: vscode.TextEditor): vscode.Position {
  const position = editor.selection.active;
  const line = editor.document.lineAt(position.line);
  return line.isEmptyOrWhitespace || position.character >= line.firstNonWhitespaceCharacterIndex
    ? position
    : position.with(undefined, line.firstNonWhitespaceCharacterIndex);
}

export function findEditor(document: vscode.TextDocument): vscode.TextEditor | undefined {
  const active = vscode.window.activeTextEditor;
  if (active?.document === document) {
    return active;
  }
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document === document) {
      return editor;
    }
  }
  return undefined;
}
