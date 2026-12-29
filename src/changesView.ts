import * as vscode from "vscode";
import { ChangedFile, ChangedFolder, changedFiles, describeChange, folderBelow, folderOf, groupByFolder, groupByName, nameOf, ReportedChange, SameName, UNTRACKED, whatChanged } from "./changeModel";
import { BaseVersions, contentOf, NO_FILE } from "./fingerprint";
import { GitApi, GitChange, GitExtension, GitRepository } from "./gitApi";
import { addReview, hide, isHidden, isReviewed, progress, removeReview, unhide } from "./reviewModel";
import { ReviewStore } from "./reviewStore";

const UPDATE_DELAY = 300;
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
  hidden: number;
}

interface FileRow {
  file: ChangedFile;
  uri: vscode.Uri;
  parent: RepositoryRow;
  reviewed: boolean;
}

type FolderRow = ChangedFolder<FileRow>;
type NameRow = SameName<FileRow>;
type Row = RepositoryRow | FolderRow | NameRow | FileRow;

/** The Changes section: files changed in Git, to go through and mark as reviewed. */
export class ChangesView implements vscode.TreeDataProvider<Row>, vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private readonly view: vscode.TreeView<Row>;
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly watched = new Map<GitRepository, vscode.Disposable>();
  private git: GitApi | undefined;
  private rows: RepositoryRow[] = [];
  private timer: NodeJS.Timeout | undefined;
  private request = 0;
  private missingBase = false;
  private onlyUnreviewed = false;
  private readonly bases = new BaseVersions();

  constructor(private readonly reviews: ReviewStore) {
    this.view = vscode.window.createTreeView("codeNotesMap.changes", {
      treeDataProvider: this,
      canSelectMany: true,
      // The state of a folder follows from its files.
      manageCheckboxStateManually: true
    });
    this.view.message = "Looking for changes...";
    this.subscriptions.push(
      this.changed,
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

  getChildren(row?: Row): Row[] {
    if (!row) {
      return this.rows.length === 1 ? this.getChildren(this.rows[0]) : this.rows;
    }
    if ("repository" in row) {
      const files = this.onlyUnreviewed ? row.files.filter(isUnreviewed) : row.files;
      return showsFolders() ? contentsOf(groupByFolder(files, row.repository.rootUri.path)) : groupList(files);
    }
    if ("folders" in row) {
      return contentsOf(row);
    }
    return "files" in row ? row.files : [];
  }

  getTreeItem(row: Row): vscode.TreeItem {
    if ("folders" in row) {
      const item = new vscode.TreeItem(row.name, vscode.TreeItemCollapsibleState.Expanded);
      item.resourceUri = vscode.Uri.file(row.path);
      item.id = "folder:" + row.path;
      item.contextValue = "changedFolder";
      item.checkboxState = checkbox(filesIn(row));
      item.iconPath = vscode.ThemeIcon.Folder;
      return item;
    }
    if ("repository" in row) {
      const item = new vscode.TreeItem(nameOf(row.repository.rootUri.path), vscode.TreeItemCollapsibleState.Expanded);
      item.id = row.repository.rootUri.toString();
      item.description = "compared with " + row.base.label;
      item.iconPath = new vscode.ThemeIcon("repo");
      return item;
    }
    if ("files" in row) {
      const { file, parent } = row.files[0];
      const item = new vscode.TreeItem(row.name, vscode.TreeItemCollapsibleState.Expanded);
      item.id = "name:" + folderOf(file.path) + "/" + row.name;
      const folder = showsFolders() ? "" : folderBelow(file.path, parent.repository.rootUri.path);
      item.description = row.files.length + " files" + (folder && " \u00B7 " + folder);
      item.iconPath = new vscode.ThemeIcon("files");
      item.contextValue = "changedGroup";
      item.checkboxState = checkbox(row.files);
      return item;
    }
    const item = new vscode.TreeItem(nameOf(row.file.path), vscode.TreeItemCollapsibleState.None);
    item.id = row.uri.toString();
    item.description = showsFolders() ? whatChanged(row.file) : describeChange(row.file, row.parent.repository.rootUri.path);
    item.tooltip = row.uri.fsPath + "\n" + item.description;
    // Gives the row the icon of its file type, and the same colors as in the Explorer.
    item.resourceUri = row.uri;
    item.iconPath = vscode.ThemeIcon.File;
    item.contextValue = "changedFile";
    item.checkboxState = checkbox([row]);
    item.command = row.file.kind === "Deleted"
      ? { command: "codeNotesMap.openDiff", title: "Open Diff", arguments: [row] }
      : { command: "vscode.open", title: "Open File", arguments: [row.uri] };
    return item;
  }

  async openDiff(row: FileRow): Promise<void> {
    const { commit, label } = row.parent.base;
    const original = row.uri.with({ path: row.file.originalPath });
    const before = commit && this.git && row.file.kind !== "New"
      ? this.git.toGitUri(original, commit)
      : emptyFile(row.uri);
    const after = row.file.kind === "Deleted" ? emptyFile(row.uri) : row.uri;
    await vscode.commands.executeCommand("vscode.diff", before, after, `${nameOf(row.file.path)} (${label} \u2194 now)`);
  }

  /** Marks files as reviewed, or not. A folder or group stands for the files in it. */
  async setReviewed(rows: Row[], reviewed: boolean): Promise<void> {
    const files = new Set(rows.flatMap(filesIn));
    let unreadable = 0;
    for (const row of files) {
      const state = this.reviews.of(row.parent.repository.rootUri);
      if (!reviewed) {
        removeReview(state, pathIn(row));
        row.reviewed = false;
        continue;
      }
      const [content, base] = await Promise.all([contentNow(row), this.baseOf(row)]);
      if (content && base) {
        addReview(state, pathIn(row), content, base);
        row.reviewed = true;
      } else {
        unreadable++;
      }
    }
    await this.reviews.save();
    this.show();
    await this.refresh();
    if (unreadable > 0) {
      void vscode.window.showWarningMessage(unreadable === 1
        ? "One file can't be read, so it can't be marked as reviewed."
        : unreadable + " files can't be read, so they can't be marked as reviewed.");
    }
  }

  showOnlyUnreviewed(only: boolean): void {
    this.onlyUnreviewed = only;
    void vscode.commands.executeCommand("setContext", "codeNotesMap.onlyUnreviewed", only);
    this.show();
  }

  /** Hides files or folders. Called with the row under the mouse and all selected rows. */
  async hide(row: Row, selected?: Row[]): Promise<void> {
    for (const item of selected?.includes(row) ? selected : [row]) {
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

  /** Reads which files are still as they were when they were reviewed. Forgets the review of the others. */
  private async readReviews(files: FileRow[]): Promise<void> {
    let forgot = false;
    for (const row of files) {
      const reviewed = this.reviews.of(row.parent.repository.rootUri).reviewed;
      const review = reviewed[pathIn(row)];
      if (!review) {
        continue;
      }
      const content = await contentNow(row);
      row.reviewed = isReviewed(review, content, await this.baseOf(row));
      // The file can be reviewed again while this waits.
      if (review.content !== content && reviewed[pathIn(row)] === review) {
        delete reviewed[pathIn(row)];
        forgot = true;
      }
    }
    if (forgot) {
      await this.reviews.save();
    }
  }

  async refresh(): Promise<void> {
    clearTimeout(this.timer);
    const request = ++this.request;
    if (!this.git || !this.view.visible) {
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
      const row: RepositoryRow = { repository: repository, base: base, files: [], hidden: 0 };
      const state = this.reviews.of(repository.rootUri);
      for (const file of await readFiles(repository, base)) {
        const fileRow = { file: file, uri: repository.rootUri.with({ path: file.path }), parent: row, reviewed: false };
        if (isHidden(state, pathIn(fileRow))) {
          row.hidden++;
        } else {
          row.files.push(fileRow);
        }
      }
      await this.readReviews(row.files);
      rows.push(row);
    }
    if (request !== this.request) {
      return;
    }
    this.rows = rows.length > 1 ? rows.filter(hasFiles) : rows;
    this.view.description = this.rows.length === 1 ? "compared with " + this.rows[0].base.label : undefined;
    this.missingBase = missingBase;
    this.show();
  }

  private show(): void {
    const files = this.rows.flatMap(filesOf);
    const hidden = this.rows.reduce(function add(sum, row) { return sum + row.hidden; }, 0);
    this.view.message = files.length + hidden > 0
      ? progress(files.length - files.filter(isUnreviewed).length, files.length, hidden)
      : this.emptyMessage(this.missingBase);
    void vscode.commands.executeCommand("setContext", "codeNotesMap.hasHiddenFiles", this.hasHidden());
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

function showsFolders(): boolean {
  return vscode.workspace.getConfiguration("codeNotesMap").get<string>("changesLayout", "list") === "folders";
}

function contentsOf(folder: FolderRow): Row[] {
  return [...folder.folders, ...groupByName(folder.files)];
}

/** The rows of the list, where the files of a folder are next to each other. */
function groupList(files: FileRow[]): Row[] {
  const folders = new Map<string, FileRow[]>();
  for (const row of files) {
    const folder = folderOf(row.file.path);
    folders.set(folder, [...folders.get(folder) ?? [], row]);
  }
  return [...folders.values()].flatMap(groupByName<FileRow>);
}

function hasFiles(row: RepositoryRow): boolean {
  return row.files.length + row.hidden > 0;
}

function emptyFile(uri: vscode.Uri): vscode.Uri {
  return vscode.Uri.from({ scheme: EMPTY_SCHEME, path: uri.path });
}

async function contentNow(row: FileRow): Promise<string | undefined> {
  return row.file.kind === "Deleted" ? NO_FILE : contentOf(row.uri);
}

function isUnreviewed(row: FileRow): boolean {
  return !row.reviewed;
}

function filesIn(row: Row): FileRow[] {
  if ("folders" in row) {
    return [...row.folders.flatMap(filesIn), ...row.files];
  }
  return "files" in row ? row.files : [row];
}

function pathIn(row: FileRow): string {
  return row.file.path.slice(row.parent.repository.rootUri.path.length + 1);
}

function checkbox(files: FileRow[]): vscode.TreeItem["checkboxState"] {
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
