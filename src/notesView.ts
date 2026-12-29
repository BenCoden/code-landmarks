import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { COLOR_NAMES, ColorName, isColorName, noteColor } from "./colors";
import { cursorPosition } from "./documents";
import { buildMap, findNodeAt } from "./mapModel";
import { findEditor, MapView } from "./mapView";
import { groupByFile, groupForCursor, NoteGroup, PlacedNote } from "./noteModel";
import { Notes } from "./notes";
import { SymbolSource } from "./symbolSource";

interface Card {
  id: string;
  title: string;
  text: string;
  color: string;
  canOpen: boolean;
  unattached: boolean;
}

interface CardGroup {
  title: string;
  cards: Card[];
}

type Message =
  | { type: "ready" }
  | { type: "add" }
  | { type: "text"; id: string; text: string }
  | { type: "color"; id: string; color: string }
  | { type: "leave" | "remove" | "goTo" | "attach"; id: string };

/** The Notes section under the map. */
export class NotesView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private ready = false;
  private focusNext: string | undefined;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly notes: Notes,
    private readonly map: MapView,
    private readonly source: SymbolSource
  ) {
    this.subscriptions.push(
      vscode.window.registerWebviewViewProvider("codeNotesMap.notes", this),
      vscode.window.onDidChangeActiveTextEditor(this.refresh, this),
      vscode.window.onDidChangeTextEditorSelection(this.refresh, this),
      source.onDidChange(this.update, this),
      notes.onDidChange(this.update, this)
    );
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.ready = false;
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.onDidReceiveMessage(this.onMessage, this);
    view.onDidChangeVisibility(this.refresh, this);
    view.onDidDispose(this.onViewClosed, this);
    view.webview.html = page(view.webview, media);
  }

  /** Opens the Notes section with the cursor in a note. */
  async edit(id: string): Promise<void> {
    this.focusNext = id;
    await vscode.commands.executeCommand("codeNotesMap.notes.focus");
    this.update();
  }

  private onViewClosed(): void {
    this.view = undefined;
    this.ready = false;
    this.refresh();
  }

  private refresh(): void {
    const document = this.map.currentDocument();
    this.source.want("notesView", document && this.view?.visible ? [document] : []);
    this.update();
  }

  private update(): void {
    if (!this.view?.visible || !this.ready) {
      return;
    }
    void this.view.webview.postMessage({ type: "notes", ...this.content(), focus: this.focusNext });
    this.focusNext = undefined;
  }

  private content(): { here: CardGroup[]; all: CardGroup[]; count: number } {
    const placed = this.notes.placed();
    const document = this.map.currentDocument();
    const editor = document && findEditor(document);
    const nodes = document ? buildMap(this.source.symbols(document), "position", "") : [];
    const node = editor && findNodeAt(nodes, cursorPosition(editor));
    const here = groupForCursor(
      placed,
      document?.uri.toString(),
      node?.id,
      editor?.selection.active.line
    );
    return { here: here.map(toCards), all: groupByFile(placed, pathOf).map(toCards), count: placed.length };
  }

  private onMessage(message: Message): void {
    switch (message.type) {
      case "ready":
        this.ready = true;
        this.refresh();
        break;
      case "add":
        void vscode.commands.executeCommand("codeNotesMap.addNote");
        break;
      case "text":
        this.notes.setText(message.id, message.text);
        break;
      case "color":
        if (isColorName(message.color)) {
          this.notes.setColor(message.id, message.color);
        }
        break;
      case "leave":
        this.notes.removeIfEmpty(message.id);
        break;
      case "remove":
        void this.notes.remove(message.id);
        break;
      case "goTo":
        void this.notes.goTo(message.id);
        break;
      case "attach":
        void this.attach(message.id);
        break;
    }
  }

  private async attach(id: string): Promise<void> {
    const document = this.map.currentDocument();
    const editor = document && findEditor(document);
    if (!editor) {
      void vscode.window.showInformationMessage("Open the file this note belongs to first.");
      return;
    }
    await this.notes.attach(id, editor);
  }

  /** For integration tests. */
  snapshot(): { here: string[]; all: string[] } {
    const content = this.content();
    return { here: content.here.flatMap(describe), all: content.all.flatMap(describe) };
  }
}

function describe(group: CardGroup): string[] {
  return group.cards.map(function toText(card) { return `${group.title && group.title + " | "}${card.title} | ${card.text}`; });
}

function toCards(group: NoteGroup): CardGroup {
  return { title: group.title, cards: group.notes.map(toCard) };
}

function toCard(placed: PlacedNote): Card {
  const note = placed.note;
  return {
    id: note.id,
    title: titleOf(placed),
    text: note.text,
    color: note.color,
    canOpen: note.uri !== undefined,
    unattached: placed.unattached
  };
}

function titleOf({ note, line, memberName }: PlacedNote): string {
  switch (note.place) {
    case "member":
      return memberName ?? note.memberName ?? "Member";
    case "line":
      return "Line " + ((line ?? 0) + 1);
    case "file":
      return "File: " + vscode.Uri.parse(note.uri ?? "").path.split("/").pop();
    case "project":
      return "Project";
  }
}

function pathOf(uri: string): string {
  return vscode.workspace.asRelativePath(vscode.Uri.parse(uri));
}

function page(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = randomBytes(16).toString("hex");
  const script = webview.asWebviewUri(vscode.Uri.joinPath(media, "notes.js"));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(media, "notes.css"));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <style nonce="${nonce}">${COLOR_NAMES.map(colorRule).join("\n")}</style>
</head>
<body>
  <div class="bar" role="tablist" aria-label="Which notes to show">
    <button id="tab-here" role="tab" aria-controls="notes">Here</button>
    <button id="tab-all" role="tab" aria-controls="notes">All</button>
  </div>
  <input id="search" type="search" placeholder="Search notes" aria-label="Search notes" hidden>
  <div id="notes" role="tabpanel"></div>
  <div id="empty" hidden><p></p><button id="add">Add Note</button></div>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

function colorRule(color: ColorName): string {
  return `.${color} { --note: ${noteColor(color)}; }`;
}
