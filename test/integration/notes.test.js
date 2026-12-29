const assert = require("node:assert");
const fs = require("node:fs");
const vscode = require("vscode");

const SOURCE = [
  "export class Basket {",
  "  add(item: string): void {",
  "    this.items.push(item);",
  "  }",
  "",
  "  clear(): void {",
  "    this.items = [];",
  "  }",
  "",
  "  items: string[] = [];",
  "}",
  ""
].join("\n");

let api;
let file;
let editor;

async function waitFor(check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out. Notes: " + JSON.stringify(api.notesView.snapshot()));
}

function here() {
  return api.notesView.snapshot().here;
}

function shows(...expected) {
  return function check() { return JSON.stringify(here()) === JSON.stringify(expected); };
}

function moveTo(line) {
  editor.selection = new vscode.Selection(line, 4, line, 4);
}

function run(command, ...args) {
  return vscode.commands.executeCommand("codeNotesMap." + command, ...args);
}

async function add(command, text) {
  const before = new Set(api.notes.placed().map(idOf));
  await run(command);
  const added = api.notes.placed().map(idOf).filter(function isNew(id) { return !before.has(id); });
  assert.strictEqual(added.length, 1);
  api.notes.setText(added[0], text);
  return added[0];
}

function idOf(placed) {
  return placed.note.id;
}

function edit(change) {
  return editor.edit(change);
}

async function open() {
  editor = await vscode.window.showTextDocument(file, { preview: false });
}

// VS Code keeps a closed document for minutes, so act as if it had been dropped and opened again.
function reopen() {
  api.notes.onDocumentClosed(editor.document);
  api.notes.onEditorsChanged();
}

describe("sticky notes", function () {
  before(async function () {
    api = await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
    await run("map.focus");
  });

  beforeEach(async function () {
    file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, "temp-" + Date.now() + ".ts");
    fs.writeFileSync(file.fsPath, SOURCE);
    await open();
    await waitFor(function listed() { return api.map.find("clear"); });
  });

  afterEach(async function () {
    for (const id of api.notes.placed().map(idOf)) {
      api.notes.setText(id, "");
      await api.notes.remove(id);
    }
    await vscode.window.showTextDocument(editor.document);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    fs.rmSync(file.fsPath, { force: true });
  });

  it("shows notes for the cursor first, then the file and the project", async function () {
    moveTo(6);
    await add("addNoteToProject", "p");
    await add("addNoteToFile", "f");
    await add("addNoteToMember", "m");
    await add("addNoteToLine", "l");
    const name = file.path.split("/").pop();
    await waitFor(shows("clear | m", "Line 7 | l", `File: ${name} | f`, "Project | p"));
    moveTo(2);
    await waitFor(shows(`File: ${name} | f`, "Project | p", "More in this file | clear | m", "More in this file | Line 7 | l"));
    assert.match(api.map.getTreeItem(api.map.find("clear")).tooltip, /m\n\nl$/);
    assert.strictEqual(api.map.getTreeItem(api.map.find("add")).resourceUri, undefined);
  });

  it("follows edits and a rename", async function () {
    moveTo(6);
    await add("addNoteToMember", "m");
    await add("addNoteToLine", "l");
    await edit(function change(builder) {
      builder.insert(new vscode.Position(0, 0), "// first\n");
      builder.replace(new vscode.Range(5, 2, 5, 7), "empty");
      builder.insert(new vscode.Position(6, 4), "  ");
    });
    moveTo(7);
    await waitFor(shows("empty | m", "Line 8 | l"));
  });

  it("keeps a note whose code is deleted, and attaches it again", async function () {
    moveTo(6);
    await add("addNoteToMember", "m");
    const line = await add("addNoteToLine", "l");
    await waitFor(shows("clear | m", "Line 7 | l"));
    await edit(function remove(builder) { builder.delete(new vscode.Range(5, 0, 8, 0)); });
    await waitFor(shows("Unattached | clear | m", "Unattached | Line 7 | l"));
    moveTo(2);
    await api.notes.attach(line, editor);
    await waitFor(shows("Line 3 | l", "Unattached | clear | m"));
    await vscode.window.showTextDocument(editor.document);
    await vscode.commands.executeCommand("undo");
    moveTo(6);
    await waitFor(shows("clear | m", "More in this file | Line 3 | l"));
  });

  it("finds notes again after another program changes the file", async function () {
    moveTo(6);
    await add("addNoteToMember", "m");
    await add("addNoteToLine", "l");
    fs.writeFileSync(file.fsPath, "// one\n// two\n" + SOURCE.replace("Basket", "Cart"));
    await waitFor(function updated() { return editor.document.lineAt(0).text === "// one"; });
    reopen();
    moveTo(8);
    await waitFor(shows("clear | m", "Line 9 | l"));
  });

  it("saves text but not empty notes, and goes to a note", async function () {
    moveTo(6);
    const id = await add("addNoteToMember", "m");
    await run("addNoteToFile");
    assert.deepStrictEqual(api.notes.store.read().map(function text(note) { return note.text; }), ["m"]);
    await run("addNoteToProject");
    assert.strictEqual(api.notes.placed().length, 2);
    moveTo(0);
    await api.notes.goTo(id);
    assert.strictEqual(editor.selection.active.line, 5);
  });

  it("follows a renamed file", async function () {
    moveTo(6);
    await add("addNoteToMember", "m");
    const renamed = vscode.Uri.joinPath(file, "..", "temp-renamed-note.ts");
    const change = new vscode.WorkspaceEdit();
    change.renameFile(file, renamed, { overwrite: true });
    await vscode.workspace.applyEdit(change);
    file = renamed;
    await open();
    moveTo(6);
    await waitFor(shows("clear | m"));
  });
});
