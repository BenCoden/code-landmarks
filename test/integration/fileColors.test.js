const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

let colors;
let root;

function at(name) {
  return vscode.Uri.joinPath(root, name);
}

function color(...args) {
  return vscode.commands.executeCommand("codeNotesMap.colorFile", ...args);
}

/** The color VS Code gets for a file or folder. */
function shown(name) {
  return colors.provideFileDecoration(at(name))?.color.id;
}

async function waitFor(check) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out. " + JSON.stringify(colors.readAll()));
}

describe("file colors", function () {
  before(async function () {
    colors = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).fileColors;
    root = vscode.workspace.workspaceFolders[0].uri;
    fs.mkdirSync(path.join(root.fsPath, "colored/inner"), { recursive: true });
    fs.writeFileSync(path.join(root.fsPath, "colored/inner/a.txt"), "a");
    fs.writeFileSync(path.join(root.fsPath, "colored/b.txt"), "b");
  });

  after(async function () {
    await colors.writeAll({});
    for (const name of ["colored", "moved"]) {
      // On Windows, VS Code's file watcher can still hold the renamed folder for a moment.
      fs.rmSync(path.join(root.fsPath, name), { recursive: true, force: true, maxRetries: 20 });
    }
  });

  it("colors every selected row, and a folder without what is in it", async function () {
    await color(at("colored"), [at("colored"), at("colored/b.txt")], "green");
    assert.deepStrictEqual([shown("colored"), shown("colored/b.txt"), shown("colored/inner"), shown("colored/inner/a.txt")],
      ["codeNotesMap.green", "codeNotesMap.green", undefined, undefined]);
  });

  it("colors only the row under the mouse when it isn't selected", async function () {
    await color(at("colored/inner/a.txt"), [at("colored")], "pink");
    assert.deepStrictEqual([shown("colored/inner/a.txt"), shown("colored")], ["codeNotesMap.pink", "codeNotesMap.green"]);
  });

  it("takes files and folders from Changes, but not changed lines", async function () {
    await color({ file: {}, uri: at("colored/b.txt") }, undefined, "cyan");
    await color({ name: "inner", path: at("colored/inner").path, folders: [], files: [] }, undefined, "purple");
    await color({ block: {} }, undefined, "purple");
    assert.deepStrictEqual([shown("colored/b.txt"), shown("colored/inner")], ["codeNotesMap.cyan", "codeNotesMap.purple"]);
  });

  it("follows a renamed folder and everything in it", async function () {
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(at("colored"), at("moved"));
    assert.ok(await vscode.workspace.applyEdit(edit));
    await waitFor(function moved() { return shown("moved") === "codeNotesMap.green"; });
    assert.deepStrictEqual([shown("moved/inner"), shown("moved/inner/a.txt"), shown("colored"), shown("colored/b.txt")],
      ["codeNotesMap.purple", "codeNotesMap.pink", undefined, undefined]);
  });

  it("removes a color", async function () {
    await color(at("moved"), undefined, "none");
    assert.strictEqual(shown("moved"), undefined);
    assert.strictEqual(shown("moved/inner"), "codeNotesMap.purple");
  });
});
