const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");

const LONG = "a file that is long enough\nto be recognized\nafter a rename\nand a change\n";

let parts;
let changes;
let reverter;
let repository;
let root;
let asked;
let buttons;
let told;
let answer;
let original;

function git(...args) {
  return cp.execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
}

function full(name) {
  return path.join(root, name);
}

function write(name, content) {
  fs.mkdirSync(path.dirname(full(name)), { recursive: true });
  fs.writeFileSync(full(name), content);
}

function read(name) {
  return fs.existsSync(full(name)) ? fs.readFileSync(full(name), "latin1") : undefined;
}

async function waitFor(check, what) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out: " + what + ". Changes: " + JSON.stringify(changes.snapshot()));
}

// Files outside the open folder aren't watched, so ask for the status after changing them.
async function refresh() {
  await repository.status();
  await changes.refresh(true);
}

async function rowOf(name) {
  await refresh();
  await waitFor(function listed() { return changes.find(name); }, name + " in the list");
  return changes.find(name);
}

async function blocksOf(name) {
  return changes.getChildren(await rowOf(name));
}

async function gone(name) {
  await refresh();
  await waitFor(function notListed() { return !changes.find(name); }, name + " not in the list");
}

async function open(name) {
  const editor = await vscode.window.showTextDocument(vscode.Uri.file(full(name)), { preview: false });
  await waitFor(function reloaded() { return editor.document.getText() === read(name); }, name + " in the editor");
  return editor;
}

async function type(editor, text) {
  assert.ok(await editor.edit(function insert(builder) { builder.insert(new vscode.Position(0, 0), text); }));
}

async function compareWith(name) {
  await vscode.commands.executeCommand("codeNotesMap.compareWith" + name);
}

describe("revert", function () {
  before(async function () {
    parts = await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
    ({ changes, reverter } = parts);
    original = { ask: reverter.ask, tell: reverter.tell, tellNotUndone: reverter.tellNotUndone };
    reverter.ask = async function ask(title, detail, button) {
      asked.push([title, detail].join("\n"));
      buttons.push(button);
      return typeof answer === "function" ? answer() : answer;
    };
    reverter.tell = async function tell(message, revert, failed) { told.push([message, ...failed].join("\n")); };
    reverter.tellNotUndone = async function tell(revert, failed) { told.push(["Not undone", ...failed].join("\n")); };
    const api = (await vscode.extensions.getExtension("vscode.git").activate()).getAPI(1);
    await compareWith("LastCommit");
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "revert-")));
    git("init", "-b", "main");
    git("config", "core.autocrlf", "false");
    write(".gitattributes", "*.crlf text eol=crlf\n");
    write("a.txt", "one\ntwo\nthree\nfour\nfive\n");
    write("open-end.txt", "one\ntwo\nlast");
    write("bom.txt", "\ufeffone\ntwo \u00e9\nthree\n");
    write("latin.txt", Buffer.from("one\ntwo \u00e9\nthree\n", "latin1"));
    write("win.crlf", "one\r\ntwo\r\nthree\r\n");
    write("mixed.txt", "one\r\ntwo\nthree\r\n");
    write("image.bin", Buffer.from([0, 1, 2, 255, 13, 10, 0]));
    write("src/old-name.txt", LONG);
    write("src/deleted.txt", "back\n");
    write("set/Order.cs", "class Order\n");
    write("set/Order.xsd", "<schema />\n");
    write("set/Order.xml", "<order />\n");
    git("add", ".");
    git("commit", "-m", "first");
    repository = await api.openRepository(vscode.Uri.file(root));
  });

  beforeEach(function () {
    asked = [];
    buttons = [];
    told = [];
    answer = true;
  });

  afterEach(async function () {
    await vscode.commands.executeCommand("workbench.action.files.revert");
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    git("reset", "-q", "--hard");
    git("clean", "-fdq");
    await refresh();
  });

  after(async function () {
    Object.assign(reverter, original);
    // The tests of the list start without a repository.
    await vscode.commands.executeCommand("git.close", vscode.Uri.file(root));
    await vscode.workspace.getConfiguration("codeNotesMap").update("compareWith", undefined, vscode.ConfigurationTarget.Global);
  });

  describe("a section", function () {
    it("goes back right away, and Ctrl+Z brings it back", async function () {
      const changed = "one\nTWO\nthree\nfour\nfive\nsix\n";
      write("a.txt", changed);
      const [first] = await blocksOf("a.txt");
      await reverter.revert(first);
      assert.deepStrictEqual([asked, told], [[], ["Reverted the change in a.txt."]]);
      assert.strictEqual(read("a.txt"), "one\ntwo\nthree\nfour\nfive\nsix\n");
      const { document } = vscode.window.activeTextEditor;
      await vscode.commands.executeCommand("undo");
      assert.strictEqual(document.getText(), changed);
      await document.save();
      await reverter.undoLast();
      assert.strictEqual(read("a.txt"), changed);
      assert.strictEqual(told.length, 1, "nothing is left to undo");
    });

    it("can be undone from the message too", async function () {
      write("a.txt", "one\nfive\n");
      const [first] = await blocksOf("a.txt");
      await reverter.revert(first);
      assert.strictEqual(read("a.txt"), "one\ntwo\nthree\nfour\nfive\n");
      await reverter.undoLast();
      assert.strictEqual(read("a.txt"), "one\nfive\n");
    });

    it("keeps line endings, encoding, and a missing last line break", async function () {
      for (const [name, changed, expected] of [
        ["win.crlf", "one\r\nX\r\nY\r\nthree\r\n", "one\r\ntwo\r\nthree\r\n"],
        ["open-end.txt", "one\ntwo\nlast\nmore\n", "one\ntwo\nlast"],
        ["bom.txt", "\u00ef\u00bb\u00bfone\nthree\n", "\u00ef\u00bb\u00bfone\ntwo \u00c3\u00a9\nthree\n"]
      ]) {
        write(name, Buffer.from(changed, "latin1"));
        for (const block of (await blocksOf(name)).reverse()) {
          await reverter.revert(block);
        }
        assert.strictEqual(read(name), expected, name);
      }
    });

    it("is refused when an editor would damage other parts of the file", async function () {
      for (const [name, changed] of [["latin.txt", "one\nX\ntwo \u00e9\nthree\n"], ["mixed.txt", "one\r\nX\nthree\r\n"], ["bom.txt", "ONE\ntwo\n"]]) {
        write(name, Buffer.from(changed, "latin1"));
        const [block] = await blocksOf(name);
        await reverter.revert(block);
        assert.strictEqual(read(name), changed, name);
      }
      assert.deepStrictEqual(told, []);
    });

    it("is refused when the file changed since the list was made", async function () {
      write("a.txt", "one\nTWO\nthree\nfour\nfive\n");
      const [block] = await blocksOf("a.txt");
      write("a.txt", "new\none\nTWO\nthree\nfour\nfive\n");
      await reverter.revert(block);
      assert.strictEqual(read("a.txt"), "new\none\nTWO\nthree\nfour\nfive\n");
      assert.deepStrictEqual(told, []);
      const [added] = await changes.getChildren(changes.find("a.txt"));
      assert.strictEqual(changes.getTreeItem(added).label, "Line 1", "the list is up to date");
    });

    it("is refused with unsaved edits", async function () {
      write("a.txt", "one\nTWO\nthree\nfour\nfive\n");
      const [block] = await blocksOf("a.txt");
      const editor = await open("a.txt");
      await type(editor, "typed ");
      await reverter.revert(block);
      assert.strictEqual(editor.document.getText(), "typed one\nTWO\nthree\nfour\nfive\n");
      assert.deepStrictEqual(told, []);
    });

    it("asks first for more than one", async function () {
      write("a.txt", "ONE\ntwo\nTHREE\nfour\n");
      const blocks = await blocksOf("a.txt");
      answer = false;
      await reverter.revert(blocks[0], [blocks[0], blocks[2]]);
      assert.strictEqual(read("a.txt"), "ONE\ntwo\nTHREE\nfour\n");
      answer = true;
      await reverter.revert(blocks[0], [blocks[0], blocks[2]]);
      assert.strictEqual(read("a.txt"), "one\ntwo\nTHREE\nfour\nfive\n");
      assert.match(asked[1], /^Revert 2 changes to the last commit\?/);
    });

    it("leaves notes and marks on the other lines", async function () {
      write("a.txt", "zero\none\ntwo\nthree\nfour\nFIVE\n");
      const editor = await open("a.txt");
      const note = parts.notes.addToLine(editor.document, 3);
      parts.notes.setText(note.id, "about two");
      const [first] = await blocksOf("a.txt");
      await reverter.revert(first);
      const found = parts.notes.written().find(function isIt(item) { return item.id === note.id; });
      parts.notes.setText(note.id, "");
      parts.notes.removeIfEmpty(note.id);
      assert.strictEqual(found.anchor.range.start.line, 2);
    });
  });

  describe("files", function () {
    it("ask first, and nothing happens on Cancel", async function () {
      answer = false;
      write("a.txt", "x\n");
      await reverter.revert(await rowOf("a.txt"));
      assert.strictEqual(read("a.txt"), "x\n");
      assert.strictEqual(asked[0], "Revert a.txt to the last commit?\na.txt: changes taken back\n\nYou can undo this afterwards.");
    });

    it("go back byte for byte, and undo brings the same bytes back", async function () {
      for (const [name, changed] of [
        ["a.txt", "x"], ["open-end.txt", "one\n"], ["bom.txt", "no mark\n"], ["latin.txt", "\u00fc\n"],
        ["win.crlf", "one\n"], ["mixed.txt", "one\n"], ["image.bin", "\u0000\u0007\r\n"]
      ]) {
        const before = read(name);
        write(name, Buffer.from(changed, "latin1"));
        await reverter.revert(await rowOf(name));
        assert.strictEqual(read(name), before, name);
        await gone(name);
        await reverter.undoLast();
        assert.strictEqual(read(name), changed, name);
      }
    });

    it("come back after they were deleted", async function () {
      fs.rmSync(full("src/deleted.txt"));
      await reverter.revert(await rowOf("deleted.txt"));
      assert.strictEqual(read("src/deleted.txt"), "back\n");
      assert.match(asked[0], /^Recreate deleted\.txt from the last commit\?/);
      assert.deepStrictEqual([buttons, told], [["Recreate"], ["Recreated deleted.txt from the last commit."]]);
      await reverter.undoLast();
      assert.strictEqual(read("src/deleted.txt"), undefined);
    });

    it("move to the recycle bin when they are new", async function () {
      write("new.txt", "new\n");
      git("add", "new.txt");
      await reverter.revert(await rowOf("new.txt"));
      assert.match(asked[0], /^Remove new\.txt\?\nnew\.txt: new, moves to the (recycle bin|trash)/);
      assert.strictEqual(read("new.txt"), undefined, told.join());
      assert.deepStrictEqual([buttons, told], [["Remove"], ["Removed new.txt."]]);
      assert.strictEqual(git("status", "--porcelain"), "");
      await reverter.undoLast();
      assert.strictEqual(read("new.txt"), "new\n");
      assert.strictEqual(git("status", "--porcelain"), "A  new.txt\n");
    });

    it("get their old name and content back, and colors and notes follow", async function () {
      git("mv", "src/old-name.txt", "src/new-name.txt");
      write("src/new-name.txt", LONG + "more\n");
      const row = await rowOf("new-name.txt");
      await parts.fileColors.set([row.uri], "green");
      await reverter.revert(row);
      assert.strictEqual(read("src/old-name.txt"), LONG);
      assert.strictEqual(read("src/new-name.txt"), undefined);
      assert.strictEqual(git("status", "--porcelain"), "");
      const old = vscode.Uri.file(full("src/old-name.txt"));
      assert.ok(parts.fileColors.provideFileDecoration(old), "the color moved");
      await reverter.undoLast();
      assert.strictEqual(read("src/new-name.txt"), LONG + "more\n");
      assert.strictEqual(read("src/old-name.txt"), undefined);
      assert.strictEqual(git("status", "--porcelain"), "RM src/old-name.txt -> src/new-name.txt\n");
      assert.ok(parts.fileColors.provideFileDecoration(row.uri), "the color moved back");
      await parts.fileColors.set([row.uri], "none");
    });

    it("stay when their old name is taken", async function () {
      git("mv", "src/old-name.txt", "src/new-name.txt");
      const row = await rowOf("new-name.txt");
      write("src/old-name.txt", "someone else\n");
      await reverter.revert(row);
      assert.strictEqual(read("src/old-name.txt"), "someone else\n");
      assert.strictEqual(read("src/new-name.txt"), LONG);
    });

    it("take back staged changes, and undo stages them again", async function () {
      write("a.txt", "staged\n");
      git("add", "a.txt");
      write("a.txt", "staged\nand more\n");
      await reverter.revert(await rowOf("a.txt"));
      assert.match(asked[0], /Staged changes of 1 file/);
      assert.strictEqual(git("status", "--porcelain"), "");
      await reverter.undoLast();
      assert.strictEqual(git("status", "--porcelain"), "MM a.txt\n");
      assert.strictEqual(git("show", ":a.txt"), "staged\n");
    });

    it("say so when they have unsaved edits, and undo types them again", async function () {
      write("a.txt", "one\nsaved\n");
      const row = await rowOf("a.txt");
      const editor = await open("a.txt");
      await type(editor, "typed ");
      await reverter.revert(row);
      assert.match(asked[0], /Unsaved edits are taken back too:\na\.txt/);
      assert.strictEqual(read("a.txt"), "one\ntwo\nthree\nfour\nfive\n");
      assert.strictEqual(editor.document.isDirty, false);
      await reverter.undoLast();
      assert.strictEqual(read("a.txt"), "one\nsaved\n");
      assert.strictEqual(vscode.window.activeTextEditor.document.getText(), "typed one\nsaved\n");
      assert.strictEqual(vscode.window.activeTextEditor.document.isDirty, true);
    });

    it("stay when they change while the question is open", async function () {
      write("a.txt", "x\n");
      const row = await rowOf("a.txt");
      answer = function change() {
        write("a.txt", "y\n");
        return true;
      };
      await reverter.revert(row);
      assert.strictEqual(read("a.txt"), "y\n");
      assert.deepStrictEqual(told, []);
    });

    it("stay on undo when they changed after the revert", async function () {
      write("a.txt", "x\n");
      write("new.txt", "new\n");
      await rowOf("new.txt");
      const rows = [changes.find("a.txt"), changes.find("new.txt")];
      await reverter.revert(rows[0], rows);
      write("a.txt", "later work\n");
      await reverter.undoLast();
      assert.strictEqual(read("a.txt"), "later work\n");
      assert.strictEqual(read("new.txt"), "new\n");
      assert.deepStrictEqual(told.slice(1), ["Not undone\na.txt: it changed after the revert"]);
      write("a.txt", "one\ntwo\nthree\nfour\nfive\n");
      await reverter.undoLast();
      assert.strictEqual(read("a.txt"), "x\n", "the backup is still there");
    });

    it("stay when they have a conflict", async function () {
      git("checkout", "-q", "-b", "other");
      write("a.txt", "other\n");
      git("commit", "-qam", "other");
      git("checkout", "-q", "main");
      write("a.txt", "main\n");
      git("commit", "-qam", "main");
      assert.throws(function merge() { git("merge", "other"); });
      const before = read("a.txt");
      await reverter.revert(await rowOf("a.txt"));
      assert.strictEqual(read("a.txt"), before);
      assert.deepStrictEqual([asked, told], [[], []]);
      git("merge", "--abort");
      git("reset", "-q", "--hard", "HEAD~1");
      git("branch", "-D", "other");
    });

    it("go back as a group, without the hidden ones", async function () {
      for (const name of ["Order.cs", "Order.xsd", "Order.xml"]) {
        write("set/" + name, "changed\n");
      }
      await changes.hide(await rowOf("Order.xml"));
      const group = changes.getChildren().find(function isIt(row) { return row.name === "Order"; })
        ?? changes.getChildren().flatMap(changes.getChildren.bind(changes)).find(function isIt(row) { return row.name === "Order"; });
      await reverter.revert(group);
      await changes.unhideAll();
      assert.match(asked[0], /^Revert 2 files to the last commit\?[^]*1 file hidden from this list stays as it is/);
      assert.deepStrictEqual([read("set/Order.cs"), read("set/Order.xsd"), read("set/Order.xml")], ["class Order\n", "<schema />\n", "changed\n"]);
      assert.deepStrictEqual(told, ["Reverted 2 files to the last commit."]);
    });

    it("keep the permission to run", async function () {
      if (process.platform === "win32") {
        this.skip();
      }
      fs.chmodSync(full("a.txt"), 0o755);
      await reverter.revert(await rowOf("a.txt"));
      assert.strictEqual(fs.statSync(full("a.txt")).mode & 0o111, 0);
      await reverter.undoLast();
      assert.strictEqual(fs.statSync(full("a.txt")).mode & 0o111, 0o111);
    });
  });

  describe("to the main branch", function () {
    before(async function () {
      git("checkout", "-q", "-b", "feature");
      write("a.txt", "from the branch\n");
      fs.rmSync(full("src/deleted.txt"));
      write("added.txt", "added on the branch\n");
      git("add", "-A");
      git("commit", "-qm", "branch");
      await compareWith("MainBranch");
      await refresh();
      await waitFor(function compared() { return changes.find("added.txt")?.file.kind === "New"; }, "the branch");
    });

    after(async function () {
      await compareWith("LastCommit");
    });

    it("names the branch, and leaves commits and staged changes alone", async function () {
      write("a.txt", "staged\n");
      git("add", "a.txt");
      const head = git("rev-parse", "HEAD");
      await reverter.revert(await rowOf("a.txt"));
      assert.match(asked[0], /^Revert a\.txt to main\?\nThat is the version from where this branch started/);
      assert.strictEqual(read("a.txt"), "one\ntwo\nthree\nfour\nfive\n");
      assert.strictEqual(git("show", ":a.txt"), "staged\n");
      assert.strictEqual(git("rev-parse", "HEAD"), head);
      await gone("a.txt");
    });

    it("takes a file that was deleted on the branch out of the list", async function () {
      await reverter.revert(await rowOf("deleted.txt"));
      assert.strictEqual(read("src/deleted.txt"), "back\n");
      await gone("deleted.txt");
      await reverter.undoLast();
      assert.strictEqual(git("status", "--porcelain"), "");
    });

    it("takes back a file that was added on the branch", async function () {
      await reverter.revert(await rowOf("added.txt"));
      assert.strictEqual(read("added.txt"), undefined);
      await gone("added.txt");
      await reverter.undoLast();
      assert.strictEqual(git("status", "--porcelain"), "");
    });
  });
});
