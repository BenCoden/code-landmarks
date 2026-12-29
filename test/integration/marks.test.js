const assert = require("node:assert");
const fs = require("node:fs");
const vscode = require("vscode");

const SOURCE = [
  "export class Cart {",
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
  assert.fail("Timed out. Marks: " + JSON.stringify(marks()));
}

function marks() {
  return api.marks.snapshot(editor.document);
}

function cursor(line, start, end) {
  editor.selection = new vscode.Selection(line, start, line, end ?? start);
}

function insert(line, text) {
  return editor.edit(function add(edit) { edit.insert(new vscode.Position(line, 0), text); });
}

async function open() {
  editor = await vscode.window.showTextDocument(file, { preview: false });
}

// VS Code keeps a closed document for minutes, so act as if it had been dropped and opened again.
function reopen() {
  api.marks.onDocumentClosed(editor.document);
  api.marks.onEditorsChanged();
}

function hasMember(text) {
  return function check() { return marks().members[0] === text; };
}

describe("colors and highlights", function () {
  before(async function () {
    api = await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
    // The first file waits for the TypeScript extension to start.
    await vscode.commands.executeCommand("codeNotesMap.map.focus");
    editor = await vscode.window.showTextDocument(vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, "orders.ts"));
    await waitFor(function started() { return api.map.find("submit"); });
  });

  beforeEach(async function () {
    file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, "temp-" + Date.now() + ".ts");
    fs.writeFileSync(file.fsPath, SOURCE);
    await open();
  });

  afterEach(async function () {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    fs.rmSync(file.fsPath, { force: true });
  });

  it("colors the member under the cursor and follows it through edits and a rename", async function () {
    cursor(6, 6);
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "green");
    await waitFor(hasMember("green clear"));
    await insert(1, "  first(): void {}\n");
    await editor.edit(function rename(edit) { edit.replace(new vscode.Range(6, 2, 6, 7), "empty"); });
    await waitFor(hasMember("green empty"));
  });

  it("colors a member from the map and shows it on the row", async function () {
    await vscode.commands.executeCommand("codeNotesMap.map.focus");
    await waitFor(function listed() { return api.map.find("add"); });
    await vscode.commands.executeCommand("codeNotesMap.colorMember", api.map.find("add"), "pink");
    const row = api.map.getTreeItem(api.map.find("add"));
    assert.strictEqual(row.iconPath.color.id, "codeNotesMap.pink");
    await vscode.commands.executeCommand("codeNotesMap.colorMember", api.map.find("add"), "none");
    assert.deepStrictEqual(marks().members, []);
    assert.notStrictEqual(api.map.getTreeItem(api.map.find("add")).iconPath.color.id, "codeNotesMap.pink");
  });

  it("highlights a selection, splits it, and removes it", async function () {
    cursor(2, 4, 25);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "yellow");
    assert.deepStrictEqual(marks().highlights, ["yellow this.items.push(item)"]);
    cursor(2, 9, 14);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "cyan");
    assert.deepStrictEqual(marks().highlights, ["yellow this.", "yellow .push(item)", "cyan items"]);
    cursor(2, 10);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "none");
    assert.deepStrictEqual(marks().highlights, ["yellow this.", "yellow .push(item)"]);
  });

  it("brings a highlight back after its code is deleted and the delete is undone", async function () {
    cursor(6, 4, 14);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "yellow");
    await editor.edit(function remove(edit) { edit.delete(new vscode.Range(5, 0, 8, 0)); });
    assert.deepStrictEqual(marks().highlights, ["yellow missing"]);
    await vscode.commands.executeCommand("undo");
    await waitFor(function back() { return marks().highlights[0] === "yellow this.items"; });
  });

  it("keeps both after the file is changed by another program and reopened", async function () {
    cursor(6, 4, 14);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "yellow");
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "purple");
    fs.writeFileSync(file.fsPath, "// one\n// two\n" + SOURCE);
    await waitFor(function updated() { return editor.document.lineAt(0).text === "// one"; });
    reopen();
    assert.deepStrictEqual(marks().highlights, ["yellow this.items"]);
    await waitFor(hasMember("purple clear"));
  });

  it("keeps both when the file is renamed", async function () {
    cursor(6, 4, 14);
    await vscode.commands.executeCommand("codeNotesMap.highlight", "yellow");
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "purple");
    const renamed = vscode.Uri.joinPath(file, "..", "temp-renamed.ts");
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(file, renamed, { overwrite: true });
    await vscode.workspace.applyEdit(edit);
    file = renamed;
    await open();
    await waitFor(hasMember("purple clear"));
    assert.deepStrictEqual(marks().highlights, ["yellow this.items"]);
  });
});
