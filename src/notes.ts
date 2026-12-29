import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { shiftRange } from "./anchor";
import { COLOR_NAMES, ColorName, noteDecoration } from "./colors";
import { canRemember, cursorPosition, isInside, linesOf, toRange } from "./documents";
import { buildMap, findNodeAt, MapNode, Range } from "./mapModel";
import { matchMembers, MemberMark, shiftMember } from "./memberMarks";
import { anchorLine, anchorMember, locateLine, locateMember, Note, NotePlace, PlacedNote } from "./noteModel";
import { hasText, NoteStore } from "./noteStore";
import { readSymbols } from "./symbols";
import { SymbolSource } from "./symbolSource";

const FIND_AGAIN_DELAY = 300;
const FIRST_COLOR: Record<NotePlace, ColorName> = { member: "yellow", line: "yellow", file: "green", project: "cyan" };

/** A member or line note in an open file. */
interface Tracked {
  note: Note;
  member: MemberMark | undefined;
  /** Where a line note is now. Undefined while its line can't be found. */
  range: Range | undefined;
}

interface OpenFile {
  tracked: Tracked[];
  timer: NodeJS.Timeout | undefined;
}

/** Sticky notes: adds and edits them, marks their lines, and keeps them attached to the code. */
export class Notes implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  private notes: Note[];
  private readonly open = new Map<vscode.TextDocument, OpenFile>();
  private readonly missingFiles = new Set<string>();
  private readonly styles = new Map<ColorName, vscode.TextEditorDecorationType>();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly store: NoteStore, private readonly source: SymbolSource) {
    this.notes = store.read();
    for (const color of COLOR_NAMES) {
      this.styles.set(color, noteDecoration(color));
    }
    this.subscriptions.push(
      this.changed,
      ...this.styles.values(),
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
    for (const file of this.open.values()) {
      clearTimeout(file.timer);
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  /** Every note, with where it is now. */
  placed(): PlacedNote[] {
    const places = new Map<Note, PlacedNote>();
    for (const [document, file] of this.open) {
      const nodes = this.nodesOf(document);
      for (const tracked of file.tracked) {
        const line = lineOf(tracked);
        const position = tracked.member?.node?.symbol.nameRange.start ?? tracked.range?.start;
        places.set(tracked.note, {
          note: tracked.note,
          memberName: tracked.member?.node?.symbol.name,
          line: line ?? tracked.note.anchor?.range.start.line,
          insideOf: tracked.member?.node?.id ?? (position && findNodeAt(nodes, position)?.id),
          // Until the language extension answers, a member note isn't missing.
          unattached: tracked.member ? nodes.length > 0 && !tracked.member.node : line === undefined
        });
      }
    }
    const result: PlacedNote[] = [];
    for (const note of this.notes) {
      result.push(places.get(note) ?? {
        note: note,
        line: note.anchor?.range.start.line,
        unattached: note.uri !== undefined && this.missingFiles.has(note.uri)
      });
    }
    return result;
  }

  /** The notes for each map row, by map id: those on the member and on lines directly inside it. */
  textsByMember(document: vscode.TextDocument): Map<string, string[]> {
    const texts = new Map<string, string[]>();
    for (const placed of this.placed()) {
      if (placed.insideOf && placed.note.uri === document.uri.toString()) {
        texts.set(placed.insideOf, [...texts.get(placed.insideOf) ?? [], placed.note.text]);
      }
    }
    return texts;
  }

  addToProject(): Note {
    return this.add({ place: "project" });
  }

  addToFile(document: vscode.TextDocument): Note | undefined {
    return canRemember(document) ? this.add({ place: "file", uri: document.uri.toString() }) : undefined;
  }

  addToMember(document: vscode.TextDocument, node: MapNode): Note | undefined {
    return canRemember(document) ? this.add({ place: "member", ...memberPlace(document, node) }) : undefined;
  }

  addToLine(document: vscode.TextDocument, line: number): Note | undefined {
    if (document.lineAt(line).isEmptyOrWhitespace) {
      void vscode.window.showInformationMessage("Put the cursor on a line that has code first.");
      return undefined;
    }
    return canRemember(document) ? this.add({ place: "line", ...linePlace(document, line) }) : undefined;
  }

  /** The member under the cursor. Tells the user when there is none. */
  async memberAtCursor(editor: vscode.TextEditor): Promise<MapNode | undefined> {
    const nodes = buildMap(await readSymbols(editor.document.uri), "position", "");
    const node = findNodeAt(nodes, cursorPosition(editor));
    if (!node) {
      void vscode.window.showInformationMessage("Put the cursor in a class, method, or other member first.");
    }
    return node;
  }

  setText(id: string, text: string): void {
    const note = this.find(id);
    if (note) {
      note.text = text;
      this.save();
    }
  }

  setColor(id: string, color: ColorName): void {
    const note = this.find(id);
    if (note) {
      note.color = color;
      this.save();
    }
  }

  removeIfEmpty(id: string): void {
    const note = this.find(id);
    if (note && !hasText(note)) {
      void this.remove(id);
    }
  }

  async remove(id: string): Promise<void> {
    const note = this.find(id);
    if (!note) {
      return;
    }
    const index = this.notes.indexOf(note);
    this.notes.splice(index, 1);
    this.retrack();
    this.save();
    if (!hasText(note)) {
      return;
    }
    const answer = await vscode.window.showInformationMessage("Note deleted.", "Undo");
    if (answer === "Undo") {
      this.notes.splice(index, 0, note);
      this.retrack();
      this.save();
    }
  }

  async goTo(id: string): Promise<void> {
    const note = this.find(id);
    if (!note?.uri) {
      return;
    }
    const uri = vscode.Uri.parse(note.uri);
    let document: vscode.TextDocument;
    try {
      document = await vscode.workspace.openTextDocument(uri);
    } catch {
      this.missingFiles.add(note.uri);
      this.changed.fire();
      void vscode.window.showWarningMessage("That file can't be opened. The note is kept. To move it, open another file and choose Attach Here on the note.");
      return;
    }
    this.missingFiles.delete(note.uri);
    const editor = await vscode.window.showTextDocument(document);
    if (note.place === "file") {
      return;
    }
    this.track(document);
    const tracked = this.open.get(document)?.tracked.find(function matches(item) { return item.note === note; });
    const line = tracked && lineOf(tracked);
    if (line !== undefined) {
      const position = new vscode.Position(line, document.lineAt(line).firstNonWhitespaceCharacterIndex);
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  }

  /** Moves a note whose code is gone to the member or line at the cursor. */
  async attach(id: string, editor: vscode.TextEditor): Promise<void> {
    const note = this.find(id);
    const document = editor.document;
    if (!note || !canRemember(document)) {
      return;
    }
    if (note.place === "file") {
      note.uri = document.uri.toString();
    } else if (note.place === "member") {
      const node = await this.memberAtCursor(editor);
      if (!node) {
        return;
      }
      Object.assign(note, memberPlace(document, node));
    } else {
      const line = editor.selection.active.line;
      if (document.lineAt(line).isEmptyOrWhitespace) {
        void vscode.window.showInformationMessage("Put the cursor on a line that has code first.");
        return;
      }
      Object.assign(note, linePlace(document, line));
    }
    this.retrack();
    this.save();
  }

  /** Every note that has text, for an export. */
  written(): Note[] {
    return structuredClone(this.notes.filter(hasText));
  }

  /** Replaces all notes, after an import. */
  replaceAll(notes: Note[]): void {
    this.notes = notes;
    this.retrack();
    this.save();
  }

  private add(place: Omit<Note, "id" | "text" | "color">): Note {
    const note: Note = { id: randomUUID(), text: "", color: FIRST_COLOR[place.place], ...place };
    // A note that was started and never written is dropped when the next one starts.
    this.notes = this.notes.filter(hasText);
    this.notes.push(note);
    this.retrack();
    this.save();
    return note;
  }

  private find(id: string): Note | undefined {
    return this.notes.find(function matches(note) { return note.id === id; });
  }

  private save(): void {
    void this.store.write(this.notes);
    this.drawAll();
    this.changed.fire();
  }

  private nodesOf(document: vscode.TextDocument): MapNode[] {
    return buildMap(this.source.symbols(document), "position", "");
  }

  /** Starts following notes that were added to an open file, and stops following removed ones. */
  private retrack(): void {
    for (const document of this.open.keys()) {
      this.track(document);
    }
    this.watchSymbols();
  }

  /** Returns true when a member was renamed. */
  private track(document: vscode.TextDocument): boolean {
    const uri = document.uri.toString();
    const file = this.open.get(document) ?? { tracked: [], timer: undefined };
    this.open.set(document, file);
    const before = new Map<Note, Tracked>();
    for (const tracked of file.tracked) {
      before.set(tracked.note, tracked);
    }
    file.tracked = [];
    let lines: string[] | undefined;
    for (const note of this.notes) {
      if (note.uri !== uri || !note.anchor) {
        continue;
      }
      const known = before.get(note);
      if (known && isFound(known)) {
        file.tracked.push(known);
        continue;
      }
      lines ??= linesOf(document);
      const range = note.memberId ? locateMember(lines, note.anchor) : locateLine(lines, note.anchor);
      const repeats = known?.member?.repeats ?? note.memberRepeats;
      const member = note.memberId ? { id: note.memberId, nameAt: range?.start, repeats: repeats } : undefined;
      file.tracked.push({ note: note, member: member, range: member ? undefined : range });
    }
    return this.matchToMembers(document, file);
  }

  private matchToMembers(document: vscode.TextDocument, file: OpenFile): boolean {
    const members: MemberMark[] = [];
    for (const tracked of file.tracked) {
      if (tracked.member) {
        members.push(tracked.member);
      }
    }
    if (members.length === 0 || !this.source.isCurrent(document)) {
      return false;
    }
    const renamed = matchMembers(members, this.nodesOf(document));
    for (const { note, member } of file.tracked) {
      note.memberRepeats = member?.node ? member.repeats : note.memberRepeats;
    }
    return renamed;
  }

  private onEditorsChanged(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      if (!this.open.has(editor.document)) {
        this.track(editor.document);
      }
    }
    this.watchSymbols();
    this.drawAll();
    this.changed.fire();
  }

  private watchSymbols(): void {
    const documents: vscode.TextDocument[] = [];
    for (const [document, file] of this.open) {
      if (file.tracked.length > 0) {
        documents.push(document);
      }
    }
    this.source.want("notes", documents);
  }

  private onSymbolsChanged(document: vscode.TextDocument): void {
    const file = this.open.get(document);
    if (!file) {
      return;
    }
    let renamed = this.matchToMembers(document, file);
    if (!file.tracked.every(isFound)) {
      // Look for the line with the member's name, in case the class around it was renamed.
      renamed = this.track(document) || renamed;
    }
    const isOld = file.tracked.some(function hasOldAnchor({ note, member }) { return member?.node !== undefined && !note.anchor?.uniqueBy; });
    if ((renamed || isOld) && !document.isDirty) {
      this.rememberPlaces(document, file);
      void this.store.write(this.notes);
    }
    this.drawAll();
    this.changed.fire();
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const document = event.document;
    const file = this.open.get(document);
    if (!file || file.tracked.length === 0 || event.contentChanges.length === 0) {
      return;
    }
    for (const change of event.contentChanges) {
      const edit = { range: change.range, text: change.text };
      for (const tracked of file.tracked) {
        if (tracked.member) {
          shiftMember(tracked.member, edit);
        }
        tracked.range = tracked.range && shiftRange(tracked.range, edit);
      }
    }
    let lost = false;
    for (const tracked of file.tracked) {
      if (tracked.range) {
        tracked.range = textOfLine(document, tracked.range.start.line);
      }
      lost ||= !tracked.member && !tracked.range;
    }
    if (lost) {
      // Undo, or pasting cut code somewhere else, can bring the line back.
      clearTimeout(file.timer);
      file.timer = setTimeout(this.findAgain.bind(this, document), FIND_AGAIN_DELAY);
    }
  }

  private findAgain(document: vscode.TextDocument): void {
    this.track(document);
    this.drawAll();
    this.changed.fire();
  }

  private onDocumentSaved(document: vscode.TextDocument): void {
    const file = this.open.get(document);
    if (file && file.tracked.length > 0) {
      this.rememberPlaces(document, file);
      void this.store.write(this.notes);
    }
  }

  private rememberPlaces(document: vscode.TextDocument, file: OpenFile): void {
    const lines = linesOf(document);
    for (const { note, member, range } of file.tracked) {
      const start = member ? member.node && member.nameAt : range?.start;
      if (start && start.line < lines.length) {
        note.anchor = member ? anchorMember(lines, start.line, start.character) : anchorLine(lines, start.line, start.character);
      }
      if (member?.node) {
        note.memberId = member.id;
        note.memberName = member.node.symbol.name;
        note.memberRepeats = member.repeats;
      }
    }
  }

  private onDocumentClosed(document: vscode.TextDocument): void {
    clearTimeout(this.open.get(document)?.timer);
    this.open.delete(document);
    this.watchSymbols();
  }

  private onFilesRenamed(event: vscode.FileRenameEvent): void {
    for (const { oldUri, newUri } of event.files) {
      for (const note of this.notes) {
        if (note.uri && isInside(vscode.Uri.parse(note.uri), oldUri)) {
          note.uri = newUri.toString() + note.uri.slice(oldUri.toString().length);
        }
      }
    }
    this.retrack();
    this.onEditorsChanged();
    void this.store.write(this.notes);
  }

  private drawAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.draw(editor);
    }
  }

  private draw(editor: vscode.TextEditor): void {
    const file = this.open.get(editor.document);
    for (const [color, style] of this.styles) {
      const options: vscode.DecorationOptions[] = [];
      for (const tracked of file?.tracked ?? []) {
        const line = lineOf(tracked);
        if (tracked.note.color === color && line !== undefined && line < editor.document.lineCount) {
          // appendText keeps note text from being read as Markdown.
          const hover = new vscode.MarkdownString().appendText(tracked.note.text || "Empty note");
          options.push({ range: toRange(textOfLine(editor.document, line)), hoverMessage: hover });
        }
      }
      editor.setDecorations(style, options);
    }
  }
}

function lineOf(tracked: Tracked): number | undefined {
  return tracked.member ? tracked.member.nameAt?.line : tracked.range?.start.line;
}

function isFound(tracked: Tracked): boolean {
  return tracked.member ? tracked.member.node !== undefined : tracked.range !== undefined;
}

function textOfLine(document: vscode.TextDocument, line: number): Range {
  const text = document.lineAt(line);
  return { start: { line: line, character: text.firstNonWhitespaceCharacterIndex }, end: { line: line, character: text.text.length } };
}

function memberPlace(document: vscode.TextDocument, node: MapNode): Pick<Note, "uri" | "memberId" | "memberName" | "anchor"> {
  const start = node.symbol.nameRange.start;
  return {
    uri: document.uri.toString(),
    memberId: node.id,
    memberName: node.symbol.name,
    anchor: anchorMember(linesOf(document), start.line, start.character)
  };
}

function linePlace(document: vscode.TextDocument, line: number): Pick<Note, "uri" | "anchor"> {
  return { uri: document.uri.toString(), anchor: anchorLine(linesOf(document), line, 0) };
}
