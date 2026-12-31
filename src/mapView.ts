import * as vscode from "vscode";
import { summarize, textOf } from "./attributes";
import { colorLabel, ColorName, isColorName, themeColor } from "./colors";
import { readCommentMarks } from "./commentMarks";
import { hasCommentReader, readComments, shortComment } from "./comments";
import { cursorPosition, findEditor } from "./documents";
import { buildMap, CONTAINER_KINDS, findNodeAt, HEADING, MapNode, REGION, SortOrder } from "./mapModel";
import { Marks } from "./marks";
import { memberTooltip } from "./memberTooltip";
import { Notes } from "./notes";
import { readRegions } from "./regions";
import { SameNameFiles } from "./sameNameFiles";
import { SymbolSource } from "./symbolSource";

/** The first row, when other files in the folder share the name of the open file. */
interface FileGroup {
  id: string;
  files: vscode.Uri[];
}

type MapRow = MapNode | FileGroup | vscode.Uri;

export class MapView implements vscode.TreeDataProvider<MapRow>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private readonly view: vscode.TreeView<MapRow>;
  private readonly subscriptions: vscode.Disposable[] = [];
  private document: vscode.TextDocument | undefined;
  private readonly sameName = new SameNameFiles();
  private fileGroup: FileGroup | undefined;
  private nodes: MapNode[] = [];
  private noteTexts = new Map<string, string[]>();
  private filter = "";
  private following = false;
  private followAgain = false;

  constructor(private readonly source: SymbolSource, private readonly marks: Marks, private readonly notes: Notes) {
    this.view = vscode.window.createTreeView("codeNotesMap.map", { treeDataProvider: this, showCollapseAll: true });
    this.subscriptions.push(
      this.changed,
      this.view,
      this.sameName,
      this.sameName.onDidChange(this.onFilesChanged, this),
      this.view.onDidChangeVisibility(this.onVisibilityChanged, this),
      vscode.window.onDidChangeActiveTextEditor(this.onEditorChanged, this),
      vscode.window.onDidChangeTextEditorSelection(this.onSelectionChanged, this),
      source.onDidChange(this.onSymbolsChanged, this),
      marks.onDidChange(this.onMarksChanged, this),
      notes.onDidChange(this.onNotesChanged, this),
      vscode.workspace.onDidChangeConfiguration(this.onConfigurationChanged, this)
    );
    this.onEditorChanged(vscode.window.activeTextEditor);
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  getChildren(row?: MapRow): MapRow[] {
    if (!row) {
      return this.fileGroup ? [this.fileGroup, ...this.nodes] : this.nodes;
    }
    return row instanceof vscode.Uri ? [] : "files" in row ? row.files : row.children;
  }

  getParent(row: MapRow): MapRow | undefined {
    return row instanceof vscode.Uri ? this.fileGroup : "files" in row ? undefined : row.parent;
  }

  getTreeItem(node: MapRow): vscode.TreeItem {
    if (node instanceof vscode.Uri) {
      return fileItem(node);
    }
    if ("files" in node) {
      return groupItem(node);
    }
    const symbol = node.symbol;
    const item = new vscode.TreeItem(symbol.name, this.collapsibleState(node));
    // A separate id while filtering keeps matches open without losing the rows you collapsed.
    item.id = (this.filter ? "filtered:" : "") + this.document?.uri.toString() + "|" + node.id;
    const attributes = symbol.attributes ?? [];
    const comment = setting("showCommentsOnRows", true) ? shortComment(symbol.comment ?? "") : "";
    item.description = [[symbol.detail, summarize(attributes)].join(" ").trim(), comment].filter(Boolean).join(" \u00B7 ");
    item.contextValue = isMember(node) ? "member" : "region";
    const texts = this.noteTexts.get(node.id) ?? [];
    // Without a tooltip, VS Code asks for it when the mouse is on the row.
    item.tooltip = this.mayHaveComments(node) ? undefined : this.tooltipTexts(node).join("\n\n");
    const color = this.document && this.marks.memberColor(this.document, node);
    item.iconPath = symbolIcon(symbol.kind, color);
    item.resourceUri = color || texts.length > 0 ? rowUri(color, texts.length) : undefined;
    // The color and the note mark are only visible, so a screen reader needs them in words.
    item.accessibilityInformation = {
      label: [
        [symbol.kind, symbol.name, item.description].join(" ").trim(),
        "line " + (symbol.nameRange.start.line + 1),
        ...(color ? [colorLabel(color)] : []),
        ...(texts.length > 0 ? [countNotes(texts.length)] : [])
      ].join(", ")
    };
    item.command = { command: "codeNotesMap.goTo", title: "Go to Code", arguments: [node] };
    return item;
  }

  /** Reads the comments only when they are shown, so the map stays fast. */
  resolveTreeItem(item: vscode.TreeItem, node: MapRow): vscode.TreeItem {
    if (node instanceof vscode.Uri || "files" in node || !this.document || !this.mayHaveComments(node)) {
      return item;
    }
    const { languageId } = this.document;
    // Right after an edit the lines of the member can be wrong. The map is built again in a moment.
    const comments = this.source.isCurrent(this.document)
      ? readComments(languageId, this.document.getText(), node.symbol)
      : { sections: [], inline: [] };
    const inline = setting("showInlineComments", true) ? comments.inline : [];
    item.tooltip = new vscode.MarkdownString(memberTooltip(this.tooltipTexts(node), { sections: comments.sections, inline: inline }));
    return item;
  }

  private mayHaveComments(node: MapNode): boolean {
    return isMember(node) && this.document !== undefined && hasCommentReader(this.document.languageId);
  }

  /** The name and line, the attributes, the comments of XML, and the notes. */
  private tooltipTexts({ id, symbol }: MapNode): string[] {
    const heading = [symbol.kind, symbol.name, symbol.detail].join(" ").trim() + "\nLine " + (symbol.nameRange.start.line + 1);
    const attributes = symbol.attributes ?? [];
    // The pop-up of a C# member reads its comments itself.
    const comment = symbol.comment && !hasCommentReader(this.document?.languageId ?? "") ? [symbol.comment] : [];
    return [heading, ...(attributes.length > 0 ? [attributes.map(textOf).join("\n")] : []), ...comment, ...this.noteTexts.get(id) ?? []];
  }

  private collapsibleState(node: MapNode): vscode.TreeItemCollapsibleState {
    if (node.children.length === 0) {
      return vscode.TreeItemCollapsibleState.None;
    }
    return this.filter || node.symbol.kind === REGION || CONTAINER_KINDS.has(node.symbol.kind)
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

  currentDocument(): vscode.TextDocument | undefined {
    return this.document;
  }

  async refresh(): Promise<void> {
    if (this.document) {
      await this.source.reload(this.document);
    }
  }

  private onVisibilityChanged(): void {
    this.watchSymbols();
  }

  private watchSymbols(): void {
    this.source.want("map", this.document && this.view.visible ? [this.document] : []);
    this.sameName.want(this.view.visible ? this.document?.uri : undefined);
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
    this.watchSymbols();
    this.rebuild();
  }

  private onFilesChanged(): void {
    this.groupFiles();
    this.changed.fire();
  }

  /** Not while filtering, because a filter is for the members of this file. */
  private groupFiles(): void {
    const files = this.filter ? [] : this.sameName.files();
    this.fileGroup = files.length > 0 ? { id: "same-name-files", files: files } : undefined;
  }

  private onSymbolsChanged(document: vscode.TextDocument): void {
    if (document === this.document) {
      this.rebuild();
    }
  }

  private onMarksChanged(document: vscode.TextDocument): void {
    if (document === this.document) {
      this.changed.fire();
    }
  }

  private onNotesChanged(): void {
    this.readNotes();
    this.changed.fire();
  }

  private readNotes(): void {
    this.noteTexts = this.document ? this.notes.textsByMember(this.document) : new Map();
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

  private rebuild(): void {
    const symbols = this.document ? this.source.symbols(this.document) : [];
    // Without members yet, regions alone would look like the whole map.
    const regions = this.document && symbols.length > 0 ? readRegions(this.document.languageId, this.document.getText()) : [];
    const headings = this.document && symbols.length > 0 && setting("commentHeadings", true)
      ? readCommentMarks(this.document.languageId, this.document.getText()).headings
      : [];
    this.nodes = buildMap(symbols, sortOrder(), this.filter, setting("groupByRegion", true) ? regions : [], headings);
    void vscode.commands.executeCommand("setContext", "codeNotesMap.hasRegions", regions.length > 0);
    this.groupFiles();
    this.readNotes();
    this.view.message = this.message();
    this.changed.fire();
    void this.followCursor();
  }

  private message(): string | undefined {
    if (!this.document) {
      return "Open a file to see its map.";
    }
    if (this.source.symbols(this.document).length === 0) {
      return "No classes or methods found. The map needs a language extension for this file type, such as C# for .cs files.";
    }
    if (this.filter) {
      return this.nodes.length > 0 ? `Filter: ${this.filter}` : `Nothing matches "${this.filter}".`;
    }
    return undefined;
  }

  private async followCursor(): Promise<void> {
    // One at a time, so a slow selection can't land after a newer one.
    this.followAgain = true;
    if (this.following) {
      return;
    }
    this.following = true;
    while (this.followAgain) {
      this.followAgain = false;
      await this.selectAtCursor();
    }
    this.following = false;
  }

  private async selectAtCursor(): Promise<void> {
    if (!this.view.visible || !this.document || !setting("followCursor", true)) {
      return;
    }
    const editor = findEditor(this.document);
    const node = editor && findNodeAt(this.nodes, cursorPosition(editor));
    if (!node || this.selectedNode()?.id === node.id) {
      return;
    }
    try {
      await this.view.reveal(node, { select: true, focus: false });
    } catch {
      // The map was rebuilt while the row was being revealed. The rebuild follows the cursor itself.
    }
  }

  private selectedNode(): MapNode | undefined {
    const row = this.view.selection[0];
    return row && "symbol" in row ? row : undefined;
  }

  /** For integration tests. */
  snapshot(): { rows: string[]; selected: string | undefined; message: string | undefined } {
    const rows: string[] = [];
    addRows(this.nodes, "", rows);
    return { rows: rows, selected: this.selectedNode()?.symbol.name, message: this.view.message };
  }

  /** For integration tests. */
  find(name: string): MapNode | undefined {
    return findByName(this.nodes, name);
  }
}

/** Colors and notes are for members, not for the regions and headings between them. */
function isMember({ symbol }: MapNode): boolean {
  return symbol.kind !== REGION && symbol.kind !== HEADING;
}

function setting<T>(name: string, fallback: T): T {
  return vscode.workspace.getConfiguration("codeNotesMap").get<T>(name, fallback);
}

function sortOrder(): SortOrder {
  return setting<SortOrder>("sortBy", "position");
}

function groupItem({ id, files }: FileGroup): vscode.TreeItem {
  const item = new vscode.TreeItem("Same Name", vscode.TreeItemCollapsibleState.Expanded);
  item.id = id;
  item.description = files.length === 1 ? "1 file" : files.length + " files";
  item.tooltip = "Other files in this folder with the same name";
  item.iconPath = new vscode.ThemeIcon("files");
  item.contextValue = "sameName";
  return item;
}

/** With the icon of its type, and the color it has in the Explorer. */
function fileItem(file: vscode.Uri): vscode.TreeItem {
  const item = new vscode.TreeItem(file);
  item.iconPath = vscode.ThemeIcon.File;
  item.contextValue = "sameNameFile";
  item.command = { command: "vscode.open", title: "Open File", arguments: [file] };
  return item;
}

function symbolIcon(kind: string, color: ColorName | undefined): vscode.ThemeIcon {
  if (kind === REGION) {
    return new vscode.ThemeIcon("symbol-numeric");
  }
  if (kind === HEADING) {
    return new vscode.ThemeIcon("bookmark");
  }
  const words = kind.charAt(0).toLowerCase() + kind.slice(1);
  const dashed = words.replace(/[A-Z]/g, "-$&").toLowerCase();
  const tint = color ? themeColor(color) : new vscode.ThemeColor(`symbolIcon.${iconColor(words)}Foreground`);
  return new vscode.ThemeIcon("symbol-" + dashed, tint);
}

function countNotes(count: number): string {
  return count === 1 ? "1 note" : count + " notes";
}

const ROW_SCHEME = "code-notes-map";

function rowUri(color: ColorName | undefined, notes: number): vscode.Uri {
  return vscode.Uri.from({ scheme: ROW_SCHEME, path: `/${color ?? "none"}/${notes}` });
}

/** Colors the text of map rows and marks rows with notes. VS Code only allows this through file decorations. */
export const rowDecorations: vscode.FileDecorationProvider = {
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== ROW_SCHEME) {
      return undefined;
    }
    const [color, notes] = uri.path.slice(1).split("/");
    const hasNotes = notes !== "0";
    return new vscode.FileDecoration(
      hasNotes ? "\u25A0" : undefined,
      hasNotes ? countNotes(Number(notes)) : undefined,
      isColorName(color) ? themeColor(color) : undefined
    );
  }
};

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
