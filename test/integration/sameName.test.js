const assert = require("node:assert");
const path = require("node:path");
const vscode = require("vscode");
const fs = vscode.workspace.fs;

const FOLDER = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, "same-name-" + Date.now());
let map;

async function waitFor(check, message) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail(`Timed out: ${message}. Found: ${JSON.stringify(shown())}`);
}

function uri(name) {
  return vscode.Uri.joinPath(FOLDER, name);
}

async function write(name) {
  await fs.writeFile(uri(name), Buffer.from("export class Order { }\n"));
}

async function open(name) {
  await vscode.window.showTextDocument(uri(name), { preview: false });
}

function group() {
  return map.getChildren().find(function isGroup(row) { return row.files; });
}

/** The names of the files in the group, or nothing without a group. */
function shown() {
  const row = group();
  return row && map.getChildren(row).map(function nameOf(file) { return path.basename(file.path); }).join(" ");
}

async function shows(names) {
  await waitFor(function matches() { return shown() === names; }, `Expected ${names}`);
}

describe("files with the same name", function () {
  before(async function () {
    map = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).map;
    for (const name of ["Order.ts", "Order.xsd", "Order.Designer.cs", "OrderLine.ts", "Alone.ts", "other/Order.xml"]) {
      await write(name);
    }
    await vscode.commands.executeCommand("codeNotesMap.map.focus");
  });

  after(async function () {
    map.setFilter("");
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await fs.delete(FOLDER, { recursive: true });
  });

  it("are the first row of the map, above the members", async function () {
    await open("Order.ts");
    await shows("Order.Designer.cs Order.xsd");
    await waitFor(function hasMembers() { return map.find("Order"); }, "The members");
    assert.deepStrictEqual(map.getChildren(), [group(), map.find("Order")]);
    const item = map.getTreeItem(group());
    assert.deepStrictEqual([item.label, item.description], ["Same Name", "2 files"]);
    assert.strictEqual(map.getParent(map.getChildren(group())[0]), group());
  });

  it("open with a click, and then list the file you came from", async function () {
    await open("Order.ts");
    await shows("Order.Designer.cs Order.xsd");
    const { command } = map.getTreeItem(map.getChildren(group())[1]);
    await vscode.commands.executeCommand(command.command, ...command.arguments);
    await shows("Order.Designer.cs Order.ts");
    assert.strictEqual(vscode.window.activeTextEditor.document.uri.toString(), uri("Order.xsd").toString());
  });

  it("add nothing to a file without matches", async function () {
    await open("Alone.ts");
    await waitFor(function hasMembers() { return map.find("Order"); }, "The members");
    assert.deepStrictEqual(map.getChildren(), [map.find("Order")]);
  });

  it("follow files that are added, renamed, and deleted", async function () {
    await open("Alone.ts");
    await shows(undefined);
    await write("Alone.json");
    await shows("Alone.json");
    await fs.rename(uri("Alone.json"), uri("Alone.xml"));
    await shows("Alone.xml");
    await fs.delete(uri("Alone.xml"));
    await shows(undefined);
  });

  it("are left out while the map is filtered", async function () {
    await open("Order.ts");
    await shows("Order.Designer.cs Order.xsd");
    map.setFilter("Ord");
    assert.strictEqual(shown(), undefined);
    map.setFilter("");
    assert.strictEqual(shown(), "Order.Designer.cs Order.xsd");
  });

  it("add nothing to a file that isn't saved yet", async function () {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: "a" }));
    await shows(undefined);
  });
});
