import * as vscode from "vscode";
import { buildMap, findNodeAt, MapNode, MapSymbol, SortOrder } from "./mapModel";
import { readSymbols } from "./symbols";

const UPDATE_DELAY = 300;
// A language server can take a while to start. Until it does, a file reports no symbols.
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];
const EXPANDED_KINDS = new Set(["Module", "Namespace", "Package", "Class", "Interface", "Struct", "Enum", "Object"]);

export class MapView implements vscode.TreeDataProvider<MapNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private readonly view: vscode.TreeView<MapNode>;
  private readonly subscriptions: vscode.Disposable[] = [];
  private document: vscode.TextDocument | undefined;
  private symbols: MapSymbol[] = [];
  private nodes: MapNode[] = [];
  private filter = "";
  private request = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor() {
    this.view = vscode.window.createTreeView("codeNotesMap.map", { treeDataProvider: this, showCollapseAll: true });
    this.subscriptions.push(
      this.changed,
      this.view,
      this.view.onDidChangeVisibility(this.onVisibilityChanged, this),
      vscode.window.onDidChangeActiveTextEditor(this.onEditorChanged, this),
      vscode.window.onDidChangeTextEditorSelection(this.onSelectionChanged, this),
      vscode.workspace.onDidChangeTextDocument(this.onDocumentChanged, this),
      vscode.workspace.onDidChangeConfiguration(this.onConfigurationChanged, this)
    );
    this.onEditorChanged(vscode.window.activeTextEditor);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.request++;
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  getChildren(node?: MapNode): MapNode[] {
    return node ? node.children : this.nodes;
  }

  getParent(node: MapNode): MapNode | undefined {
    return node.parent;
  }

  getTreeItem(node: MapNode): vscode.TreeItem {
    const symbol = node.symbol;
    const item = new vscode.TreeItem(symbol.name, this.collapsibleState(node));
    // A separate id while filtering keeps matches open without losing the rows you collapsed.
    item.id = (this.filter ? "filtered:" : "") + this.document?.uri.toString() + "|" + node.id;
    item.description = symbol.detail;
    item.tooltip = [symbol.kind, symbol.name, symbol.detail].join(" ").trim() + "\nLine " + (symbol.nameRange.start.line + 1);
    item.iconPath = symbolIcon(symbol.kind);
    item.command = { command: "codeNotesMap.goTo", title: "Go to Member", arguments: [node] };
    return item;
  }

  private collapsibleState(node: MapNode): vscode.TreeItemCollapsibleState {
    if (node.children.length === 0) {
      return vscode.TreeItemCollapsibleState.None;
    }
    return this.filter || EXPANDED_KINDS.has(node.symbol.kind)
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.Collapsed;
  }

  async goTo(node: MapNode): Promise<void> {
    if (!this.document) {
      return;
    }
    const start = node.symbol.nameRange.start;
    const position = new vscode.Position(start.line, start.character);
    const column = findEditor(this.document)?.viewColumn;
    const editor = await vscode.window.showTextDocument(this.document, { viewColumn: column });
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  setFilter(filter: string): void {
    this.filter = filter;
    void vscode.commands.executeCommand("setContext", "codeNotesMap.filtered", filter !== "");
    this.rebuild();
  }

  currentFilter(): string {
    return this.filter;
  }

  async refresh(): Promise<void> {
    clearTimeout(this.timer);
    await this.load(0);
  }

  private onVisibilityChanged(event: vscode.TreeViewVisibilityChangeEvent): void {
    if (event.visible) {
      void this.refresh();
    }
  }

  private onEditorChanged(editor: vscode.TextEditor | undefined): void {
    // Focusing a panel or the Output view must not clear the map of a file that is still open.
    if (editor?.document.uri.scheme === "output" || (!editor && this.document && findEditor(this.document))) {
      return;
    }
    if (editor?.document === this.document && this.document) {
      void this.followCursor();
      return;
    }
    this.document = editor?.document;
    this.symbols = [];
    this.rebuild();
    void this.refresh();
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    if (event.document !== this.document || event.contentChanges.length === 0) {
      return;
    }
    this.schedule(UPDATE_DELAY, 0);
  }

  private onSelectionChanged(event: vscode.TextEditorSelectionChangeEvent): void {
    if (event.textEditor.document === this.document) {
      void this.followCursor();
    }
  }

  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (event.affectsConfiguration("codeNotesMap")) {
      this.rebuild();
    }
  }

  private schedule(delay: number, attempt: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.load.bind(this, attempt), delay);
  }

  private async load(attempt: number): Promise<void> {
    const request = ++this.request;
    const document = this.document;
    if (!document || !this.view.visible) {
      return;
    }
    const symbols = await readSymbols(document.uri);
    if (request !== this.request) {
      return;
    }
    this.symbols = symbols;
    this.rebuild();
    if (symbols.length === 0 && document.getText().trim() !== "" && attempt < RETRY_DELAYS.length) {
      this.schedule(RETRY_DELAYS[attempt], attempt + 1);
    }
  }

  private rebuild(): void {
    this.nodes = buildMap(this.symbols, sortOrder(), this.filter);
    this.view.message = this.message();
    this.changed.fire();
    void this.followCursor();
  }

  private message(): string | undefined {
    if (!this.document) {
      return "Open a file to see its map.";
    }
    if (this.symbols.length === 0) {
      return "No classes or methods found. The map needs a language extension for this file type, such as C# for .cs files.";
    }
    if (this.filter) {
      return this.nodes.length > 0 ? `Filter: ${this.filter}` : `Nothing matches "${this.filter}".`;
    }
    return undefined;
  }

  private async followCursor(): Promise<void> {
    if (!this.view.visible || !this.document || !setting("followCursor", true)) {
      return;
    }
    const editor = findEditor(this.document);
    const node = editor && findNodeAt(this.nodes, editor.selection.active);
    if (!node || this.view.selection[0]?.id === node.id) {
      return;
    }
    try {
      await this.view.reveal(node, { select: true, focus: false });
    } catch {
      // The map was rebuilt while the row was being revealed. The rebuild follows the cursor itself.
    }
  }

  /** For integration tests. */
  snapshot(): { rows: string[]; selected: string | undefined; message: string | undefined } {
    const rows: string[] = [];
    addRows(this.nodes, "", rows);
    return { rows: rows, selected: this.view.selection[0]?.symbol.name, message: this.view.message };
  }

  /** For integration tests. */
  find(name: string): MapNode | undefined {
    return findByName(this.nodes, name);
  }
}

function findEditor(document: vscode.TextDocument): vscode.TextEditor | undefined {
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

function setting<T>(name: string, fallback: T): T {
  return vscode.workspace.getConfiguration("codeNotesMap").get<T>(name, fallback);
}

function sortOrder(): SortOrder {
  return setting<SortOrder>("sortBy", "position");
}

function symbolIcon(kind: string): vscode.ThemeIcon {
  const words = kind.charAt(0).toLowerCase() + kind.slice(1);
  const dashed = words.replace(/[A-Z]/g, "-$&").toLowerCase();
  return new vscode.ThemeIcon("symbol-" + dashed, new vscode.ThemeColor(`symbolIcon.${iconColor(words)}Foreground`));
}

function iconColor(kind: string): string {
  return kind === "enum" ? "enumerator" : kind === "enumMember" ? "enumeratorMember" : kind;
}

function addRows(nodes: MapNode[], indent: string, rows: string[]): void {
  for (const node of nodes) {
    rows.push(indent + node.symbol.kind + " " + node.symbol.name);
    addRows(node.children, indent + "  ", rows);
  }
}

function findByName(nodes: MapNode[], name: string): MapNode | undefined {
  for (const node of nodes) {
    const found = node.symbol.name === name ? node : findByName(node.children, name);
    if (found) {
      return found;
    }
  }
  return undefined;
}
