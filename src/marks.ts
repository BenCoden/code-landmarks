import * as vscode from "vscode";
import { Anchor, capture, locate, shiftRange, subtract } from "./anchor";
import { COLOR_NAMES, ColorName, highlightDecoration, isColorName, memberDecoration, pickColor } from "./colors";
import { canRemember, cursorPosition, isInside, linesOf, toRange } from "./documents";
import { buildMap, findNodeAt, MapNode, Range } from "./mapModel";
import { MarkStore } from "./markStore";
import { matchMembers, MemberMark, shiftMember } from "./memberMarks";
import { anchorMember, locateMember } from "./noteModel";
import { readSymbols } from "./symbols";
import { SymbolSource } from "./symbolSource";

const FIND_AGAIN_DELAY = 300;

interface Highlight {
  color: ColorName;
  anchor: Anchor;
  /** Where the highlight is now. Undefined while its code can't be found. */
  range: Range | undefined;
}

interface Mark extends MemberMark {
  color: ColorName;
  anchor?: Anchor;
}

interface FileMarks {
  members: Mark[];
  highlights: Highlight[];
  timer: NodeJS.Timeout | undefined;
}

/** Member colors and highlights: applies them, draws them, and keeps them in place. */
export class Marks implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.TextDocument>();
  readonly onDidChange = this.changed.event;

  private readonly open = new Map<vscode.TextDocument, FileMarks>();
  private readonly memberStyles = new Map<ColorName, vscode.TextEditorDecorationType>();
  private readonly highlightStyles = new Map<ColorName, vscode.TextEditorDecorationType>();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly store: MarkStore, private readonly source: SymbolSource) {
    for (const color of COLOR_NAMES) {
      this.memberStyles.set(color, memberDecoration(color));
      this.highlightStyles.set(color, highlightDecoration(color));
    }
    this.subscriptions.push(
      this.changed,
      ...this.memberStyles.values(),
      ...this.highlightStyles.values(),
      source.onDidChange(this.onSymbolsChanged, this),
      vscode.window.onDidChangeVisibleTextEditors(this.onEditorsChanged, this),
      vscode.workspace.onDidChangeTextDocument(this.onDocumentChanged, this),
      vscode.workspace.onDidSaveTextDocument(this.onDocumentSaved, this),
      vscode.workspace.onDidCloseTextDocument(this.onDocumentClosed, this),
      vscode.workspace.onDidRenameFiles(this.onFilesRenamed, this)
    );
    this.onEditorsChanged();
  }

  dispose(): void {
    for (const marks of this.open.values()) {
      clearTimeout(marks.timer);
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  memberColor(document: vscode.TextDocument, node: MapNode): ColorName | undefined {
    return this.open.get(document)?.members.find(function matches(mark) { return mark.node !== undefined && mark.id === node.id; })?.color;
  }

  async colorMember(document: vscode.TextDocument, node: MapNode, color: ColorName | "none"): Promise<void> {
    const marks = this.marksFor(document);
    marks.members = marks.members.filter(function isOther(mark) { return mark.id !== node.id; });
    if (color !== "none") {
      marks.members.push({ id: node.id, color: color, node: node, nameAt: node.symbol.nameRange.start });
    }
    if (this.source.isCurrent(document)) {
      matchMembers(marks.members, this.nodesOf(document));
    }
    await this.save(document, marks);
    this.watchSymbols();
    this.refresh(document);
  }

  async colorMemberAtCursor(color?: unknown): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !canRemember(editor.document)) {
      return;
    }
    const nodes = buildMap(await readSymbols(editor.document.uri), "position", "");
    const node = findNodeAt(nodes, cursorPosition(editor));
    if (!node) {
      void vscode.window.showInformationMessage(nodes.length > 0
        ? "Put the cursor in a class, method, or other member first."
        : "No classes or methods found in this file. If you just opened it, wait a moment and try again.");
      return;
    }
    await this.askMemberColor(editor.document, node, color);
  }

  async askMemberColor(document: vscode.TextDocument, node: MapNode, color?: unknown): Promise<void> {
    if (!canRemember(document)) {
      return;
    }
    const picked = isColorName(color) || color === "none" ? color : await pickColor("Color " + node.symbol.name, "No color");
    if (picked) {
      await this.colorMember(document, node, picked);
    }
  }

  /** Colors the selection. With no selection, changes or removes the highlight under the cursor. */
  async highlight(color?: unknown): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !canRemember(editor.document)) {
      return;
    }
    const document = editor.document;
    const selections: Range[] = [];
    for (const selection of editor.selections) {
      const range = selection.isEmpty ? this.highlightAt(document, selection.active)?.range : selection;
      if (range) {
        selections.push({ start: toPlain(range.start), end: toPlain(range.end) });
      }
    }
    if (selections.length === 0) {
      void vscode.window.showInformationMessage("Select the code to highlight first.");
      return;
    }
    const version = document.version;
    const picked = isColorName(color) || color === "none" ? color : await pickColor("Highlight", "Remove highlight");
    if (!picked || version !== document.version) {
      return;
    }
    const marks = this.marksFor(document);
    for (const range of selections) {
      marks.highlights = cutOut(marks.highlights, range);
      if (picked !== "none") {
        marks.highlights.push({ color: picked, anchor: capture(linesOf(document), range), range: range });
      }
    }
    await this.save(document, marks);
    this.refresh(document);
  }

  async clearFile(): Promise<void> {
    const document = vscode.window.activeTextEditor?.document;
    if (!document) {
      return;
    }
    const marks = this.marksFor(document);
    if (marks.members.length === 0 && marks.highlights.length === 0) {
      void vscode.window.showInformationMessage("This file has no colors or highlights.");
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      "Remove all member colors and highlights from this file?", { modal: true }, "Remove"
    );
    if (answer !== "Remove") {
      return;
    }
    marks.members = [];
    marks.highlights = [];
    await this.save(document, marks);
    this.watchSymbols();
    this.refresh(document);
  }

  private highlightAt(document: vscode.TextDocument, position: vscode.Position): Highlight | undefined {
    function covers(highlight: Highlight): boolean {
      return highlight.range !== undefined && toRange(highlight.range).contains(position);
    }
    return this.marksFor(document).highlights.find(covers);
  }

  private marksFor(document: vscode.TextDocument): FileMarks {
    let marks = this.open.get(document);
    if (!marks) {
      const stored = this.store.read(document.uri);
      const lines = linesOf(document);
      const highlights: Highlight[] = [];
      for (const { color, anchor } of stored.highlights) {
        highlights.push({ color: color, anchor: anchor, range: locate(lines, anchor) });
      }
      const members: Mark[] = [];
      for (const { id, color, anchor, repeats } of stored.members) {
        members.push({ id: id, color: color, anchor: anchor, repeats: repeats, nameAt: anchor && locateMember(lines, anchor)?.start });
      }
      marks = { members: members, highlights: highlights, timer: undefined };
      this.open.set(document, marks);
    }
    return marks;
  }

  /** Reads the saved marks again, after an import. */
  reload(): void {
    for (const marks of this.open.values()) {
      clearTimeout(marks.timer);
    }
    this.open.clear();
    this.onEditorsChanged();
    for (const document of this.open.keys()) {
      if (this.source.isCurrent(document)) {
        this.onSymbolsChanged(document);
      }
      this.changed.fire(document);
    }
  }

  private onEditorsChanged(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.marksFor(editor.document);
    }
    this.watchSymbols();
    for (const editor of vscode.window.visibleTextEditors) {
      this.draw(editor);
    }
  }

  private watchSymbols(): void {
    const documents: vscode.TextDocument[] = [];
    for (const [document, marks] of this.open) {
      if (marks.members.length > 0) {
        documents.push(document);
      }
    }
    this.source.want("marks", documents);
  }

  private onSymbolsChanged(document: vscode.TextDocument): void {
    const marks = this.open.get(document);
    if (!marks || marks.members.length === 0) {
      return;
    }
    const nodes = this.nodesOf(document);
    let changed = matchMembers(marks.members, nodes);
    if (marks.members.some(isLost)) {
      // Undo, or pasting cut code somewhere else, can bring the member back.
      const lines = linesOf(document);
      for (const mark of marks.members.filter(isLost)) {
        mark.nameAt = mark.anchor && locateMember(lines, mark.anchor)?.start;
      }
      changed = matchMembers(marks.members, nodes) || changed;
    }
    const isOld = marks.members.some(function hasNoAnchor(mark) { return mark.node !== undefined && !mark.anchor; });
    if ((changed || isOld) && !document.isDirty) {
      void this.save(document, marks);
    }
    this.refresh(document);
  }

  private nodesOf(document: vscode.TextDocument): MapNode[] {
    return buildMap(this.source.symbols(document), "position", "");
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const marks = this.open.get(event.document);
    if (!marks || event.contentChanges.length === 0) {
      return;
    }
    let lost = false;
    for (const change of event.contentChanges) {
      const edit = { range: change.range, text: change.text };
      for (const member of marks.members) {
        shiftMember(member, edit);
      }
      for (const highlight of marks.highlights) {
        highlight.range = highlight.range && shiftRange(highlight.range, edit);
      }
    }
    for (const highlight of marks.highlights) {
      lost ||= highlight.range === undefined;
    }
    if (lost) {
      // Undo, or pasting cut code somewhere else, can bring the code back.
      clearTimeout(marks.timer);
      marks.timer = setTimeout(this.findAgain.bind(this, event.document, marks), FIND_AGAIN_DELAY);
    }
    this.refreshHighlights(event.document, marks);
  }

  private findAgain(document: vscode.TextDocument, marks: FileMarks): void {
    const lines = linesOf(document);
    for (const highlight of marks.highlights) {
      highlight.range ??= locate(lines, highlight.anchor);
    }
    this.refreshHighlights(document, marks);
  }

  private onDocumentSaved(document: vscode.TextDocument): void {
    const marks = this.open.get(document);
    if (marks && (marks.members.length > 0 || marks.highlights.length > 0)) {
      void this.save(document, marks);
    }
  }

  private onDocumentClosed(document: vscode.TextDocument): void {
    clearTimeout(this.open.get(document)?.timer);
    this.open.delete(document);
    this.watchSymbols();
  }

  private async onFilesRenamed(event: vscode.FileRenameEvent): Promise<void> {
    for (const file of event.files) {
      await this.store.rename(file.oldUri, file.newUri);
    }
    // VS Code reopens a renamed file as a new document, sometimes before this event.
    for (const document of [...this.open.keys()]) {
      if (event.files.some(function covers(file) { return isInside(document.uri, file.newUri); })) {
        this.open.delete(document);
      }
    }
    this.onEditorsChanged();
    for (const document of this.open.keys()) {
      this.changed.fire(document);
    }
  }

  private async save(document: vscode.TextDocument, marks: FileMarks): Promise<void> {
    const lines = linesOf(document);
    for (const highlight of marks.highlights) {
      if (highlight.range) {
        highlight.anchor = capture(lines, highlight.range);
      }
    }
    for (const mark of marks.members) {
      if (mark.node && mark.nameAt && mark.nameAt.line < lines.length) {
        mark.anchor = anchorMember(lines, mark.nameAt.line, mark.nameAt.character);
      }
    }
    await this.store.write(document.uri, {
      members: marks.members.map(function toStored(mark) {
        return { id: mark.id, color: mark.color, anchor: mark.anchor, repeats: mark.repeats };
      }),
      highlights: marks.highlights.map(function toStored(item) { return { color: item.color, anchor: item.anchor }; })
    });
  }

  private refresh(document: vscode.TextDocument): void {
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) {
        this.draw(editor);
      }
    }
    this.changed.fire(document);
  }

  private refreshHighlights(document: vscode.TextDocument, marks: FileMarks): void {
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) {
        this.drawHighlights(editor, marks);
      }
    }
  }

  private draw(editor: vscode.TextEditor): void {
    const marks = this.open.get(editor.document);
    if (!marks) {
      return;
    }
    for (const [color, style] of this.memberStyles) {
      const ranges: vscode.Range[] = [];
      for (const mark of marks.members) {
        if (mark.color === color && mark.node) {
          ranges.push(toRange(mark.node.symbol.range));
        }
      }
      editor.setDecorations(style, ranges);
    }
    this.drawHighlights(editor, marks);
  }

  private drawHighlights(editor: vscode.TextEditor, marks: FileMarks): void {
    for (const [color, style] of this.highlightStyles) {
      const ranges: vscode.Range[] = [];
      for (const highlight of marks.highlights) {
        if (highlight.color === color && highlight.range) {
          ranges.push(toRange(highlight.range));
        }
      }
      editor.setDecorations(style, ranges);
    }
  }

  /** For integration tests. */
  snapshot(document: vscode.TextDocument): { members: string[]; highlights: string[] } {
    const marks = this.marksFor(document);
    const members: string[] = [];
    for (const mark of marks.members) {
      members.push(mark.color + " " + (mark.node?.symbol.name ?? "missing"));
    }
    const highlights: string[] = [];
    for (const highlight of marks.highlights) {
      highlights.push(highlight.color + " " + (highlight.range ? document.getText(toRange(highlight.range)) : "missing"));
    }
    return { members: members, highlights: highlights };
  }
}

function isLost(mark: Mark): boolean {
  return mark.node === undefined;
}

function cutOut(highlights: Highlight[], cut: Range): Highlight[] {
  const result: Highlight[] = [];
  for (const highlight of highlights) {
    if (!highlight.range) {
      result.push(highlight);
      continue;
    }
    for (const part of subtract(highlight.range, cut)) {
      result.push({ color: highlight.color, anchor: highlight.anchor, range: part });
    }
  }
  return result;
}

function toPlain(position: { line: number; character: number }): { line: number; character: number } {
  return { line: position.line, character: position.character };
}
