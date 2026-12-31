import * as vscode from "vscode";
import { addAttributes, hasAttributes } from "./attributes";
import { addComments } from "./comments";
import { buildMap, MapNode, MapSymbol } from "./mapModel";
import { readSymbols } from "./symbols";
import { readXmlSymbols } from "./xmlReader";

const UPDATE_DELAY = 300;
// A language server can take a while to start. Until it does, a file reports no symbols.
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];

interface Entry {
  document: vscode.TextDocument;
  symbols: MapSymbol[];
  /** The map in file order, built when it is first needed. */
  nodes: MapNode[] | undefined;
  /** The version of the document the symbols are from. */
  version: number | undefined;
  request: number;
  timer: NodeJS.Timeout | undefined;
}

/** Keeps symbols up to date for the documents the map and the member colors need. */
export class SymbolSource implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.TextDocument>();
  readonly onDidChange = this.changed.event;

  private readonly wanted = new Map<string, vscode.TextDocument[]>();
  private readonly entries = new Map<vscode.TextDocument, Entry>();
  private readonly listener: vscode.Disposable;

  constructor() {
    this.listener = vscode.workspace.onDidChangeTextDocument(this.onDocumentChanged, this);
  }

  dispose(): void {
    this.listener.dispose();
    this.changed.dispose();
    for (const entry of this.entries.values()) {
      stop(entry);
    }
    this.entries.clear();
  }

  /** Sets the documents one user of the symbols needs. Documents nobody needs are dropped. */
  want(user: string, documents: vscode.TextDocument[]): void {
    this.wanted.set(user, documents);
    const needed = new Set([...this.wanted.values()].flat());
    for (const [document, entry] of this.entries) {
      if (!needed.has(document)) {
        stop(entry);
        this.entries.delete(document);
      }
    }
    for (const document of needed) {
      if (!this.entries.has(document)) {
        const entry: Entry = { document: document, symbols: [], nodes: undefined, version: undefined, request: 0, timer: undefined };
        this.entries.set(document, entry);
        void this.load(entry, 0);
      }
    }
  }

  symbols(document: vscode.TextDocument): MapSymbol[] {
    return this.entries.get(document)?.symbols ?? [];
  }

  /** Every member in file order, without regions. Shared, so don't change it. */
  nodes(document: vscode.TextDocument): MapNode[] {
    const entry = this.entries.get(document);
    if (!entry) {
      return [];
    }
    return entry.nodes ??= buildMap(entry.symbols, "position", "");
  }

  /** False while an edit is waiting to be read. Until then, places in the code and in the symbols don't agree. */
  isCurrent(document: vscode.TextDocument): boolean {
    return this.entries.get(document)?.version === document.version;
  }

  async reload(document: vscode.TextDocument): Promise<void> {
    const entry = this.entries.get(document);
    if (entry) {
      await this.load(entry, 0);
    }
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const entry = this.entries.get(event.document);
    if (entry && event.contentChanges.length > 0) {
      this.schedule(entry, UPDATE_DELAY, 0);
    }
  }

  private schedule(entry: Entry, delay: number, attempt: number): void {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(this.load.bind(this, entry, attempt), delay);
  }

  private async load(entry: Entry, attempt: number): Promise<void> {
    clearTimeout(entry.timer);
    const request = ++entry.request;
    const version = entry.document.version;
    let symbols = await readSymbols(entry.document.uri);
    // An edit made while waiting has already scheduled another load.
    if (request !== entry.request || version !== entry.document.version) {
      return;
    }
    const { languageId } = entry.document;
    const text = entry.document.getText();
    // VS Code itself doesn't list the elements of XML, and an extension that does can be missing or slow to start.
    if (symbols.length === 0 && hasAttributes(languageId)) {
      symbols = readXmlSymbols(text);
    }
    addAttributes(languageId, text, symbols);
    addComments(languageId, text, symbols);
    entry.symbols = symbols;
    entry.nodes = undefined;
    entry.version = version;
    this.changed.fire(entry.document);
    if (symbols.length === 0 && text.trim() !== "" && attempt < RETRY_DELAYS.length) {
      this.schedule(entry, RETRY_DELAYS[attempt], attempt + 1);
    }
  }
}

function stop(entry: Entry): void {
  clearTimeout(entry.timer);
  entry.request++;
}
