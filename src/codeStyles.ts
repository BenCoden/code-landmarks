import * as vscode from "vscode";
import { dimmedDecoration, labelDecoration } from "./colors";
import { readCSharpAttributes } from "./csharpAttributes";
import { BlockEnd, readCSharpBlockEnds } from "./csharpBlocks";
import { toRange } from "./documents";

const TYPING_DELAY = 200;

interface Styles {
  dimmed: vscode.Range[];
  labels: BlockEnd[];
}

/** Changes how C# looks in the editor, without changing the file. */
export class CodeStyles implements vscode.Disposable {
  private readonly dimmed = dimmedDecoration();
  private readonly labels = labelDecoration();
  private readonly open = new Map<vscode.TextDocument, Styles>();
  private readonly timers = new Map<vscode.TextDocument, NodeJS.Timeout>();
  private readonly subscriptions: vscode.Disposable[];

  constructor() {
    this.subscriptions = [
      this.dimmed,
      this.labels,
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

  /** What is drawn in a file, for tests. Decorations can't be read back from an editor. */
  stylesOf(document: vscode.TextDocument): Styles | undefined {
    return this.open.get(document);
  }

  private readAgain(): void {
    this.open.clear();
    this.drawAll();
  }

  private drawAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.draw(editor);
    }
  }

  private draw(editor: vscode.TextEditor): void {
    const document = editor.document;
    let styles = this.open.get(document);
    if (!styles) {
      styles = readStyles(document);
      this.open.set(document, styles);
    }
    editor.setDecorations(this.dimmed, styles.dimmed);
    editor.setDecorations(this.labels, styles.labels.map(labelOption));
  }

  private onSettingChanged(event: vscode.ConfigurationChangeEvent): void {
    if (event.affectsConfiguration("codeNotesMap.dimAttributes") || event.affectsConfiguration("codeNotesMap.labelBlocksLongerThan")) {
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
    this.open.delete(document);
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) {
        this.draw(editor);
      }
    }
  }

  private forget(document: vscode.TextDocument): void {
    clearTimeout(this.timers.get(document));
    this.timers.delete(document);
    this.open.delete(document);
  }
}

function readStyles(document: vscode.TextDocument): Styles {
  if (document.languageId !== "csharp") {
    return { dimmed: [], labels: [] };
  }
  const text = document.getText();
  const lines = vscode.workspace.getConfiguration("codeNotesMap", document).get<number>("labelBlocksLongerThan", 20);
  return {
    dimmed: isDimming(document) ? readCSharpAttributes(text).map(toRange) : [],
    labels: lines > 0 ? readCSharpBlockEnds(text, lines) : []
  };
}

function labelOption({ line, character, label }: BlockEnd): vscode.DecorationOptions {
  return { range: new vscode.Range(line, character, line, character), renderOptions: { after: { contentText: label } } };
}

/** Lower contrast would work against a high contrast theme. */
function isDimming(document: vscode.TextDocument): boolean {
  const theme = vscode.window.activeColorTheme.kind;
  return theme !== vscode.ColorThemeKind.HighContrast && theme !== vscode.ColorThemeKind.HighContrastLight
    && vscode.workspace.getConfiguration("codeNotesMap", document).get<boolean>("dimAttributes", true);
}
