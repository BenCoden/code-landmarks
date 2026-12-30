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

  it("puts a line through the name of a deleted file until it is restored", async function () {
    const deleted = changes.getTreeItem(changes.find("gone.cs"));
    assert.strictEqual(deleted.label.replace(/\u0335/g, ""), "gone.cs");
    assert.strictEqual(deleted.label.length, 2 * "gone.cs".length);
    assert.strictEqual(deleted.accessibilityInformation.label, "gone.cs, Deleted");
    assert.strictEqual(changes.getTreeItem(changes.find("renamed.cs")).label, "renamed.cs");

    write("gone.cs", "restored and changed\n");
    await status();
    await waitFor(function restored() { return changes.find("gone.cs")?.file.kind === "Changed"; });
    assert.strictEqual(changes.getTreeItem(changes.find("gone.cs")).label, "gone.cs");
    fs.rmSync(path.join(root, "gone.cs"));
    await status();
    await waitFor(function gone() { return changes.find("gone.cs")?.file.kind === "Deleted"; });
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

  describe("a group whose files are deleted", function () {
    let names;

    async function change(name, text) {
      const file = path.join(root, name);
      if (text === undefined) {
        fs.rmSync(file);
      } else {
        write(name, text);
      }
      await status();
    }

    function group() {
      return changes.getChildren().find(function matches(row) { return row.name === "Order"; });
    }

    async function label() {
      return (await changes.getTreeItem(group())).label;
    }

    async function waitForKind(name, kind) {
      await waitFor(function matches() { return changes.find(name)?.file.kind === kind; });
    }

    before(async function () {
      await vscode.workspace.getConfiguration("codeNotesMap").update("mainBranch", undefined, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand("codeNotesMap.compareWithLastCommit");
      names = ["sets/Order.cs", "sets/Order.Designer.cs", "sets/Order.xsd", "sets/OrderLine.cs"];
      for (const name of names) {
        write(name, "x\n");
      }
      git("add", "sets");
      git("commit", "-m", "sets", "--", "sets");
      await change("sets/Order.cs");
      await change("sets/Order.Designer.cs");
      await waitFor(group);
      await waitForKind("Order.Designer.cs", "Deleted");
    });

    after(async function () {
      for (const name of names) {
        write(name, "x\n");
      }
      await status();
      await waitFor(function clean() { return !group() && !changes.find("Order.xsd"); });
    });

    it("has no line while an unchanged file with the name is left", async function () {
      assert.strictEqual(await label(), "Order");
    });

    it("has a line when all are deleted, in both layouts", async function () {
      await change("sets/Order.xsd");
      await waitForKind("Order.xsd", "Deleted");
      const item = await changes.getTreeItem(group());
      assert.strictEqual(item.label, "O\u0335r\u0335d\u0335e\u0335r\u0335");
      assert.strictEqual(item.accessibilityInformation.label, "Order, 3 files \u00B7 sets, all files deleted");
      assert.strictEqual(item.tooltip, "Order\n3 files \u00B7 sets\nAll files deleted");
      assert.strictEqual(item.contextValue, "changedGroup");

      await vscode.commands.executeCommand("codeNotesMap.showChangesAsFolders");
      const folder = changes.getChildren().find(function matches(row) { return row.name === "sets"; });
      assert.strictEqual(changes.getTreeItem(folder).label, "sets");
      assert.strictEqual((await changes.getTreeItem(changes.getChildren(folder)[0])).label, item.label);
      await vscode.commands.executeCommand("codeNotesMap.showChangesAsList");
    });

    it("has no line while a hidden file is not deleted", async function () {
      await change("sets/Order.xsd", "changed\n");
      await waitForKind("Order.xsd", "Changed");
      assert.strictEqual(changes.getTreeItem(group()).label, "Order");
      await changes.hide(changes.find("Order.xsd"));
      assert.strictEqual(group().files.length, 2);
      assert.strictEqual(await label(), "Order");

      await change("sets/Order.xsd");
      await waitFor(function gone() { return group().files[0].parent.hidden[0]?.kind === "Deleted"; });
      assert.notStrictEqual(await label(), "Order");
      await changes.unhideAll();
    });

    it("has no line while a reviewed file that isn't shown is not deleted", async function () {
      await change("sets/Order.xsd", "changed\n");
      await waitForKind("Order.xsd", "Changed");
      await changes.setReviewed([changes.find("Order.xsd")], true);
      changes.showOnlyUnreviewed(true);
      assert.strictEqual(group().files.length, 2);
      assert.strictEqual(await label(), "Order");
      changes.showOnlyUnreviewed(false);
      await changes.setReviewed([changes.find("Order.xsd")], false);
      await change("sets/Order.xsd");
      await waitForKind("Order.xsd", "Deleted");
    });

    it("can be left out, or be all that is shown", async function () {
      await change("sets/Order.xsd", "changed\n");
      await waitForKind("Order.xsd", "Changed");
      const run = vscode.commands.executeCommand;
      function names() {
        return changes.getChildren().flatMap(function inside(row) { return row.files ?? row; }).map(function nameOf(row) { return path.basename(row.file.path); });
      }
      const all = names();
      const { rows } = changes.snapshot();
      const total = rows.length;
      const deleted = rows.filter(function isDeleted(row) { return / \| Deleted/.test(row); }).length;
      assert.ok(all.includes("renamed.cs") && deleted >= 3);

      await run("codeNotesMap.hideDeletedFiles");
      assert.strictEqual(names().length, total - deleted);
      assert.ok(names().includes("Order.xsd") && names().includes("renamed.cs") && !names().includes("gone.cs"));
      assert.strictEqual(group(), undefined, "one file is not a group");
      assert.match(changes.snapshot().message, new RegExp(`^\\d of ${total} reviewed, ${deleted} deleted files not shown$`));
      await run("codeNotesMap.showChangesAsFolders");
      const folder = changes.getChildren().find(function matches(row) { return row.name === "sets"; });
      assert.strictEqual(changes.filesToRevert([folder]).length, 1);
      assert.strictEqual(changes.notShownIn([folder]), 2);
      await changes.setReviewed([folder], true);
      assert.deepStrictEqual([changes.find("Order.xsd").reviewed, changes.find("Order.cs").reviewed], [true, false]);
      await changes.setReviewed([folder], false);
      await run("codeNotesMap.showChangesAsList");

      await run("codeNotesMap.showOnlyDeletedFiles");
      assert.strictEqual(names().length, deleted);
      assert.strictEqual(await label(), "Order", "the .xsd is left, but not shown");
      assert.match(changes.snapshot().message, /, only deleted files shown$/);
      changes.showOnlyUnreviewed(true);
      await changes.setReviewed([changes.find("gone.cs")], true);
      assert.strictEqual(names().length, deleted - 1);
      await changes.setReviewed([changes.find("gone.cs")], false);
      changes.showOnlyUnreviewed(false);

      await run("codeNotesMap.clearDeletedFilter");
      assert.deepStrictEqual(names(), all);
      await change("sets/Order.xsd");
      await waitForKind("Order.xsd", "Deleted");
    });

    it("loses the line when a file is restored, and has it when the whole folder is gone", async function () {
      await change("sets/OrderLine.cs");
      fs.rmSync(path.join(root, "sets"), { recursive: true, force: true });
      await status();
      await waitForKind("OrderLine.cs", "Deleted");
      assert.notStrictEqual(await label(), "Order");

      await change("sets/Order.cs", "x\n");
      await waitFor(function restored() { return !changes.find("Order.cs"); });
      assert.strictEqual(await label(), "Order");
    });
  });

  it("opens the diff of changed, renamed, new, and deleted files", async function () {
    for (const [name, before] of [["kept.cs", "one\n"], ["renamed.cs", "a file that"], ["new.cs", ""], ["gone.cs", "x\n"]]) {
      await vscode.commands.executeCommand("codeNotesMap.openDiff", changes.find(name));
      await waitFor(function opened() { return diffTab()?.label === name + " (last commit \u2194 now)"; });
      const document = await vscode.workspace.openTextDocument(diffTab().input.original);
      assert.ok(before ? document.getText().startsWith(before) : document.getText() === "", name);
    }
  });

  it("offers what fits the kind of file", async function () {
    const { contributes } = vscode.extensions.getExtension("bencoden.code-notes-map").packageJSON;
    /** The buttons on a row, or with a number of selected rows the right-click menu. */
    function commandsOn(row, selected) {
      const { contextValue } = changes.getTreeItem(row);
      return contributes.menus["view/item/context"].filter(function matches({ when, group }) {
        return group.startsWith("inline") === (selected === undefined) && when.split(" || ").some(function isTrue(option) {
          const pattern = /viewItem =~ \/(.*?)\//.exec(option);
          return pattern && new RegExp(pattern[1]).test(contextValue)
            && !(option.includes("!listMultiSelection") ? selected > 1 : option.includes("listMultiSelection") && selected === 1);
        });
      }).map(function short({ command }) { return command.split(".")[1]; }).sort();
    }
    const expected = { "kept.cs": ["openDiff", "revert"], "renamed.cs": ["openDiff", "revert"], "new.cs": ["removeNew"], "gone.cs": ["recreate"] };
    for (const [name, commands] of Object.entries(expected)) {
      const row = changes.find(name);
      assert.deepStrictEqual(commandsOn(row), ["hideFile", ...commands].sort(), name);
      assert.deepStrictEqual(commandsOn(row, 1), ["colorFile", "hideFile", ...commands].sort(), name);
      assert.ok(commandsOn(row, 2).includes("revert") && !commandsOn(row, 2).some(function isSpecial(command) { return command === "removeNew" || command === "recreate"; }), name);
    }
    const [changed] = await changes.getChildren(changes.find("kept.cs"));
    const [added] = await changes.getChildren(changes.find("new.cs"));
    assert.deepStrictEqual(commandsOn(changed), ["openDiff", "revert"]);
    assert.deepStrictEqual(commandsOn(added), ["removeNew"]);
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

  describe("by line", function () {
    let editor;

    async function open(name) {
      editor = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, name)));
    }

    async function mark(command, first, last = first) {
      editor.selection = new vscode.Selection(first, 0, last, 1);
      await vscode.commands.executeCommand("codeNotesMap." + command);
    }

    function describeRow(row) {
      const item = changes.getTreeItem(row);
      return (item.checkboxState.state ? "[x] " : "[ ] ") + item.label + " | " + item.description;
    }

    async function blocks(name) {
      return (await changes.getChildren(changes.find(name))).map(describeRow);
    }

    before(async function () {
      const settings = vscode.workspace.getConfiguration("codeNotesMap");
      await settings.update("mainBranch", undefined, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand("codeNotesMap.compareWithLastCommit");
      write("lines.cs", "a\nb\nc\nd\ne\nf\ng\nh\n");
      git("add", "lines.cs");
      git("commit", "-m", "lines", "--", "lines.cs");
      write("lines.cs", "a\nB1\nB2\nc\nd\ng\nh\ni \u00e9\n");
      await status();
      await waitFor(function listed() { return changes.find("lines.cs"); });
      await changes.refresh();
      await open("lines.cs");
    });

    it("shows the changed lines of a file", async function () {
      assert.strictEqual(changes.getTreeItem(changes.find("lines.cs")).collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
      assert.deepStrictEqual(await blocks("lines.cs"), ["[ ] Lines 2\u20133 | B1", "[ ] 2 removed at line 6 | e", "[ ] Line 8 | i \u00e9"]);
      const [, , last] = await changes.getChildren(changes.find("lines.cs"));
      await vscode.commands.executeCommand("codeNotesMap.goToChange", last);
      assert.strictEqual(vscode.window.activeTextEditor.selection.active.line, 7);
    });

    it("opens the lines of every file at once, and a refresh keeps the rows", async function () {
      const { Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
      const before = changes.getTreeItem(changes.find("lines.cs"));
      await vscode.commands.executeCommand("codeNotesMap.expandAllChanges");
      const opened = changes.getTreeItem(changes.find("lines.cs"));
      assert.strictEqual(before.collapsibleState, Collapsed);
      assert.strictEqual(opened.collapsibleState, Expanded);
      // VS Code opens rows it hasn't seen before, and keeps the ones it knows as they are.
      assert.notStrictEqual(opened.id, before.id);

      write("later.cs", "x\n");
      await status();
      await waitFor(function listed() { return changes.find("later.cs"); });
      assert.strictEqual(changes.getTreeItem(changes.find("lines.cs")).id, opened.id);
      assert.strictEqual(changes.getTreeItem(changes.find("later.cs")).collapsibleState, Collapsed);

      const [line] = await changes.getChildren(changes.find("lines.cs"));
      assert.strictEqual(changes.getParent(line), changes.find("lines.cs"));
      assert.strictEqual(changes.getParent(changes.find("lines.cs")), undefined);
      await vscode.commands.executeCommand("codeNotesMap.showChangesAsFolders");
      assert.strictEqual(changes.getParent(changes.find("renamed.cs")).name, "src");
      await vscode.commands.executeCommand("codeNotesMap.showChangesAsList");

      await vscode.commands.executeCommand("codeNotesMap.collapseAllChanges");
      assert.strictEqual(changes.getTreeItem(changes.find("lines.cs")).collapsibleState, Collapsed);
      fs.rmSync(path.join(root, "later.cs"));
      await status();
      await waitFor(function gone() { return !changes.find("later.cs"); });
    });

    it("reviews a block, a line, and the rest", async function () {
      const [, removed] = await changes.getChildren(changes.find("lines.cs"));
      await changes.setReviewed([removed], true);
      assert.strictEqual(describeRow(changes.find("lines.cs")), "[ ] lines.cs | 1 of 3 \u00B7 Changed");
      await mark("markLinesReviewed", 1);
      assert.deepStrictEqual(await blocks("lines.cs"), ["[ ] Lines 2\u20133 | 1 of 2 lines \u00B7 B1", "[x] 2 removed at line 6 | e", "[ ] Line 8 | i \u00e9"]);
      assert.deepStrictEqual(await changes.reviewedLinesIn(editor.document), [1]);
      changes.showOnlyUnreviewed(true);
      assert.strictEqual((await blocks("lines.cs")).length, 2);
      changes.showOnlyUnreviewed(false);
      await mark("markLinesReviewed", 0, 7);
      assert.strictEqual(describeRow(changes.find("lines.cs")), "[x] lines.cs | Changed");
      await mark("markLinesNotReviewed", 7);
      assert.strictEqual(describeRow(changes.find("lines.cs")), "[ ] lines.cs | 2 of 3 \u00B7 Changed");
      await mark("markLinesReviewed", 7);
    });

    it("opens the diff at a section", async function () {
      const [, , last] = await changes.getChildren(changes.find("lines.cs"));
      await vscode.commands.executeCommand("codeNotesMap.openDiff", last);
      await waitFor(function opened() { return diffTab()?.input instanceof vscode.TabInputTextDiff && vscode.window.activeTextEditor?.selection.active.line === 7; });
      assert.match(diffTab().label, /^lines\.cs/);
    });

    it("reviews removed lines in the old side of a diff", async function () {
      await vscode.commands.executeCommand("codeNotesMap.openDiff", changes.find("lines.cs"));
      await waitFor(function opened() { return diffTab()?.label.startsWith("lines.cs"); });
      const document = await vscode.workspace.openTextDocument(diffTab().input.original);
      assert.deepStrictEqual(await changes.reviewedLinesIn(document), [1, 4, 5]);
      const old = vscode.window.visibleTextEditors.find(function isOld(item) { return item.document === document; });
      old.selection = new vscode.Selection(4, 0, 4, 1);
      await changes.reviewSelection(old, false);
      assert.deepStrictEqual(await changes.reviewedLinesIn(document), [1, 5]);
      assert.strictEqual(changes.find("lines.cs").reviewed, false);
      await changes.reviewSelection(old, true);
      assert.strictEqual(changes.find("lines.cs").reviewed, true);
    });

    it("unmarks only the lines that change again", async function () {
      write("lines.cs", "new\na\nB1\nB2\nc\nd\ng\nh\nI\n");
      await status();
      await changes.refresh();
      assert.deepStrictEqual(await blocks("lines.cs"), ["[ ] Line 1 | new", "[x] Lines 3\u20134 | B1", "[x] 2 removed at line 7 | e", "[ ] Line 9 | I"]);
      assert.strictEqual(describeRow(changes.find("lines.cs")), "[ ] lines.cs | 2 of 4 \u00B7 Changed");
    });

    it("keeps the marks of a file reviewed by an earlier version", async function () {
      await changes.setReviewed([changes.find("lines.cs")], true);
      const saved = changes.reviews.of(changes.rows[0].repository.rootUri).reviewed["lines.cs"];
      assert.ok(saved.marks);
      delete saved.marks;
      await changes.refresh();
      assert.strictEqual(changes.find("lines.cs").reviewed, true);
      write("lines.cs", "new\na\nB1\nB2\nc\nd\ng\nh\nJ\n");
      await status();
      await changes.refresh();
      assert.strictEqual(describeRow(changes.find("lines.cs")), "[ ] lines.cs | 3 of 4 \u00B7 Changed");
    });

    it("reviews files without lines as a whole", async function () {
      fs.writeFileSync(path.join(root, "image.bin"), Buffer.from([1, 0, 2]));
      await status();
      await waitFor(function listed() { return changes.find("image.bin"); });
      assert.deepStrictEqual(await blocks("image.bin"), []);
      await changes.setReviewed([changes.find("image.bin")], true);
      assert.strictEqual(changes.find("image.bin").reviewed, true);
      fs.writeFileSync(path.join(root, "image.bin"), Buffer.from([1, 0, 3]));
      await changes.refresh();
      assert.strictEqual(changes.find("image.bin").reviewed, false);
    });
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
