const assert = require("node:assert");
const fs = require("node:fs");
const vscode = require("vscode");

const LINES = [
  "<Theme>",
  "  <Property name=\"Width\" />",
  "  <Property name=\"Height\" />",
  "  <Property name=\"Border\" />",
  "</Theme>",
  ""
];

let api;
let file;
let editor;
let provider;

async function waitFor(check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out. Colored: " + colored() + ", note: " + JSON.stringify(note()));
}

// The tests run without the XML extension.
function provideDocumentSymbols(document) {
  const found = [];
  for (const match of document.getText().matchAll(/<Property[^>]*>/g)) {
    const range = new vscode.Range(document.positionAt(match.index), document.positionAt(match.index + match[0].length));
    found.push(new vscode.DocumentSymbol("Property", "", vscode.SymbolKind.Field, range, range));
  }
  return found;
}

function write(lines) {
  fs.writeFileSync(file.fsPath, lines.join("\n"));
}

async function open() {
  editor = await vscode.window.showTextDocument(file, { preview: false });
  await waitFor(function listed() { return api.map.getChildren().length > 0; });
}

/** The text of the row with a color. */
function colored() {
  const row = api.map.getChildren().find(function hasColor(node) { return api.marks.memberColor(editor.document, node); });
  return row && api.map.getTreeItem(row).description;
}

function note() {
  const placed = api.notes.placed().find(function isHere(item) { return item.note.uri === file.toString(); });
  return placed && (placed.unattached ? "unattached" : editor.document.lineAt(placed.line).text.trim());
}

function isOn(name) {
  return function check() { return colored() === `name="${name}"` && note() === `<Property name="${name}" />`; };
}

function isNowhere() {
  return colored() === undefined && note() === "unattached";
}

// VS Code keeps a closed document for minutes, so act as if it had been dropped and opened again.
async function reopenWith(lines) {
  write(lines);
  await waitFor(function updated() { return editor.document.getText() === lines.join("\n"); });
  for (const part of [api.marks, api.notes]) {
    part.onDocumentClosed(editor.document);
    part.onEditorsChanged();
  }
  await api.map.refresh();
}

describe("colors and notes on members with the same name", function () {
  before(async function () {
    api = await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
    provider = vscode.languages.registerDocumentSymbolProvider("xml", { provideDocumentSymbols: provideDocumentSymbols });
    await vscode.commands.executeCommand("codeNotesMap.map.focus");
  });

  after(function () {
    provider.dispose();
  });

  beforeEach(async function () {
    file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, "repeats-" + Date.now() + ".xml");
    write(LINES);
    await open();
    editor.selection = new vscode.Selection(2, 4, 2, 4);
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "green");
    await vscode.commands.executeCommand("codeNotesMap.addNoteToMember");
    api.notes.setText(api.notes.placed().at(-1).note.id, "about the height");
    await waitFor(isOn("Height"));
  });

  afterEach(async function () {
    for (const placed of api.notes.placed()) {
      if (placed.note.uri === file.toString()) {
        void api.notes.remove(placed.note.id);
      }
    }
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    fs.rmSync(file.fsPath, { force: true });
  });

  it("do not pass to the next one when theirs is deleted, and come back with undo", async function () {
    await editor.edit(function remove(edit) { edit.delete(new vscode.Range(2, 0, 3, 0)); });
    await waitFor(isNowhere);
    // Writing a note moved the focus to the panel.
    await open();
    await vscode.commands.executeCommand("undo");
    await waitFor(isOn("Height"));
  });

  it("stay on the right one when the file changes while it is closed", async function () {
    await reopenWith(["<Theme>", "  <Property name=\"Left\" />", "  <Property name=\"Top\" />", ...LINES.slice(1)]);
    await waitFor(isOn("Height"));
    await reopenWith(["<Theme>", ...LINES.slice(2)]);
    await waitFor(isOn("Height"));
  });

  it("are not shown on another one when theirs is deleted while the file is closed", async function () {
    await reopenWith(LINES.filter(function keep(_, line) { return line !== 2; }));
    await waitFor(isNowhere);
    assert.ok(api.notes.placed().some(function isKept(item) { return item.note.text === "about the height"; }));
    await reopenWith(LINES);
    await waitFor(isOn("Height"));
  });

  it("carry over from an earlier version", async function () {
    const uri = file.toString();
    const saved = structuredClone(api.marks.store.read(file));
    delete saved.members[0].anchor;
    delete saved.members[0].repeats;
    await api.marks.store.write(file, saved);
    const mine = api.notes.notes.find(function isHere(item) { return item.uri === uri; });
    delete mine.anchor.uniqueBy;
    delete mine.memberRepeats;
    await reopenWith(LINES);
    await waitFor(isOn("Height"));
    await waitFor(function upgraded() { return api.marks.store.read(file).members[0].anchor?.uniqueBy === "line" && mine.anchor.uniqueBy === "line"; });
  });
});
