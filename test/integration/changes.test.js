const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");

let api;
let changes;
let root;

function git(...args) {
  cp.execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: root });
}

function write(name, text) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
}

async function waitFor(check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out. Changes: " + JSON.stringify(changes.snapshot()));
}

function shows(...rows) {
  return function check() { return JSON.stringify(changes.snapshot().rows) === JSON.stringify(rows); };
}

// Files outside the open folder aren't watched, so ask for the status after changing them.
async function status() {
  await api.repositories.find(function matches(repository) { return path.basename(repository.rootUri.fsPath) === path.basename(root); }).status();
}

function diffTab() {
  return vscode.window.tabGroups.activeTabGroup.activeTab;
}

describe("changes", function () {
  before(async function () {
    changes = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).changes;
    api = (await vscode.extensions.getExtension("vscode.git").activate()).getAPI(1);
    await vscode.commands.executeCommand("codeNotesMap.changes.focus");
    await waitFor(function empty() { return changes.snapshot().message === "This folder is not a Git repository."; });
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "changes-")));
    git("init", "-b", "main");
    write("src/kept.cs", "one\n");
    write("src/old.cs", "a file that is long enough\nto be recognized\nafter a rename\n");
    write("gone.cs", "x\n");
    git("add", ".");
    git("commit", "-m", "first");
    git("checkout", "-b", "feature");
    write("committed.cs", "committed on the branch\n");
    git("add", ".");
    git("commit", "-m", "second");
    await api.openRepository(vscode.Uri.file(root));
  });

  after(async function () {
    await vscode.workspace.getConfiguration("codeNotesMap").update("compareWith", undefined, vscode.ConfigurationTarget.Global);
    await vscode.workspace.getConfiguration("codeNotesMap").update("mainBranch", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  it("says when nothing has changed", async function () {
    await waitFor(function clean() { return changes.snapshot().message === "No changed files."; });
  });

  it("lists the changed files", async function () {
    write("src/kept.cs", "two\n");
    write("new.cs", "x\n");
    fs.rmSync(path.join(root, "gone.cs"));
    git("mv", "src/old.cs", "src/renamed.cs");
    await status();
    await waitFor(shows("gone.cs | Deleted", "new.cs | New", "kept.cs | Changed \u00B7 src", "renamed.cs | Renamed from old.cs \u00B7 src"));
    assert.strictEqual(changes.snapshot().description, "compared with last commit");
  });

  it("shows the files in folders", async function () {
    await vscode.commands.executeCommand("codeNotesMap.showChangesAsFolders");
    const [folder, , file] = changes.getChildren();
    assert.strictEqual(changes.getTreeItem(folder).label, "src");
    assert.strictEqual(changes.getTreeItem(file).label, "new.cs");
    assert.deepStrictEqual(changes.getChildren(folder).map(function text(row) { return changes.getTreeItem(row).description; }), ["Changed", "Renamed from old.cs"]);
    await vscode.commands.executeCommand("codeNotesMap.showChangesAsList");
    assert.strictEqual(changes.getChildren().length, 4);
  });

  it("groups files with the same name", async function () {
    write("src/kept.xsd", "x\n");
    await status();
    await waitFor(function listed() { return changes.find("kept.xsd"); });
    const group = changes.getChildren().find(function matches(row) { return row.name === "kept"; });
    assert.strictEqual(changes.getTreeItem(group).description, "2 files \u00B7 src");
    assert.deepStrictEqual(changes.getChildren(group), [changes.find("kept.cs"), changes.find("kept.xsd")]);
    fs.rmSync(path.join(root, "src/kept.xsd"));
    await status();
    await waitFor(function gone() { return !changes.find("kept.xsd"); });
  });

  it("opens the diff of changed, renamed, new, and deleted files", async function () {
    for (const [name, before] of [["kept.cs", "one\n"], ["renamed.cs", "a file that"], ["new.cs", ""], ["gone.cs", "x\n"]]) {
      await vscode.commands.executeCommand("codeNotesMap.openDiff", changes.find(name));
      await waitFor(function opened() { return diffTab()?.label === name + " (last commit \u2194 now)"; });
      const document = await vscode.workspace.openTextDocument(diffTab().input.original);
      assert.ok(before ? document.getText().startsWith(before) : document.getText() === "", name);
    }
  });

  it("marks files as reviewed until their content changes", async function () {
    await changes.setReviewed([changes.find("kept.cs"), changes.find("renamed.cs"), changes.find("gone.cs")], true);
    assert.strictEqual(changes.snapshot().message, "3 of 4 reviewed");
    changes.showOnlyUnreviewed(true);
    assert.deepStrictEqual(changes.getChildren(), [changes.find("new.cs")]);
    changes.showOnlyUnreviewed(false);

    git("add", "src/kept.cs");
    await status();
    await changes.refresh();
    assert.strictEqual(changes.find("kept.cs").reviewed, true, "staging keeps the mark");

    write("src/kept.cs", "three\n");
    await changes.refresh();
    assert.strictEqual(changes.find("kept.cs").reviewed, false);
    write("src/kept.cs", "two\n");
    await changes.refresh();
    assert.strictEqual(changes.find("kept.cs").reviewed, false, "a removed mark does not come back");
    assert.strictEqual(changes.snapshot().message, "2 of 4 reviewed");
  });

  it("marks every file in a folder", async function () {
    await vscode.commands.executeCommand("codeNotesMap.showChangesAsFolders");
    const folder = changes.getChildren()[0];
    assert.strictEqual(changes.getTreeItem(folder).checkboxState.state, vscode.TreeItemCheckboxState.Unchecked);
    changes.onChecked({ items: [[folder, vscode.TreeItemCheckboxState.Checked]] });
    await waitFor(function all() { return changes.snapshot().message === "3 of 4 reviewed"; });
    assert.strictEqual(changes.getTreeItem(changes.getChildren()[0]).checkboxState.state, vscode.TreeItemCheckboxState.Checked);
  });

  it("hides files and folders until they are shown again", async function () {
    await vscode.commands.executeCommand("codeNotesMap.hideFile", changes.getChildren()[0]);
    assert.strictEqual(changes.snapshot().message, "1 of 2 reviewed, 2 hidden");
    await vscode.commands.executeCommand("codeNotesMap.hideFile", changes.find("new.cs"));
    await vscode.commands.executeCommand("codeNotesMap.hideFile", changes.find("gone.cs"));
    assert.strictEqual(changes.snapshot().message, "All 4 changed files are hidden.");
    write("src/another.cs", "x\n");
    await status();
    await changes.refresh();
    assert.strictEqual(changes.snapshot().message, "All 5 changed files are hidden.");
    fs.rmSync(path.join(root, "src/another.cs"));
    await status();
    await vscode.commands.executeCommand("codeNotesMap.showAllHiddenFiles");
    assert.strictEqual(changes.snapshot().message, "3 of 4 reviewed");
    await vscode.commands.executeCommand("codeNotesMap.showChangesAsList");
  });

  it("compares with the main branch", async function () {
    await vscode.commands.executeCommand("codeNotesMap.compareWithMainBranch");
    await waitFor(shows("committed.cs | New", "gone.cs | Deleted", "new.cs | New", "kept.cs | Changed \u00B7 src", "renamed.cs | Renamed from old.cs \u00B7 src"));
    assert.strictEqual(changes.snapshot().description, "compared with main");
    // The whole change of kept.cs is the one that was reviewed, so the mark stays after a commit too.
    assert.strictEqual(changes.find("kept.cs").reviewed, true);
    git("commit", "-m", "third", "--", "src/kept.cs");
    await status();
    await changes.refresh();
    assert.strictEqual(changes.find("kept.cs").reviewed, true);
    write("committed.cs", "committed on the branch\nand changed\n");
    await vscode.commands.executeCommand("codeNotesMap.compareWithLastCommit");
    await waitFor(function listed() { return changes.find("committed.cs")?.file.kind === "Changed"; });
    await changes.setReviewed([changes.find("committed.cs")], true);
    await vscode.commands.executeCommand("codeNotesMap.compareWithMainBranch");
    await waitFor(function listed() { return changes.find("committed.cs")?.file.kind === "New"; });
    assert.strictEqual(changes.find("committed.cs").reviewed, false, "the part from earlier commits was not reviewed");
    await vscode.workspace.getConfiguration("codeNotesMap").update("mainBranch", "missing", vscode.ConfigurationTarget.Global);
    await waitFor(function explains() { return changes.snapshot().message?.startsWith("No main branch found"); });
  });

  it("does not keep refreshing by itself", async function () {
    // Git checks for changes up to 6 seconds after the last one, so one more refresh is expected here.
    const quiet = 8000;
    const deadline = Date.now() + 25000;
    let request = changes.request;
    let since = Date.now();
    while (Date.now() - since < quiet) {
      assert.ok(Date.now() < deadline, "still refreshing");
      await new Promise(function wait(resolve) { setTimeout(resolve, 100); });
      if (changes.request !== request) {
        request = changes.request;
        since = Date.now();
      }
    }
  });
});
