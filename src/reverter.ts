import { chmod, stat } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import * as vscode from "vscode";
import { folderOf, nameOf } from "./changeModel";
import { BlockRow, ChangesView, FileRow, pathIn, Row } from "./changesView";
import { findEditor, toRange } from "./documents";
import { fingerprint, NO_FILE, toText } from "./fingerprint";
import { Git, GitEntry, toIndexLine } from "./git";
import { RevertBackup, SavedFile, SavedRevert } from "./revertBackup";
import { askDetail, askTitle, countFiles, describeRefused, differingPart, hasMixedBreaks, list, PlannedFile, Refused, revertBlocks, toVersion } from "./revertModel";

/** How long an editor gets to show a file that changed on disk. */
const RELOAD_WAIT = 5000;
const REFRESHED = "The list is up to date now. Check the change, and try again.";
const SYMLINK = "120000";
const SUBMODULE = "160000";
const EXECUTABLE = "100755";

/** A file to revert, as it was when the question was asked. */
interface Plan extends PlannedFile {
  row: FileRow;
  original: vscode.Uri;
  git: Git;
  entry: GitEntry | undefined;
  /** What is on disk. Undefined for a deleted file. */
  content: Uint8Array | undefined;
  /** The text of an editor with unsaved edits. */
  unsaved: string | undefined;
  /** What is staged for the file, under its new and old name. */
  index: string[];
}

/** A reason to leave a file as it is, in words for the user. */
class Refusal extends Error {}

/** Puts files or changed lines back to what the Changes section compares with. */
export class Reverter implements vscode.Disposable {
  private readonly moved = new vscode.EventEmitter<vscode.FileRenameEvent>();
  /** For what is remembered by file name. VS Code's own event would make other extensions change code. */
  readonly onDidMoveFiles = this.moved.event;

  private readonly backup: RevertBackup;
  private isBusy = false;

  constructor(private readonly changes: ChangesView, storage: vscode.Uri) {
    this.backup = new RevertBackup(vscode.Uri.joinPath(storage, "reverts"));
  }

  dispose(): void {
    this.moved.dispose();
  }

  /** Called with the row under the mouse and all selected rows. */
  async revert(row: Row, selected?: Row[]): Promise<void> {
    const rows = selected?.includes(row) ? selected : [row];
    const blocks = rows.filter(isPartOfFile);
    if (blocks.length === 0) {
      await this.alone(this.revertFiles.bind(this, rows));
    } else if (blocks.length === rows.length) {
      await this.alone(this.revertSections.bind(this, blocks));
    } else {
      void vscode.window.showInformationMessage("Select either files or changed lines, not both.");
    }
  }

  async undoLast(): Promise<void> {
    await this.alone(this.undo.bind(this, undefined));
  }

  /** One at a time, so no two of them change the same file. */
  private async alone(work: () => Promise<void>): Promise<void> {
    if (this.isBusy) {
      void vscode.window.showInformationMessage("Still reverting. Try again in a moment.");
      return;
    }
    this.isBusy = true;
    try {
      await work();
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Refusal ? error.message : "Something went wrong while reverting. " + textOf(error));
    } finally {
      this.isBusy = false;
      await this.changes.refresh(true);
    }
  }

  /** Asks the question. Tests replace this. */
  async ask(title: string, detail: string, button: string): Promise<boolean> {
    return await vscode.window.showWarningMessage(title, { modal: true, detail: detail }, button) === button;
  }

  /** Shows what was done. Tests replace this. */
  async tell(message: string, revert: SavedRevert | undefined, failed: string[]): Promise<void> {
    const text = failed.length > 0 ? `${message} Not done: ${list(failed)}` : message;
    const show = failed.length > 0 ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    if (await show(text, ...(revert ? ["Undo"] : [])) === "Undo") {
      await this.alone(this.undo.bind(this, revert));
    }
  }

  private async revertFiles(rows: Row[]): Promise<void> {
    const before = this.changes.filesToRevert(rows);
    const notShown = this.changes.notShownIn(rows);
    if (new Set(before.map(function rootOf(row) { return row.parent.repository; })).size > 1) {
      throw new Refusal("Select files of one repository at a time.");
    }
    await this.changes.refresh(true);
    const { plans, refused } = await this.plan(before);
    if (plans.length === 0) {
      throw new Refusal(refused.map(describeRefused).join("\n"));
    }
    const { commit, label } = plans[0].row.parent.base;
    const isBranch = plans[0].row.parent.repository.state.HEAD?.commit !== commit;
    const base = isBranch ? label : "the last commit";
    const button = isBranch ? "Revert to " + label : "Revert to Last Commit";
    if (!await this.ask(askTitle(plans, base), askDetail(plans, refused, notShown, isBranch, binName()), button)) {
      return;
    }
    await this.checkUnchanged(plans);
    await vscode.window.withProgress({ location: { viewId: "codeNotesMap.changes" } }, this.revertPlans.bind(this, plans, base));
  }

  private async plan(rows: FileRow[]): Promise<{ plans: Plan[]; refused: Refused[] }> {
    const plans: Plan[] = [];
    const refused: Refused[] = [];
    for (const old of rows) {
      const row = this.changes.current(old);
      try {
        if (!row || row.file.kind !== old.file.kind || row.parent.base.commit !== old.parent.base.commit) {
          throw new Refusal("it changed since the list was made");
        }
        plans.push(await this.planFile(row));
      } catch (error) {
        refused.push({ path: old.file.path, reason: error instanceof Refusal ? error.message : textOf(error) });
      }
    }
    return { plans: plans, refused: refused };
  }

  private async planFile(row: FileRow): Promise<Plan> {
    const { repository, base } = row.parent;
    const { file, uri } = row;
    if (file.kind === "Conflict") {
      throw new Refusal("it has a merge conflict. Solve that first");
    }
    const git = this.gitOf(row);
    const original = uri.with({ path: file.originalPath });
    const originalPath = file.originalPath.slice(repository.rootUri.path.length + 1);
    const entry = await git.entryIn(base.commit, originalPath);
    if (!entry && file.kind !== "New") {
      throw new Refusal("its old version can't be found");
    }
    if (entry?.mode === SYMLINK || entry?.mode === SUBMODULE) {
      throw new Refusal(entry.mode === SYMLINK ? "it is a link to another file" : "it is a submodule");
    }
    const content = await readFile(uri);
    if ((content === undefined) !== (file.kind === "Deleted")) {
      throw new Refusal("it changed since the list was made");
    }
    if (file.kind === "Renamed" && !isSameIgnoringCase(uri, original) && await exists(original)) {
      throw new Refusal(`another file is called ${nameOf(original.path)} now`);
    }
    const document = openDocument(uri);
    if (hasOtherUnsavedEditor(uri, document) || (document?.isDirty && content === undefined)) {
      throw new Refusal("it has unsaved edits. Save or close it first");
    }
    const index = await git.indexOf(pathsOf(row));
    return {
      row: row,
      path: file.path,
      originalPath: file.originalPath,
      step: !entry ? "trash" : content === undefined ? "recreate" : file.kind === "Renamed" ? "rename" : "restore",
      hasUnsavedEdits: document?.isDirty === true,
      isStaged: base.commit === repository.state.HEAD?.commit && !isDeepStrictEqual(index, indexLines(entry, originalPath)),
      original: original,
      git: git,
      entry: entry,
      content: content,
      unsaved: document?.isDirty ? document.getText() : undefined,
      index: index
    };
  }

  /** The question can be open for a long time. */
  private async checkUnchanged(plans: Plan[]): Promise<void> {
    await this.changes.refresh(true);
    for (const plan of plans) {
      const row = this.changes.current(plan.row);
      const document = openDocument(plan.row.uri);
      const isSame = row?.file.kind === plan.row.file.kind
        && row.parent.base.commit === plan.row.parent.base.commit
        && isSameContent(await readFile(plan.row.uri), plan.content)
        && (document?.isDirty ? document.getText() : undefined) === plan.unsaved;
      if (!isSame) {
        throw new Refusal(`${nameOf(plan.path)} changed while the question was open, so nothing was reverted. ${REFRESHED}`);
      }
    }
  }

  private async revertPlans(plans: Plan[], base: string): Promise<void> {
    const folder = await this.backup.create();
    const revert: SavedRevert = { folder: folder, files: [] };
    const failed: string[] = [];
    for (const [i, plan] of plans.entries()) {
      try {
        const saved = await this.keep(folder, i, plan);
        // Saved before anything changes, so this can be undone after a crash too.
        revert.files.push(saved.file);
        await this.backup.save(revert);
        try {
          await this.revertFile(plan, saved.base);
        } catch (error) {
          if (await hasContent(plan.row.uri, plan.content && hash(plan.content))) {
            revert.files.pop();
            await this.backup.save(revert);
            await restoreUnsaved(plan.row.uri, plan.unsaved, plan.content);
          }
          throw error;
        }
        await this.revertIndex(plan, saved.file).catch(function explain(error) {
          failed.push(`${nameOf(plan.path)} is reverted, but what is staged for it is not. ${textOf(error)}`);
        });
        await this.backup.save(revert);
      } catch (error) {
        failed.push(nameOf(plan.path) + ": " + textOf(error));
      }
    }
    if (revert.files.length === 0) {
      await this.backup.remove(folder);
      void this.tell("Nothing was reverted.", undefined, failed);
      return;
    }
    void this.tell(`Reverted ${plans.length === 1 ? nameOf(plans[0].path) : countFiles(revert.files.length)} to ${base}.`, revert, failed);
  }

  /** Saves everything that is needed to undo this, and reads the version to go back to. */
  private async keep(folder: vscode.Uri, i: number, plan: Plan): Promise<{ file: SavedFile; base: Uint8Array | undefined }> {
    const { row, content, unsaved } = plan;
    const { repository, base } = row.parent;
    const originalPath = plan.originalPath.slice(repository.rootUri.path.length + 1);
    const old = plan.entry && base.commit ? await plan.git.contentIn(base.commit, originalPath) : undefined;
    const file: SavedFile = {
      uri: row.uri.toString(),
      revertedUri: plan.original.toString(),
      step: plan.step,
      content: content && await this.backup.keep(folder, i, row.uri, content),
      mode: content && await modeOf(row.uri),
      left: old && hash(old),
      unsaved: unsaved === undefined ? undefined : await this.backup.keep(folder, i, row.uri, Buffer.from(unsaved), "-unsaved"),
      root: repository.rootUri.toString()
    };
    return { file: file, base: old };
  }

  private async revertFile(plan: Plan, old: Uint8Array | undefined): Promise<void> {
    const { uri } = plan.row;
    if (plan.unsaved !== undefined) {
      await dropUnsaved(uri);
    }
    if (!isSameContent(await readFile(uri), plan.content)) {
      throw new Refusal("it changed just now");
    }
    if (!old) {
      await moveToBin(uri);
      return;
    }
    if (plan.step === "rename") {
      await this.move(uri, plan.original);
    }
    try {
      await vscode.workspace.fs.writeFile(plan.original, old);
    } catch (error) {
      if (plan.step === "rename") {
        await this.move(plan.original, uri);
      }
      throw error;
    }
    await setExecutable(plan.original, plan.entry?.mode === EXECUTABLE);
  }

  private async move(from: vscode.Uri, to: vscode.Uri): Promise<void> {
    await vscode.workspace.fs.createDirectory(to.with({ path: folderOf(to.path) }));
    await vscode.workspace.fs.rename(from, to);
    this.moved.fire({ files: [{ oldUri: from, newUri: to }] });
  }

  /**
   * Staged changes would make the file look changed after going back to the last commit, and would still be committed.
   * For the main branch they stay. A file that Git doesn't know would be listed as new, so Git gets its name.
   */
  private async revertIndex(plan: Plan, saved: SavedFile): Promise<void> {
    const paths = pathsOf(plan.row);
    const originalPath = paths[paths.length - 1];
    if (plan.isStaged) {
      await plan.git.setIndex(paths, plan.index, indexLines(plan.entry, originalPath));
    } else if (plan.entry && (await plan.git.indexOf([originalPath])).length === 0) {
      await plan.git.track(originalPath);
    } else {
      return;
    }
    saved.staged = { paths: paths, before: plan.index, after: await plan.git.indexOf(paths) };
  }

  /** Reverts blocks with an edit in the editor, so Ctrl+Z works. */
  private async revertSections(rows: BlockRow[]): Promise<void> {
    const files = new Set<FileRow>(rows.map(fileOfBlock));
    if (rows.length > 1) {
      const names = [...files].map(function nameOfRow(row) { return nameOf(row.file.path); });
      const { label } = rows[0].parent.parent.base;
      if (!await this.ask(`Revert ${rows.length} changes to ${label === "last commit" ? "the last commit" : label}?`, `In ${list(names)}\n\nYou can undo this afterwards.`, "Revert")) {
        return;
      }
    }
    await this.changes.refresh(true);
    const revert: SavedRevert = { folder: await this.backup.create(), files: [] };
    const failed: string[] = [];
    let reason = "";
    for (const file of files) {
      try {
        revert.files.push(await this.revertBlocksOf(file, rows.filter(function isIn(row) { return row.parent === file; }), revert.folder, revert.files.length));
        await this.backup.save(revert);
      } catch (error) {
        reason = textOf(error);
        failed.push(nameOf(file.file.path) + ": " + reason);
      }
    }
    if (revert.files.length === 0) {
      await this.backup.remove(revert.folder);
      throw new Refusal(files.size === 1 ? reason : failed.join("\n"));
    }
    const what = rows.length === 1 ? "the change" : "the changes";
    void this.tell(`Reverted ${what} in ${revert.files.length === 1 ? nameOf(vscode.Uri.parse(revert.files[0].uri).path) : countFiles(revert.files.length)}.`, revert, failed);
  }

  private async revertBlocksOf(old: FileRow, blocks: BlockRow[], folder: vscode.Uri, i: number): Promise<SavedFile> {
    const row = this.changes.current(old);
    const shown = blocks[0].diff;
    const diff = row && await this.changes.diffOf(row);
    const { uri } = old;
    const content = await readFile(uri);
    if (!row || !content || diff?.content !== shown.content || diff.base !== shown.base || fingerprint(toText(content)) !== shown.content) {
      throw new Refusal("The file changed since the list was made, so nothing was reverted. " + REFRESHED);
    }
    if (row.file.kind === "Conflict") {
      throw new Refusal("The file has a merge conflict. Solve that first.");
    }
    const { repository, base } = row.parent;
    const originalPath = row.file.originalPath.slice(repository.rootUri.path.length + 1);
    const before = await this.gitOf(row).contentIn(base.commit ?? "", originalPath);
    const document = await vscode.workspace.openTextDocument(uri);
    if (document.isDirty) {
      throw new Refusal("The file has unsaved edits. Save it first.");
    }
    const touchesStart = blocks.some(function isFirst({ block }) { return block.line === 0 || block.removedLine === 0; });
    const newText = await decode(before, document);
    const nowText = await decode(content, document);
    const lineBreak = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
    await waitForText(document, nowText);
    // Without these checks an edit could change more than the block, or put wrong characters in the file.
    const isSafe = !hasMixedBreaks(Buffer.from(content).toString("latin1"))
      && isDeepStrictEqual(toVersion(toText(before)).lines, shown.beforeText)
      && !(touchesStart && hasMark(before) !== hasMark(content))
      && isTextOf(document, nowText)
      // A character that the encoding doesn't have. Saving would lose it.
      && !(newText + nowText).includes("\uFFFD")
      && !newText.includes("\r")
      && toVersion(newText).lines.length === shown.beforeText.length;
    if (!isSafe) {
      throw new Refusal("This change can't be reverted by itself, because of the line endings or the encoding of the file. You can revert the whole file.");
    }
    const edits = revertBlocks(toVersion(newText), toVersion(nowText), blocks.map(function blockOf(item) { return item.block; }), lineBreak);
    const saved: SavedFile = {
      uri: uri.toString(),
      revertedUri: uri.toString(),
      step: "restore",
      content: await this.backup.keep(folder, i, uri, content),
      root: repository.rootUri.toString()
    };
    const { version } = document;
    const editor = findEditor(document) ?? await vscode.window.showTextDocument(document);
    if (document.version !== version || document.isDirty) {
      throw new Refusal("The file changed just now, so nothing was reverted. " + REFRESHED);
    }
    const isDone = await editor.edit(function replace(builder) {
      for (const { start, end, text } of edits) {
        builder.replace(toRange({ start: start, end: end ?? document.lineAt(document.lineCount - 1).range.end }), text);
      }
    });
    if (!isDone) {
      throw new Refusal("The file can't be edited.");
    }
    editor.revealRange(toRange({ start: edits[0].start, end: edits[0].start }), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    if (!await document.save()) {
      throw new Refusal("The change is reverted in the editor, but the file can't be saved. Ctrl+Z brings the change back.");
    }
    saved.left = hash(await readFile(uri) ?? new Uint8Array());
    return saved;
  }

  private async undo(revert: SavedRevert | undefined): Promise<void> {
    const target = revert ?? await this.backup.last();
    if (!target || target.files.length === 0) {
      void vscode.window.showInformationMessage("There is no revert to undo.");
      return;
    }
    const failed: string[] = [];
    const left: SavedFile[] = [];
    // Backwards, so files that took each other's place can go back.
    for (const file of [...target.files].reverse()) {
      try {
        await this.undoFile(target, file);
      } catch (error) {
        left.unshift(file);
        failed.push(nameOf(vscode.Uri.parse(file.uri).path) + ": " + textOf(error));
      }
    }
    const done = target.files.length - left.length;
    target.files = left;
    if (left.length === 0) {
      await this.backup.remove(target.folder);
      vscode.window.setStatusBarMessage(`Brought back the changes in ${countFiles(done)}.`, RELOAD_WAIT);
      return;
    }
    await this.backup.save(target);
    void this.tellNotUndone(target, failed);
  }

  /** Tests replace this. */
  async tellNotUndone(revert: SavedRevert, failed: string[]): Promise<void> {
    if (await vscode.window.showWarningMessage("Not undone: " + list(failed), "Show Backup") === "Show Backup") {
      await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.joinPath(revert.folder, "revert.json"));
    }
  }

  private async undoFile(revert: SavedRevert, file: SavedFile): Promise<void> {
    const uri = vscode.Uri.parse(file.uri);
    const reverted = vscode.Uri.parse(file.revertedUri);
    const content = file.content === undefined ? undefined : await this.backup.read(revert, file.content);
    if (file.step === "restore" && file.mode === undefined && !file.unsaved && !file.staged && content && await hasContent(uri, hash(content))) {
      // Ctrl+Z did it already. With permissions saved, those can still differ.
      return;
    }
    if (!await hasContent(reverted, file.left) || openDocument(reverted)?.isDirty) {
      throw new Refusal("it changed after the revert");
    }
    if (file.step === "rename" && !isSameIgnoringCase(uri, reverted) && await exists(uri)) {
      throw new Refusal(`another file is called ${nameOf(uri.path)} now`);
    }
    const unsaved = file.unsaved === undefined ? undefined : Buffer.from(await this.backup.read(revert, file.unsaved)).toString("utf8");
    if (!content) {
      // The same as in the commit, so nothing is lost.
      await vscode.workspace.fs.delete(reverted);
    } else {
      if (file.step === "rename") {
        await this.move(reverted, uri);
      }
      await vscode.workspace.fs.writeFile(uri, content);
      await setMode(uri, file.mode);
    }
    await restoreUnsaved(uri, unsaved, content);
    if (file.staged) {
      await this.undoIndex(file, file.staged);
    }
  }

  private async undoIndex(file: SavedFile, { paths, before, after }: NonNullable<SavedFile["staged"]>): Promise<void> {
    const git = new Git(this.changes.gitProgram(), vscode.Uri.parse(file.root).fsPath);
    // Something else was staged since then.
    if (isDeepStrictEqual(await git.indexOf(paths), after)) {
      await git.setIndex(paths, after, before);
    }
  }

  private gitOf(row: FileRow): Git {
    return new Git(this.changes.gitProgram(), row.parent.repository.rootUri.fsPath);
  }
}

/** Lines of a new file are the whole file, so they are reverted as a file. */
function isPartOfFile(row: Row): row is BlockRow {
  return "block" in row && row.diff.base !== NO_FILE;
}

function fileOfBlock(row: BlockRow): FileRow {
  return row.parent;
}

/** The path now, and after a rename the old one too. The last one is where the old version was. */
function pathsOf(row: FileRow): string[] {
  const original = row.file.originalPath.slice(row.parent.repository.rootUri.path.length + 1);
  return pathIn(row) === original ? [original] : [pathIn(row), original];
}

function indexLines(entry: GitEntry | undefined, path: string): string[] {
  return entry ? [toIndexLine(entry, path)] : [];
}

function binName(): string {
  return process.platform === "win32" ? "recycle bin" : "trash";
}

function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hash(content: Uint8Array): string {
  return fingerprint(Buffer.from(content).toString("latin1"));
}

/** Undefined when there is no file. */
async function readFile(uri: vscode.Uri): Promise<Uint8Array | undefined> {
  try {
    const { type } = await vscode.workspace.fs.stat(uri);
    if (type !== vscode.FileType.File) {
      throw new Refusal("it is a link or a folder");
    }
    return await vscode.workspace.fs.readFile(uri);
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === "FileNotFound") {
      return undefined;
    }
    throw error;
  }
}

/** Looks at the names in the folder, because Windows and macOS find a file under a name in other letters too. */
async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    const entries = await vscode.workspace.fs.readDirectory(uri.with({ path: folderOf(uri.path) }));
    return entries.some(function isIt([name]) { return name.toLowerCase() === nameOf(uri.path).toLowerCase(); });
  } catch {
    return false;
  }
}

function isSameIgnoringCase(a: vscode.Uri, b: vscode.Uri): boolean {
  return a.path.toLowerCase() === b.path.toLowerCase();
}

function isSameContent(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  return a === undefined || b === undefined ? a === b : Buffer.from(a).equals(b);
}

async function hasContent(uri: vscode.Uri, expected: string | undefined): Promise<boolean> {
  const content = await readFile(uri);
  return (content && hash(content)) === expected;
}

function openDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(function isIt(document) { return document.uri.toString() === uri.toString(); });
}

/** Whether a notebook or another special editor has unsaved edits, which can't be saved in the backup. */
function hasOtherUnsavedEditor(uri: vscode.Uri, document: vscode.TextDocument | undefined): boolean {
  if (document?.isDirty) {
    return false;
  }
  for (const tab of vscode.window.tabGroups.all.flatMap(function tabsOf(group) { return group.tabs; })) {
    if (tab.isDirty && (tab.input as { uri?: vscode.Uri } | undefined)?.uri?.toString() === uri.toString()) {
      return true;
    }
  }
  return false;
}

/** Lets the editor go back to what is on disk. The unsaved text is in the backup by now. */
async function dropUnsaved(uri: vscode.Uri): Promise<void> {
  const editor = await vscode.window.showTextDocument(uri, { preview: false });
  if (vscode.window.activeTextEditor?.document !== editor.document) {
    throw new Refusal("its unsaved edits can't be taken back");
  }
  await vscode.commands.executeCommand("workbench.action.files.revert");
  if (editor.document.isDirty) {
    throw new Refusal("its unsaved edits can't be taken back");
  }
}

/** Types the unsaved edits again, or shows them in a new editor when the file doesn't get there. */
async function restoreUnsaved(uri: vscode.Uri, unsaved: string | undefined, content: Uint8Array | undefined): Promise<void> {
  if (unsaved === undefined || !content) {
    return;
  }
  const document = await vscode.workspace.openTextDocument(uri);
  const saved = await decode(content, document);
  const isReady = await waitForText(document, saved);
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  const { start, end, text } = differingPart(document.getText(), unsaved);
  const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
  if (isReady && isTextOf(document, saved) && await editor.edit(function replace(builder) { builder.replace(range, text); })) {
    return;
  }
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: unsaved, language: document.languageId }));
}

/** An editor needs a moment to show a file that changed on disk. */
async function waitForText(document: vscode.TextDocument, text: string): Promise<boolean> {
  const deadline = Date.now() + RELOAD_WAIT;
  while (!document.isDirty && !isTextOf(document, text) && Date.now() < deadline) {
    await wait(50);
  }
  return isTextOf(document, text);
}

function isTextOf(document: vscode.TextDocument, text: string): boolean {
  return !document.isDirty && document.getText().replaceAll("\r\n", "\n") === text;
}

/** The text of a file with the encoding of its editor, with \n as line break. */
async function decode(content: Uint8Array, document: vscode.TextDocument): Promise<string> {
  // Added in VS Code 1.100. Before that, only UTF-8 passes the checks.
  const text = "decode" in vscode.workspace
    ? await vscode.workspace.decode(content, { encoding: document.encoding })
    : new TextDecoder().decode(content);
  return text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
}

function hasMark(content: Uint8Array): boolean {
  return content[0] === 0xef && content[1] === 0xbb && content[2] === 0xbf;
}

async function moveToBin(uri: vscode.Uri): Promise<void> {
  try {
    await vscode.workspace.fs.delete(uri, { useTrash: true });
  } catch (error) {
    throw new Refusal(`it can't be moved to the ${binName()}, so it is still there. ${textOf(error)}`);
  }
}

async function modeOf(uri: vscode.Uri): Promise<number | undefined> {
  return hasModes(uri) ? (await stat(uri.fsPath)).mode & 0o777 : undefined;
}

async function setMode(uri: vscode.Uri, mode: number | undefined): Promise<void> {
  if (mode !== undefined && hasModes(uri)) {
    await chmod(uri.fsPath, mode);
  }
}

async function setExecutable(uri: vscode.Uri, isExecutable: boolean): Promise<void> {
  const mode = await modeOf(uri);
  if (mode !== undefined && isExecutable !== ((mode & 0o100) !== 0)) {
    // Whoever may read the file may run it, as Git does it.
    await setMode(uri, isExecutable ? mode | ((mode & 0o444) >> 2) : mode & ~0o111);
  }
}

function hasModes(uri: vscode.Uri): boolean {
  return process.platform !== "win32" && uri.scheme === "file";
}
