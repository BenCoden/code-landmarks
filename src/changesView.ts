import * as vscode from "vscode";
import { ChangedFile, ChangedFolder, changedFiles, describeChange, folderBelow, folderOf, groupByFolder, groupByName, hasGroupName, listByName, nameOf, ReportedChange, SameName, strikeThrough, UNTRACKED, whatChanged } from "./changeModel";
import { findEditor } from "./documents";
import { FileDiffs, ShownDiff } from "./fileDiffs";
import { BaseVersions, contentOf, NO_FILE } from "./fingerprint";
import { GitApi, GitChange, GitExtension, GitRepository } from "./gitApi";
import { Block } from "./lineMarks";
import { addReview, DeletedFiles, describeFilter, hide, isHidden, isReviewed, linesFor, progress, removeReview, Review, saveLines, unhide } from "./reviewModel";
import { ReviewStore } from "./reviewStore";

const UPDATE_DELAY = 300;
/** How many files are read at the same time. */
const BATCH = 8;
const EMPTY_SCHEME = "code-notes-map-empty";
const USUAL_MAIN_BRANCHES = ["origin/main", "origin/master", "main", "master"];

type CompareWith = "lastCommit" | "mainBranch";

/** What the files of a repository are compared with. */
interface Base {
  /** Undefined before the first commit. */
  commit: string | undefined;
  label: string;
}

interface RepositoryRow {
  repository: GitRepository;
  base: Base;
  /** The files that aren't hidden. */
  files: FileRow[];
  hidden: ChangedFile[];
}

export interface FileRow {
  file: ChangedFile;
  uri: vscode.Uri;
  parent: RepositoryRow;
  reviewed: boolean;
  /** Undefined until it is needed, and null when the file can't be compared by line. */
  diff?: ShownDiff | null;
}

/** Changed lines that touch. */
export interface BlockRow {
  block: Block;
  diff: ShownDiff;
  parent: FileRow;
  reviewed: boolean;
  /** How many of its added lines are reviewed. */
  reviewedLines: number;
}

/** A changed file in an editor. In a diff, the old version is on the left. */
interface Side {
  row: FileRow;
  isOld: boolean;
}

/** A hidden file. Only for where the others go in the list. */
interface HiddenRow {
  file: ChangedFile;
}

type FolderRow = ChangedFolder<FileRow>;
type NameRow = SameName<FileRow>;
export type Row = RepositoryRow | FolderRow | NameRow | FileRow | BlockRow;

/** The Changes section: files changed in Git, to go through and mark as reviewed. */
export class ChangesView implements vscode.TreeDataProvider<Row>, vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private readonly repositoryFound = new vscode.EventEmitter<void>();
  readonly onDidFindRepository = this.repositoryFound.event;

  private readonly view: vscode.TreeView<Row>;
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly watched = new Map<GitRepository, vscode.Disposable>();
  private git: GitApi | undefined;
  private rows: RepositoryRow[] = [];
  private timer: NodeJS.Timeout | undefined;
  private request = 0;
  private missingBase = false;
  private onlyUnreviewed = false;
  private deletedFiles: DeletedFiles;
  private readonly bases = new BaseVersions();
  private readonly diffs = new FileDiffs();
  /** The names of the files in a folder, read once per refresh. Undefined when it can't be read. */
  private readonly filesOnDisk = new Map<string, Promise<string[] | undefined>>();
  /** The files that Expand All opened. */
  private opened = new Set<string>();
  /** Part of the id of each row. VS Code only opens a row by itself when it hasn't seen its id. */
  private generation = 0;
  /** Keeps the marks in open editors right while this section is closed. */
  hasMarkedEditors = false;

  constructor(private readonly reviews: ReviewStore) {
    this.deletedFiles = reviews.deletedFiles();
    this.showFilterButton();
    this.view = vscode.window.createTreeView("codeNotesMap.changes", {
      treeDataProvider: this,
      canSelectMany: true,
      // The state of a folder follows from its files.
      manageCheckboxStateManually: true
    });
    this.view.message = "Looking for changes...";
    this.subscriptions.push(
      this.changed,
      this.repositoryFound,
      this.view,
      this.view.onDidChangeVisibility(this.schedule, this),
      this.view.onDidChangeCheckboxState(this.onChecked, this),
      vscode.workspace.onDidSaveTextDocument(this.schedule, this),
      vscode.workspace.registerTextDocumentContentProvider(EMPTY_SCHEME, this),
      vscode.workspace.onDidChangeConfiguration(this.onConfigurationChanged, this)
    );
    void this.connect();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.request++;
    for (const subscription of [...this.watched.values(), ...this.subscriptions]) {
      subscription.dispose();
    }
  }

  /** The other side of the diff of a new or deleted file. */
  provideTextDocumentContent(): string {
    return "";
  }

  getChildren(row?: Row): Row[] | Promise<Row[]> {
    return row && "file" in row ? this.blocksOf(row) : this.rowsIn(row);
  }

  /** VS Code needs this to select a row again after Expand All. */
  getParent(row: Row): Row | undefined {
    if ("block" in row) {
      return row.parent;
    }
    return this.pathTo(this.idOf(row), undefined)?.at(-1);
  }

  /** The rows around the one with this id, from the top. Undefined when it isn't in there. */
  private pathTo(id: string, inside: Row | undefined): Row[] | undefined {
    for (const row of this.rowsIn(inside)) {
      if (this.idOf(row) === id) {
        return [];
      }
      const path = this.pathTo(id, row);
      if (path) {
        return [row, ...path];
      }
    }
    return undefined;
  }

  private idOf(row: Row): string {
    return this.generation + "|" + nameId(row);
  }

  private isOpened(row: FileRow): boolean {
    return this.opened.has(uriText(row));
  }

  /** Opens folders, groups, and the changed lines of each file. */
  async expandAll(): Promise<void> {
    await vscode.window.withProgress({ location: { viewId: "codeNotesMap.changes" } }, this.compareAll.bind(this));
    const [selected] = this.view.selection;
    this.opened = new Set(this.rows.flatMap(filesOf).map(uriText));
    this.generation++;
    this.show();
    const file = selected && "block" in selected ? selected.parent : selected;
    if (file && this.view.visible && this.pathTo(this.idOf(file), undefined)) {
      await this.view.reveal(selected, { select: true, focus: false });
    }
  }

  async collapseAll(): Promise<void> {
    this.opened.clear();
    this.showExpandButton();
    // VS Code has no function for this, but every tree has this command.
    await vscode.commands.executeCommand("workbench.actions.treeView.codeNotesMap.changes.collapseAll");
  }

  /** One button at the top does both. It closes everything while files from the last Expand All are listed. */
  private showExpandButton(): void {
    void vscode.commands.executeCommand("setContext", "codeNotesMap.changesExpanded", this.rows.flatMap(filesOf).some(this.isOpened, this));
  }

  private async compareAll(): Promise<void> {
    await this.compare(this.rows.flatMap(filesOf));
  }

  /** Does this in batches. VS Code asks for all open files at once, which would start Git once or twice for each. */
  private async compare(files: FileRow[]): Promise<void> {
    await inBatches(files, this.hasLines.bind(this));
  }

  private async hasLines(row: FileRow): Promise<boolean> {
    return await this.diffOf(row) !== undefined;
  }

  private rowsIn(row: Row | undefined): Row[] {
    if (!row) {
      return this.rows.length === 1 ? this.rowsIn(this.rows[0]) : this.rows;
    }
    if ("repository" in row) {
      return showsFolders()
        ? contentsOf(groupByFolder(row.files.filter(this.isShown, this), row.repository.rootUri.path))
        : listByName<FileRow | HiddenRow>([...row.files, ...row.hidden.map(toHiddenRow)], this.isListed.bind(this)) as Row[];
    }
    if ("folders" in row) {
      return contentsOf(row);
    }
    return "files" in row ? row.files : [];
  }

  private isListed(row: FileRow | HiddenRow): boolean {
    return "parent" in row && this.isShown(row);
  }

  private isShown(row: FileRow): boolean {
    return !(this.onlyUnreviewed && row.reviewed)
      && (this.deletedFiles === "shown" || isDeleted(row) === (this.deletedFiles === "only"));
  }

  private async blocksOf(row: FileRow): Promise<BlockRow[]> {
    const diff = await this.diffOf(row);
    if (!diff) {
      return [];
    }
    const lines = linesFor(this.reviewOf(row), diff);
    const rows: BlockRow[] = [];
    for (const block of diff.blocks) {
      const reviewed = lines.isReviewed(block, diff);
      if (!reviewed || !this.onlyUnreviewed) {
        rows.push({ block: block, diff: diff, parent: row, reviewed: reviewed, reviewedLines: lines.addedIn(block) });
      }
    }
    return rows;
  }

  async diffOf(row: FileRow): Promise<ShownDiff | undefined> {
    if (row.diff === undefined) {
      const { repository, base } = row.parent;
      const version = row.file.kind === "Deleted" ? undefined : await this.baseOf(row);
      const original = row.uri.with({ path: row.file.originalPath });
      row.diff = version
        ? await this.diffs.of({ uri: row.uri, repository: repository, commit: base.commit, original: original, base: version }) ?? null
        : null;
    }
    return row.diff ?? undefined;
  }

  private reviewOf(row: FileRow): Review | undefined {
    return this.reviews.of(row.parent.repository.rootUri).reviewed[pathIn(row)];
  }

  getTreeItem(row: Row): vscode.TreeItem | Promise<vscode.TreeItem> {
    if ("block" in row) {
      const item = blockItem(row);
      item.id = this.idOf(row);
      return item;
    }
    if ("folders" in row) {
      const item = new vscode.TreeItem(row.name, vscode.TreeItemCollapsibleState.Expanded);
      item.resourceUri = vscode.Uri.file(row.path);
      item.id = this.idOf(row);
      item.contextValue = "changedFolder";
      item.checkboxState = checkbox(filesIn(row));
      item.iconPath = vscode.ThemeIcon.Folder;
      return item;
    }
    if ("repository" in row) {
      const item = new vscode.TreeItem(nameOf(row.repository.rootUri.path), vscode.TreeItemCollapsibleState.Expanded);
      item.id = this.idOf(row);
      item.description = "compared with " + row.base.label;
      item.iconPath = new vscode.ThemeIcon("repo");
      return item;
    }
    if ("files" in row) {
      return row.files.every(isDeleted) ? this.deletedGroupItem(row) : this.groupItem(row);
    }
    const name = nameOf(row.file.path);
    const item = new vscode.TreeItem(row.file.kind === "Deleted" ? strikeThrough(name) : name, row.file.kind === "Deleted" || row.diff === null
      ? vscode.TreeItemCollapsibleState.None
      : this.isOpened(row) ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    item.id = this.idOf(row);
    const change = showsFolders() ? whatChanged(row.file) : describeChange(row.file, row.parent.repository.rootUri.path);
    const part = this.partReviewed(row);
    item.description = part ? part + " \u00B7 " + change : change;
    item.tooltip = row.uri.fsPath + "\n" + item.description;
    if (row.file.kind === "Deleted") {
      // Without the line, which a screen reader could read after every letter.
      item.accessibilityInformation = { label: name + ", " + item.description };
    }
    // Gives the row the icon of its file type, and the same colors as in the Explorer.
    item.resourceUri = row.uri;
    item.iconPath = vscode.ThemeIcon.File;
    item.contextValue = "changedFile" + kindSuffix(row);
    item.checkboxState = checkbox([row]);
    item.command = row.file.kind === "Deleted"
      ? { command: "codeNotesMap.openDiff", title: "Open Diff", arguments: [row] }
      : { command: "vscode.open", title: "Open File", arguments: [row.uri] };
    return item;
  }

  private groupItem(row: NameRow): vscode.TreeItem {
    const { file, parent } = row.files[0];
    const item = new vscode.TreeItem(row.name, vscode.TreeItemCollapsibleState.Expanded);
    item.id = this.idOf(row);
    const folder = showsFolders() ? "" : folderBelow(file.path, parent.repository.rootUri.path);
    item.description = row.files.length + " files" + (folder && " \u00B7 " + folder);
    item.iconPath = new vscode.ThemeIcon("files");
    item.contextValue = "changedGroup";
    item.checkboxState = checkbox(row.files);
    return item;
  }

  /** A group with only deleted files in it. The line is for when nothing with its name is left. */
  private async deletedGroupItem(row: NameRow): Promise<vscode.TreeItem> {
    const item = this.groupItem(row);
    if (await this.isGone(row)) {
      item.label = strikeThrough(row.name);
      item.tooltip = `${row.name}\n${item.description}\nAll files deleted`;
      item.accessibilityInformation = { label: `${row.name}, ${item.description}, all files deleted` };
    }
    return item;
  }

  /** Looks further than the rows: at reviewed, hidden, and unchanged files with the same name. */
  private async isGone(row: NameRow): Promise<boolean> {
    const { file, uri, parent } = row.files[0];
    const folder = folderOf(file.path);
    for (const other of [...parent.files.map(fileOf), ...parent.hidden]) {
      if (other.kind !== "Deleted" && folderOf(other.path) === folder && hasGroupName(other.path, row.name)) {
        return false;
      }
    }
    const folderUri = uri.with({ path: folder });
    const key = folderUri.toString();
    const reading = this.filesOnDisk.get(key) ?? readNames(folderUri);
    this.filesOnDisk.set(key, reading);
    const names = await reading;
    return names !== undefined && !names.some(function isLeft(name) { return hasGroupName(name, row.name); });
  }

  /** Opens the diff of a file. For changed lines, it opens at those lines. */
  async openDiff(target: FileRow | BlockRow): Promise<void> {
    const row = "block" in target ? target.parent : target;
    const options: vscode.TextDocumentShowOptions = {};
    if ("block" in target) {
      options.selection = new vscode.Range(target.block.line, 0, target.block.line, 0);
    }
    const { commit, label } = row.parent.base;
    const original = row.uri.with({ path: row.file.originalPath });
    const before = commit && this.git && row.file.kind !== "New"
      ? this.git.toGitUri(original, commit)
      : emptyFile(row.uri);
    const after = row.file.kind === "Deleted" ? emptyFile(row.uri) : row.uri;
    await vscode.commands.executeCommand("vscode.diff", before, after, `${nameOf(row.file.path)} (${label} \u2194 now)`, options);
  }

  /** How much of a file is reviewed, such as "2 of 5". Undefined when it is all or nothing. */
  private partReviewed(row: FileRow): string | undefined {
    const review = this.reviewOf(row);
    if (row.reviewed || !row.diff || !review) {
      return undefined;
    }
    const lines = linesFor(review, row.diff);
    let blocks = 0;
    let reviewedLines = 0;
    let addedLines = 0;
    for (const block of row.diff.blocks) {
      blocks += lines.isReviewed(block, row.diff) ? 1 : 0;
      reviewedLines += lines.addedIn(block);
      addedLines += block.added;
    }
    if (blocks > 0) {
      return `${blocks} of ${row.diff.blocks.length}`;
    }
    return reviewedLines > 0 ? `${reviewedLines} of ${addedLines} lines` : undefined;
  }

  /** Goes to changed lines, in the diff when that is open. */
  async goToBlock(row: BlockRow): Promise<void> {
    const document = await vscode.workspace.openTextDocument(row.parent.uri);
    const editor = findEditor(document) ?? await vscode.window.showTextDocument(document);
    const line = Math.min(row.block.line, document.lineCount - 1);
    const position = new vscode.Position(line, document.lineAt(line).firstNonWhitespaceCharacterIndex);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  /** Marks files or changed lines as reviewed, or not. A folder or group stands for the files in it. */
  async setReviewed(rows: Row[], reviewed: boolean): Promise<void> {
    const targets = new Set(rows.flatMap(targetsIn));
    const results = await inBatches([...targets], this.reviewTarget.bind(this, reviewed));
    const unreadable = results.filter(function failed(isDone) { return !isDone; }).length;
    await this.reviews.save();
    this.show();
    await this.refresh();
    if (unreadable > 0) {
      void vscode.window.showWarningMessage(unreadable === 1
        ? "One file can't be read, so it can't be marked as reviewed."
        : unreadable + " files can't be read, so they can't be marked as reviewed.");
    }
  }

  /** Returns false when the file can't be read. */
  private reviewTarget(reviewed: boolean, target: FileRow | BlockRow): Promise<boolean> {
    return "block" in target ? this.reviewLines(target.parent, reviewed, target.block) : this.reviewFile(target, reviewed);
  }

  private async reviewFile(row: FileRow, reviewed: boolean): Promise<boolean> {
    if (await this.reviewLines(row, reviewed)) {
      return true;
    }
    const state = this.reviews.of(row.parent.repository.rootUri);
    if (!reviewed) {
      removeReview(state, pathIn(row));
      row.reviewed = false;
      return true;
    }
    const [content, base] = await Promise.all([contentNow(row), this.baseOf(row)]);
    if (content && base) {
      addReview(state, pathIn(row), content, base);
      row.reviewed = true;
    }
    return row.reviewed;
  }

  /** Marks one block, or all of them. Returns false when the file can't be compared by line. */
  private async reviewLines(row: FileRow, reviewed: boolean, only?: Block): Promise<boolean> {
    const diff = await this.diffOf(row);
    if (!diff) {
      return false;
    }
    const lines = linesFor(this.reviewOf(row), diff);
    for (const block of only ? [only] : diff.blocks) {
      lines.setBlock(block, diff, reviewed);
    }
    row.reviewed = saveLines(this.reviews.of(row.parent.repository.rootUri), pathIn(row), diff, lines, !reviewed);
    return true;
  }

  /** Marks the changed lines in the selection of an editor. */
  async reviewSelection(editor: vscode.TextEditor, reviewed: boolean): Promise<void> {
    if (editor.document.isDirty) {
      void vscode.window.showInformationMessage("Save the file first.");
      return;
    }
    await this.refresh(true);
    const side = this.sideOf(editor.document);
    if (!side) {
      void vscode.window.showInformationMessage("No changes to review here. The file may be hidden from Changes, or compared with another version.");
      return;
    }
    const diff = await this.diffOf(side.row);
    if (!diff) {
      void vscode.window.showInformationMessage("This file can't be reviewed by line. Use its checkbox in Changes.");
      return;
    }
    const lines = linesFor(this.reviewOf(side.row), diff);
    let found = false;
    for (const selection of editor.selections) {
      const first = selection.start.line;
      // Selecting whole lines leaves the cursor at the start of the next one.
      const last = selection.end.character === 0 && selection.end.line > first ? selection.end.line - 1 : selection.end.line;
      for (const block of diff.blocks) {
        if (!touches(block, first, last, side.isOld)) {
          continue;
        }
        found = true;
        if (side.isOld) {
          lines.setRemoved(block, diff, first, last, reviewed);
        } else if (block.added === 0) {
          lines.setBlock(block, diff, reviewed);
        } else {
          lines.setAdded(block, diff, first, last, reviewed);
        }
      }
    }
    if (!found) {
      void vscode.window.showInformationMessage("No changed lines are selected.");
      return;
    }
    side.row.reviewed = saveLines(this.reviews.of(side.row.parent.repository.rootUri), pathIn(side.row), diff, lines, !reviewed);
    await this.reviews.save();
    this.show();
  }

  /** The reviewed lines to mark in an editor. */
  async reviewedLinesIn(document: vscode.TextDocument): Promise<number[]> {
    const side = this.sideOf(document);
    const diff = side && this.reviewOf(side.row) && await this.diffOf(side.row);
    if (!diff) {
      return [];
    }
    const lines = linesFor(this.reviewOf(side.row), diff);
    const reviewed: number[] = [];
    for (const block of diff.blocks) {
      if (side.isOld) {
        reviewed.push(...lines.removedIn(block, diff));
        continue;
      }
      for (let line = block.line; line < block.line + block.added; line++) {
        if (lines.hasLine(line)) {
          reviewed.push(line);
        }
      }
    }
    return reviewed;
  }

  private sideOf(document: vscode.TextDocument): Side | undefined {
    const uri = document.uri.toString();
    for (const row of this.rows.flatMap(filesOf)) {
      if (row.uri.toString() === uri) {
        return { row: row, isOld: false };
      }
      const { commit } = row.parent.base;
      if (document.uri.scheme === "git" && commit && this.git?.toGitUri(row.uri.with({ path: row.file.originalPath }), commit).toString() === uri) {
        return { row: row, isOld: true };
      }
    }
    return undefined;
  }

  showOnlyUnreviewed(only: boolean): void {
    this.onlyUnreviewed = only;
    void vscode.commands.executeCommand("setContext", "codeNotesMap.onlyUnreviewed", only);
    this.show();
  }

  /** Leaves deleted files out, shows only those, or shows all files again. */
  async filterDeleted(filter: DeletedFiles): Promise<void> {
    this.deletedFiles = filter;
    this.showFilterButton();
    this.show();
    await this.reviews.saveDeletedFiles(filter);
  }

  private showFilterButton(): void {
    void vscode.commands.executeCommand("setContext", "codeNotesMap.deletedFiles", this.deletedFiles);
  }

  /** The file or folder of a row. The Explorer passes URIs, which stay as they are. */
  uriOf(row: unknown): vscode.Uri | undefined {
    if (row instanceof vscode.Uri) {
      return row;
    }
    const known = row as Row | undefined;
    if (known && "folders" in known) {
      return vscode.Uri.file(known.path);
    }
    return known && "file" in known ? known.uri : undefined;
  }

  /** Hides files or folders. Called with the row under the mouse and all selected rows. */
  async hide(row: Row, selected?: Row[]): Promise<void> {
    for (const item of selected?.includes(row) ? selected : [row]) {
      if ("block" in item) {
        continue;
      }
      const files = filesIn(item);
      const { repository } = files[0].parent;
      const state = this.reviews.of(repository.rootUri);
      if ("folders" in item) {
        hide(state, item.path.slice(repository.rootUri.path.length + 1) + "/");
        continue;
      }
      for (const file of files) {
        hide(state, pathIn(file));
      }
    }
    await this.reviews.save();
    await this.refresh();
  }

  /** Asks which hidden files and folders to show again. */
  async askUnhide(): Promise<void> {
    const items: (vscode.QuickPickItem & { root: vscode.Uri })[] = [];
    for (const { rootUri } of this.git?.repositories ?? []) {
      for (const entry of this.reviews.of(rootUri).hidden) {
        items.push({
          label: nameOf(entry.replace(/\/$/, "")),
          description: entry,
          iconPath: entry.endsWith("/") ? vscode.ThemeIcon.Folder : vscode.ThemeIcon.File,
          root: rootUri
        });
      }
    }
    const picked = await vscode.window.showQuickPick(items, {
      title: "Show Hidden Files",
      placeHolder: "Choose what to show again. The box at the top selects everything.",
      canPickMany: true,
      matchOnDescription: true
    });
    for (const { root, description } of picked ?? []) {
      unhide(this.reviews.of(root), [description ?? ""]);
    }
    await this.reviews.save();
    await this.refresh();
  }

  async unhideAll(): Promise<void> {
    for (const { rootUri } of this.git?.repositories ?? []) {
      this.reviews.of(rootUri).hidden = [];
    }
    await this.reviews.save();
    await this.refresh();
  }

  /** The files that these rows stand for. */
  filesToRevert(rows: Row[]): FileRow[] {
    return [...new Set(rows.flatMap(rowsToRevert))];
  }

  /** How many changed files in these folders and groups aren't in the list, because they are hidden or filtered out. */
  notShownIn(rows: Row[]): number {
    const shown = new Set(this.filesToRevert(rows).map(fileOf));
    const others = new Set<ChangedFile>();
    for (const row of rows) {
      if (!("name" in row)) {
        continue;
      }
      const [first] = filesIn(row);
      for (const file of [...first.parent.files.map(fileOf), ...first.parent.hidden]) {
        const isInside = "folders" in row
          ? file.path.startsWith(row.path + "/")
          : folderOf(file.path) === folderOf(first.file.path) && hasGroupName(file.path, row.name);
        if (isInside && !shown.has(file)) {
          others.add(file);
        }
      }
    }
    return others.size;
  }

  /** The row of the same file after a refresh. */
  current(row: FileRow): FileRow | undefined {
    const uri = uriText(row);
    return this.rows.flatMap(filesOf).find(function isSame(other) { return uriText(other) === uri; });
  }

  gitProgram(): string {
    return this.git?.git.path ?? "git";
  }

  private onChecked(event: vscode.TreeCheckboxChangeEvent<Row>): void {
    for (const state of [vscode.TreeItemCheckboxState.Checked, vscode.TreeItemCheckboxState.Unchecked]) {
      const rows = event.items.filter(function isInState(item) { return item[1] === state; });
      if (rows.length > 0) {
        void this.setReviewed(rows.map(function rowOf(item) { return item[0]; }), state === vscode.TreeItemCheckboxState.Checked);
      }
    }
  }

  private async baseOf(row: FileRow): Promise<string | undefined> {
    const { repository, base } = row.parent;
    return row.file.kind === "New" ? NO_FILE : this.bases.of(repository, base.commit, row.uri.with({ path: row.file.originalPath }));
  }

  /** Reads how much of each file is still reviewed. */
  private async readReviews(files: FileRow[]): Promise<void> {
    const changed = await inBatches(files.filter(this.reviewOf, this), this.readReview.bind(this));
    if (changed.includes(true)) {
      await this.reviews.save();
    }
  }

  /** Returns whether there is something to save. */
  private async readReview(row: FileRow): Promise<boolean> {
    const [content, base] = await Promise.all([contentNow(row), this.baseOf(row)]);
    const known = this.reviewOf(row);
    row.reviewed = isReviewed(known, content, base);
    if (row.reviewed && known?.marks) {
      return false;
    }
    const diff = known && (row.reviewed || known.marks) ? await this.diffOf(row) : undefined;
    // The file can be reviewed again while this waits.
    const review = this.reviewOf(row);
    const state = this.reviews.of(row.parent.repository.rootUri);
    if (review && diff) {
      row.reviewed = saveLines(state, pathIn(row), diff, linesFor(review, diff));
      return row.reviewed || review.content !== diff.content;
    }
    if (review && review === known && review.content !== content) {
      removeReview(state, pathIn(row));
      return true;
    }
    return false;
  }

  async refresh(always = false): Promise<void> {
    clearTimeout(this.timer);
    const request = ++this.request;
    if (!this.git || !(always || this.view.visible || this.hasMarkedEditors)) {
      return;
    }
    const rows: RepositoryRow[] = [];
    let missingBase = false;
    for (const repository of this.git.repositories) {
      const base = await findBase(repository);
      if (!base) {
        missingBase = true;
        continue;
      }
      const row: RepositoryRow = { repository: repository, base: base, files: [], hidden: [] };
      const state = this.reviews.of(repository.rootUri);
      for (const file of await readFiles(repository, base)) {
        const fileRow = { file: file, uri: repository.rootUri.with({ path: file.path }), parent: row, reviewed: false };
        if (isHidden(state, pathIn(fileRow))) {
          row.hidden.push(file);
        } else {
          row.files.push(fileRow);
        }
      }
      await this.readReviews(row.files);
      await this.compare(row.files.filter(this.isOpened, this));
      rows.push(row);
    }
    if (request !== this.request) {
      return;
    }
    this.rows = rows.length > 1 ? rows.filter(hasFiles) : rows;
    this.filesOnDisk.clear();
    // A file that is changed again after a commit starts closed.
    this.opened = new Set(this.rows.flatMap(filesOf).filter(this.isOpened, this).map(uriText));
    this.view.description = this.rows.length === 1 ? "compared with " + this.rows[0].base.label : undefined;
    this.missingBase = missingBase;
    this.show();
  }

  private show(): void {
    const files = this.rows.flatMap(filesOf);
    const hidden = this.rows.reduce(function add(sum, row) { return sum + row.hidden.length; }, 0);
    this.view.message = files.length + hidden > 0
      ? progress(files.length - files.filter(isUnreviewed).length, files.length, hidden)
        + describeFilter(this.deletedFiles, files.map(function toFiltered(row) { return { isDeleted: isDeleted(row), reviewed: row.reviewed }; }), this.onlyUnreviewed)
      : this.emptyMessage(this.missingBase);
    void vscode.commands.executeCommand("setContext", "codeNotesMap.hasHiddenFiles", this.hasHidden());
    this.showExpandButton();
    this.changed.fire();
  }

  private hasHidden(): boolean {
    for (const { rootUri } of this.git?.repositories ?? []) {
      if (this.reviews.of(rootUri).hidden.length > 0) {
        return true;
      }
    }
    return false;
  }

  private emptyMessage(missingBase: boolean): string {
    if (this.git?.state !== "initialized") {
      return "Looking for changes...";
    }
    if (this.git.repositories.length === 0) {
      return "This folder is not a Git repository.";
    }
    return missingBase
      ? "No main branch found to compare with. Enter its name in the setting codeNotesMap.mainBranch."
      : "No changed files.";
  }

  private async connect(): Promise<void> {
    const extension = vscode.extensions.getExtension<GitExtension>("vscode.git");
    if (!extension) {
      this.view.message = "This section needs the Git extension that comes with VS Code. It is turned off.";
      return;
    }
    const exports = await extension.activate();
    this.subscriptions.push(exports.onDidChangeEnablement(this.onEnablementChanged.bind(this, exports)));
    this.onEnablementChanged(exports);
  }

  private onEnablementChanged(extension: GitExtension): void {
    for (const listener of this.watched.values()) {
      listener.dispose();
    }
    this.watched.clear();
    if (!extension.enabled) {
      this.git = undefined;
      this.rows = [];
      this.view.description = undefined;
      this.view.message = "Git is turned off, or not installed. Check the setting git.enabled.";
      this.changed.fire();
      return;
    }
    this.git = extension.getAPI(1);
    this.subscriptions.push(
      this.git.onDidChangeState(this.schedule, this),
      this.git.onDidOpenRepository(this.watch, this),
      this.git.onDidCloseRepository(this.unwatch, this)
    );
    for (const repository of this.git.repositories) {
      this.watch(repository);
    }
    this.schedule();
  }

  private watch(repository: GitRepository): void {
    this.repositoryFound.fire();
    this.watched.set(repository, repository.state.onDidChange(this.schedule, this));
    this.schedule();
  }

  private unwatch(repository: GitRepository): void {
    this.watched.get(repository)?.dispose();
    this.watched.delete(repository);
    this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.refresh.bind(this), UPDATE_DELAY);
  }

  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (event.affectsConfiguration("codeNotesMap.compareWith") || event.affectsConfiguration("codeNotesMap.mainBranch")) {
      this.schedule();
    }
    if (event.affectsConfiguration("codeNotesMap.changesLayout")) {
      this.changed.fire();
    }
  }

  /** For integration tests. */
  snapshot(): { rows: string[]; description: string | undefined; message: string | undefined } {
    const rows: string[] = [];
    for (const row of this.rows.flatMap(filesOf)) {
      rows.push(nameOf(row.file.path) + " | " + describeChange(row.file, row.parent.repository.rootUri.path));
    }
    return { rows: rows, description: this.view.description, message: this.view.message };
  }

  /** For integration tests. */
  find(name: string): FileRow | undefined {
    return this.rows.flatMap(filesOf).find(function matches(row) { return nameOf(row.file.path) === name; });
  }
}

function uriText(row: FileRow): string {
  return row.uri.toString();
}

function nameId(row: Row): string {
  if ("block" in row) {
    return [row.parent.uri.toString(), row.block.line, row.block.removedLine].join("#");
  }
  if ("folders" in row) {
    return "folder:" + row.path;
  }
  if ("repository" in row) {
    return row.repository.rootUri.toString();
  }
  return "files" in row ? "name:" + folderOf(row.files[0].file.path) + "/" + row.name : row.uri.toString();
}

function showsFolders(): boolean {
  return vscode.workspace.getConfiguration("codeNotesMap").get<string>("changesLayout", "list") === "folders";
}

function contentsOf(folder: FolderRow): Row[] {
  return [...folder.folders, ...groupByName(folder.files)];
}

/** The files in a folder, without its subfolders. */
async function readNames(folder: vscode.Uri): Promise<string[] | undefined> {
  try {
    const entries = await vscode.workspace.fs.readDirectory(folder);
    return entries.filter(function isFile([, type]) { return !(type & vscode.FileType.Directory); }).map(function nameIn([name]) { return name; });
  } catch (error) {
    // Git removes a folder with its last file.
    return error instanceof vscode.FileSystemError && error.code === "FileNotFound" ? [] : undefined;
  }
}

/** Part of the context value. A new or deleted file has only one version, so its rows get no Open Diff, and Remove or Recreate instead of Revert. */
function kindSuffix({ file }: FileRow): string {
  return file.kind === "New" || file.kind === "Deleted" ? file.kind : "";
}

function isDeleted(row: FileRow): boolean {
  return row.file.kind === "Deleted";
}

function toHiddenRow(file: ChangedFile): HiddenRow {
  return { file: file };
}

function fileOf(row: FileRow): ChangedFile {
  return row.file;
}

function hasFiles(row: RepositoryRow): boolean {
  return row.files.length + row.hidden.length > 0;
}

function emptyFile(uri: vscode.Uri): vscode.Uri {
  return vscode.Uri.from({ scheme: EMPTY_SCHEME, path: uri.path });
}

async function contentNow(row: FileRow): Promise<string | undefined> {
  return row.file.kind === "Deleted" ? NO_FILE : contentOf(row.uri);
}

function isUnreviewed(row: { reviewed: boolean }): boolean {
  return !row.reviewed;
}

function targetsIn(row: Row): (FileRow | BlockRow)[] {
  return "block" in row ? [row] : filesIn(row);
}

function rowsToRevert(row: Row): FileRow[] {
  return "block" in row ? [row.parent] : filesIn(row);
}

function filesIn(row: Exclude<Row, BlockRow>): FileRow[] {
  if ("folders" in row) {
    return [...row.folders.flatMap(filesIn), ...row.files];
  }
  return "files" in row ? row.files : [row];
}

export function pathIn(row: FileRow): string {
  return row.file.path.slice(row.parent.repository.rootUri.path.length + 1);
}

async function inBatches<T>(items: T[], work: (item: T) => Promise<boolean>): Promise<boolean[]> {
  const results: boolean[] = [];
  for (let i = 0; i < items.length; i += BATCH) {
    results.push(...await Promise.all(items.slice(i, i + BATCH).map(function start(item) { return work(item); })));
  }
  return results;
}

/** Whether selected lines cover part of a block. Removed lines are between two lines, so either one will do. */
function touches(block: Block, first: number, last: number, isOld: boolean): boolean {
  if (isOld) {
    return first < block.removedLine + block.removed && last >= block.removedLine && block.removed > 0;
  }
  return block.added === 0 ? first <= block.line && last >= block.line - 1 : first < block.line + block.added && last >= block.line;
}

function blockItem(row: BlockRow): vscode.TreeItem {
  const { block, diff } = row;
  const item = new vscode.TreeItem(whereIs(block), vscode.TreeItemCollapsibleState.None);
  const lines = block.added > 0
    ? diff.afterText.slice(block.line, block.line + block.added)
    : diff.beforeText.slice(block.removedLine, block.removedLine + block.removed);
  const text = toUtf8(lines.find(function hasText(line) { return line.trim() !== ""; }) ?? "").trim().slice(0, 200);
  const part = row.reviewed || row.reviewedLines === 0 ? "" : row.reviewedLines < block.added
    ? `${row.reviewedLines} of ${block.added} lines \u00B7 `
    : "removed lines not reviewed \u00B7 ";
  item.description = part + text;
  item.tooltip = item.label + "\n" + item.description;
  item.iconPath = new vscode.ThemeIcon(block.added === 0 ? "diff-removed" : block.removed === 0 ? "diff-added" : "diff-modified");
  item.contextValue = "reviewBlock" + kindSuffix(row.parent);
  item.checkboxState = checkbox([row]);
  item.command = { command: "codeNotesMap.goToChange", title: "Go to Change", arguments: [row] };
  return item;
}

/** Such as "Lines 12\u201318". */
function whereIs(block: Block): string {
  if (block.added === 0) {
    return block.removed === 1 ? `1 removed at line ${block.line + 1}` : `${block.removed} removed at line ${block.line + 1}`;
  }
  return block.added === 1 ? `Line ${block.line + 1}` : `Lines ${block.line + 1}\u2013${block.line + block.added}`;
}

function toUtf8(text: string): string {
  return Buffer.from(text, "latin1").toString("utf8");
}

function checkbox(files: { reviewed: boolean }[]): vscode.TreeItem["checkboxState"] {
  const reviewed = !files.some(isUnreviewed);
  return {
    state: reviewed ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked,
    tooltip: reviewed ? "Reviewed" : "Mark as reviewed"
  };
}

function filesOf(row: RepositoryRow): FileRow[] {
  return row.files;
}

async function readFiles(repository: GitRepository, base: Base): Promise<ChangedFile[]> {
  const state = repository.state;
  const tracked = base.commit ? await repository.diffWith(base.commit) : state.indexChanges;
  // Depending on the setting git.untrackedChanges, new files are in either list.
  const untracked = [...state.workingTreeChanges, ...state.untrackedChanges].filter(isUntracked);
  return changedFiles(tracked.map(toReported), untracked.map(toReported), state.mergeChanges.map(toReported));
}

function isUntracked(change: GitChange): boolean {
  return change.status === UNTRACKED;
}

function toReported(change: GitChange): ReportedChange {
  return { path: (change.renameUri ?? change.uri).path, originalPath: change.originalUri.path, status: change.status };
}

async function findBase(repository: GitRepository): Promise<Base | undefined> {
  const settings = vscode.workspace.getConfiguration("codeNotesMap", repository.rootUri);
  const head = repository.state.HEAD;
  if (settings.get<CompareWith>("compareWith", "lastCommit") === "lastCommit" || !head?.commit) {
    return { commit: head?.commit, label: "last commit" };
  }
  const chosen = settings.get("mainBranch", "").trim();
  const candidates = chosen ? [chosen] : [await branchBase(repository, head.name), ...USUAL_MAIN_BRANCHES];
  for (const name of candidates) {
    const commit = name && await mergeBase(repository, name);
    if (commit) {
      return { commit: commit, label: name };
    }
  }
  return undefined;
}

/** The branch this one was started from, when Git knows it. */
async function branchBase(repository: GitRepository, name: string | undefined): Promise<string | undefined> {
  try {
    const base = name ? await repository.getBranchBase(name) : undefined;
    return base?.remote && base.name && !base.name.startsWith(base.remote + "/") ? base.remote + "/" + base.name : base?.name;
  } catch {
    return undefined;
  }
}

async function mergeBase(repository: GitRepository, branch: string): Promise<string | undefined> {
  try {
    return await repository.getMergeBase("HEAD", branch);
  } catch {
    // The branch doesn't exist.
    return undefined;
  }
}
