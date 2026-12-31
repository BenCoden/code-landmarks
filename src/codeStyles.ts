import * as vscode from "vscode";
import { dimmedDecoration } from "./colors";
import { readCSharpAttributes } from "./csharpAttributes";
import { toRange } from "./documents";

const TYPING_DELAY = 200;

/** Changes how C# looks in the editor, without changing the file. */
export class CodeStyles implements vscode.Disposable {
  private readonly dimmed = dimmedDecoration();
  /** What is dimmed in the open documents. */
  private readonly attributes = new Map<vscode.TextDocument, vscode.Range[]>();
  private readonly timers = new Map<vscode.TextDocument, NodeJS.Timeout>();
  private readonly subscriptions: vscode.Disposable[];

  constructor() {
    this.subscriptions = [
      this.dimmed,
      vscode.window.onDidChangeVisibleTextEditors(this.drawAll, this),
      vscode.window.onDidChangeActiveColorTheme(this.readAgain, this),
      vscode.workspace.onDidChangeConfiguration(this.onSettingChanged, this),
      vscode.workspace.onDidChangeTextDocument(this.onDocumentChanged, this),
      vscode.workspace.onDidCloseTextDocument(this.forget, this)
    ];
    this.drawAll();
  }

  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  /** What is dimmed in a file, for tests. Decorations can't be read back from an editor. */
  dimmedRanges(document: vscode.TextDocument): vscode.Range[] {
    return this.attributes.get(document) ?? [];
  }

  private readAgain(): void {
    this.attributes.clear();
    this.drawAll();
  }

  private drawAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.draw(editor);
    }
  }

  private draw(editor: vscode.TextEditor): void {
    const document = editor.document;
    let attributes = this.attributes.get(document);
    if (!attributes) {
      attributes = document.languageId === "csharp" && isDimming(document) ? readCSharpAttributes(document.getText()).map(toRange) : [];
      this.attributes.set(document, attributes);
    }
    editor.setDecorations(this.dimmed, attributes);
  }

  private onSettingChanged(event: vscode.ConfigurationChangeEvent): void {
    if (event.affectsConfiguration("codeNotesMap.dimAttributes")) {
      this.readAgain();
    }
  }

  private onDocumentChanged({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    if (document.languageId !== "csharp" || contentChanges.length === 0) {
      return;
    }
    // Meanwhile, VS Code moves what is drawn along with the text.
    clearTimeout(this.timers.get(document));
    this.timers.set(document, setTimeout(this.onTypingStopped.bind(this, document), TYPING_DELAY));
  }

  private onTypingStopped(document: vscode.TextDocument): void {
    this.timers.delete(document);
    this.attributes.delete(document);
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) {
        this.draw(editor);
      }
    }
  }

  private forget(document: vscode.TextDocument): void {
    clearTimeout(this.timers.get(document));
    this.timers.delete(document);
    this.attributes.delete(document);
  }
}

/** Lower contrast would work against a high contrast theme. */
function isDimming(document: vscode.TextDocument): boolean {
  const theme = vscode.window.activeColorTheme.kind;
  return theme !== vscode.ColorThemeKind.HighContrast && theme !== vscode.ColorThemeKind.HighContrastLight
    && vscode.workspace.getConfiguration("codeNotesMap", document).get<boolean>("dimAttributes", true);
}
