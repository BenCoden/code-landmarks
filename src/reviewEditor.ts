import * as vscode from "vscode";
import { ChangesView } from "./changesView";
import { reviewedDecoration } from "./colors";

/** Reviews changed lines from an editor or a diff, and shows which ones are reviewed. */
export class ReviewEditor implements vscode.Disposable {
  private readonly style = reviewedDecoration();
  private readonly subscriptions: vscode.Disposable[];
  private request = 0;

  constructor(private readonly changes: ChangesView) {
    this.subscriptions = [
      this.style,
      changes.onDidChangeTreeData(this.draw, this),
      vscode.window.onDidChangeVisibleTextEditors(this.draw, this)
    ];
  }

  dispose(): void {
    this.request++;
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  markReviewed(): Promise<void> {
    return this.mark(true);
  }

  markNotReviewed(): Promise<void> {
    return this.mark(false);
  }

  private async mark(reviewed: boolean): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      await this.changes.reviewSelection(editor, reviewed);
    }
  }

  private async draw(): Promise<void> {
    const request = ++this.request;
    let hasMarks = false;
    for (const editor of vscode.window.visibleTextEditors) {
      const lines = await this.changes.reviewedLinesIn(editor.document);
      if (request !== this.request) {
        return;
      }
      hasMarks ||= lines.length > 0;
      // Until it is saved, VS Code moves the marks along with the edits.
      if (!editor.document.isDirty) {
        editor.setDecorations(this.style, lines.map(function toRange(line) { return new vscode.Range(line, 0, line, 0); }));
      }
    }
    this.changes.hasMarkedEditors = hasMarks;
  }
}
