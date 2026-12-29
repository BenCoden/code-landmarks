const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

let api;
let root;
let target;
let document;
const original = {};
const shown = [];

function run(command, ...args) {
  return vscode.commands.executeCommand("codeNotesMap." + command, ...args);
}

async function waitFor(check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out. " + JSON.stringify([state(), shown]));
}

function state() {
  const notes = api.notes.written().map(function text(note) { return note.text; }).sort();
  const files = Object.entries(api.fileColors.readAll()).map(function describe([uri, color]) { return color + " " + path.basename(uri); });
  return { notes: notes, ...api.marks.snapshot(document), files: files };
}

/** Answers the dialogs, which can't be used in a test. */
function answer(choice) {
  function choose(...args) { shown.push(args[0]); return Promise.resolve(choice); }
  vscode.window.showWarningMessage = choose;
}

describe("export and import", function () {
  before(async function () {
    api = await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
    root = vscode.workspace.workspaceFolders[0].uri;
    target = vscode.Uri.joinPath(root, "export.json");
    for (const name of ["showSaveDialog", "showOpenDialog", "showWarningMessage", "showInformationMessage", "showErrorMessage"]) {
      original[name] = vscode.window[name];
    }
    vscode.window.showSaveDialog = function save() { return Promise.resolve(target); };
    vscode.window.showOpenDialog = function open() { return Promise.resolve([target]); };
    vscode.window.showInformationMessage = vscode.window.showErrorMessage = function show(message) { shown.push(message); return Promise.resolve(undefined); };
    api.notes.replaceAll([]);
    await api.marks.store.writeAll({});
    const editor = await vscode.window.showTextDocument(vscode.Uri.joinPath(root, "orders.ts"), { preview: false });
    document = editor.document;
    api.marks.reload();
    await run("map.focus");
    await waitFor(function listed() { return api.map.find("submit"); });
    editor.selection = new vscode.Selection(4, 4, 4, 9);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "yellow");
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "green");
    await run("addNoteToMember");
    api.notes.setText(api.notes.placed().at(-1).note.id, "about the total");
    await run("addNoteToProject");
    api.notes.setText(api.notes.placed().at(-1).note.id, "about the project");
    await run("colorFile", document.uri, undefined, "green");
  });

  after(async function () {
    Object.assign(vscode.window, original);
    fs.rmSync(target.fsPath, { force: true });
    api.notes.replaceAll([]);
    await api.marks.store.writeAll({});
    await api.fileColors.writeAll({});
    api.marks.reload();
  });

  const EVERYTHING = { notes: ["about the project", "about the total"], members: ["green calculateTotal"], highlights: ["yellow const"], files: ["green orders.ts"] };

  it("restores everything from a file with relative paths", async function () {
    await waitFor(function ready() { return JSON.stringify(state()) === JSON.stringify(EVERYTHING); });
    await run("export");
    assert.strictEqual(shown.pop(), "Exported 5 items.");
    const text = fs.readFileSync(target.fsPath, "utf8");
    assert.ok(!text.includes(path.basename(root.fsPath)), "no path of this machine");
    api.notes.replaceAll([]);
    await api.marks.store.writeAll({});
    api.marks.reload();
    await api.fileColors.writeAll({});
    assert.deepStrictEqual(state(), { notes: [], members: [], highlights: [], files: [] });
    await run("import");
    assert.strictEqual(shown.pop(), "Added 5 items.");
    await waitFor(function back() { return JSON.stringify(state()) === JSON.stringify(EVERYTHING); });
    assert.ok(api.notes.placed().every(function isPlaced(item) { return !item.unattached; }));
    await run("import");
    assert.match(shown.pop(), /already here/);
  });

  it("asks before replacing", async function () {
    const mine = api.notes.written().find(function isMember(note) { return note.place === "member"; });
    api.notes.setText(mine.id, "mine");
    answer(undefined);
    await run("import");
    assert.strictEqual(shown.pop(), "1 item here is different in the file.");
    answer("Keep Mine");
    await run("import");
    assert.deepStrictEqual(state().notes, ["about the project", "mine"]);
    answer("Replace");
    await run("import");
    assert.strictEqual(shown.pop(), "Replaced 1 item.");
    assert.deepStrictEqual(state().notes, ["about the project", "about the total"]);
  });

  it("asks before replacing the color of a file", async function () {
    await run("colorFile", document.uri, undefined, "pink");
    answer("Keep Mine");
    await run("import");
    assert.deepStrictEqual(state().files, ["pink orders.ts"]);
    answer("Replace");
    await run("import");
    assert.deepStrictEqual(state().files, ["green orders.ts"]);
  });

  it("changes nothing when the file is not an export", async function () {
    fs.writeFileSync(target.fsPath, "{}");
    await run("import");
    assert.match(shown.pop(), /^Nothing was imported\. This file is not an export/);
    assert.deepStrictEqual(state().notes, ["about the project", "about the total"]);
  });
});
