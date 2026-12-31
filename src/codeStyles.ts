import * as vscode from "vscode";
import { commentDecoration, dimmedDecoration, emphasisDecoration, headingDecoration, labelDecoration, separatorDecoration } from "./colors";
import { COMMENT_COLORS, CommentMark, CommentMarks, EMPHASES, readCommentMarks } from "./commentMarks";
import { readCSharpAttributes } from "./csharpAttributes";
import { BlockEnd, readCSharpBlockEnds } from "./csharpBlocks";
import { toRange } from "./documents";

const TYPING_DELAY = 200;
const SETTINGS = ["dimAttributes", "labelBlocksLongerThan", "commentHeadings", "commentSeparators", "commentColors", "commentEmphasis"];

interface Styles {
  dimmed: vscode.Range[];
  labels: BlockEnd[];
  comments: CommentMarks;
}

/** Changes how C# looks in the editor, without changing the file. */
export class CodeStyles implements vscode.Disposable {
  private readonly dimmed = dimmedDecoration();
  private readonly labels = labelDecoration();
  private readonly headings = headingDecoration();
  private readonly separators = separatorDecoration();
  private readonly commentStyles = [
    ...COMMENT_COLORS.map(function toColor(color) { return { name: color, type: commentDecoration(color) }; }),
    ...EMPHASES.map(function toEmphasis(emphasis) { return { name: emphasis, type: emphasisDecoration(emphasis) }; })
  ];
  private readonly open = new Map<vscode.TextDocument, Styles>();
  private readonly timers = new Map<vscode.TextDocument, NodeJS.Timeout>();
  private readonly subscriptions: vscode.Disposable[];

  constructor() {
    this.subscriptions = [
      this.dimmed,
      this.labels,
      this.headings,
      this.separators,
      ...this.commentStyles.map(function typeOf({ type }) { return type; }),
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
    const { headings, separators, colors, emphasis } = styles.comments;
    editor.setDecorations(this.headings, headings.map(function rangeOf({ range }) { return toRange(range); }));
    editor.setDecorations(this.separators, separators.map(toRange));
    for (const { name, type } of this.commentStyles) {
      editor.setDecorations(type, rangesOf([...colors, ...emphasis], name));
    }
  }

  private onSettingChanged(event: vscode.ConfigurationChangeEvent): void {
    if (SETTINGS.some(function isChanged(name) { return event.affectsConfiguration("codeNotesMap." + name); })) {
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
  const text = document.languageId === "csharp" ? document.getText() : "";
  const settings = vscode.workspace.getConfiguration("codeNotesMap", document);
  const lines = settings.get<number>("labelBlocksLongerThan", 20);
  const { headings, separators, colors, emphasis } = readCommentMarks(document.languageId, text);
  return {
    dimmed: isDimming(document) ? readCSharpAttributes(text).map(toRange) : [],
    labels: lines > 0 ? readCSharpBlockEnds(text, lines) : [],
    comments: {
      headings: settings.get<boolean>("commentHeadings", true) ? headings : [],
      separators: settings.get<boolean>("commentSeparators", true) ? separators : [],
      colors: settings.get<boolean>("commentColors", true) ? colors : [],
      emphasis: settings.get<boolean>("commentEmphasis", true) ? emphasis : []
    }
  };
}

function rangesOf(marks: CommentMark<string>[], style: string): vscode.Range[] {
  return marks.filter(function hasStyle(mark) { return mark.style === style; }).map(function rangeOf({ range }) { return toRange(range); });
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
