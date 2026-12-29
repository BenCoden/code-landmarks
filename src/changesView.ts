import * as vscode from "vscode";
import { ChangedFile, ChangedFolder, changedFiles, describeChange, folderBelow, folderOf, groupByFolder, groupByName, nameOf, ReportedChange, SameName, UNTRACKED, whatChanged } from "./changeModel";
import { GitApi, GitChange, GitExtension, GitRepository } from "./gitApi";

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
  files: FileRow[];
}

interface FileRow {
  file: ChangedFile;
  uri: vscode.Uri;
  parent: RepositoryRow;
}

type FolderRow = ChangedFolder<FileRow>;
type NameRow = SameName<FileRow>;
type Row = RepositoryRow | FolderRow | NameRow | FileRow;

/** The Changes section: files changed in Git that still exist. */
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

  constructor() {
    this.view = vscode.window.createTreeView("codeNotesMap.changes", { treeDataProvider: this });
    this.view.message = "Looking for changes...";
    this.subscriptions.push(
      this.changed,
      this.view,
      this.view.onDidChangeVisibility(this.schedule, this),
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

  /** The other side of the diff of a new file. */
  provideTextDocumentContent(): string {
    return "";
  }

  getChildren(row?: Row): Row[] {
    if (!row) {
      return this.rows.length === 1 ? this.getChildren(this.rows[0]) : this.rows;
    }
    if ("repository" in row) {
      return showsFolders() ? contentsOf(groupByFolder(row.files, row.repository.rootUri.path)) : groupList(row.files);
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
    item.command = { command: "vscode.open", title: "Open File", arguments: [row.uri] };
    return item;
  }

  async openDiff(row: FileRow): Promise<void> {
    const { commit, label } = row.parent.base;
    const original = row.uri.with({ path: row.file.originalPath });
    const before = commit && this.git && row.file.kind !== "New"
      ? this.git.toGitUri(original, commit)
      : vscode.Uri.from({ scheme: EMPTY_SCHEME, path: row.uri.path });
    await vscode.commands.executeCommand("vscode.diff", before, row.uri, `${nameOf(row.file.path)} (${label} \u2194 now)`);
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
      const row: RepositoryRow = { repository: repository, base: base, files: [] };
      for (const file of await readFiles(repository, base)) {
        row.files.push({ file: file, uri: repository.rootUri.with({ path: file.path }), parent: row });
      }
      rows.push(row);
    }
    if (request !== this.request) {
      return;
    }
    this.rows = rows.length > 1 ? rows.filter(hasFiles) : rows;
    this.view.description = this.rows.length === 1 ? "compared with " + this.rows[0].base.label : undefined;
    this.view.message = this.rows.some(hasFiles) ? undefined : this.emptyMessage(missingBase);
    this.changed.fire();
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
  return row.files.length > 0;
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
