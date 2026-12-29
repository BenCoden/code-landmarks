const assert = require("node:assert");
const vscode = require("vscode");

let map;

async function waitFor(check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.fail("Timed out. Map: " + JSON.stringify(map.snapshot()));
}

async function open(name) {
  const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, name);
  return vscode.window.showTextDocument(uri, { preview: false });
}

function hasRow(row) {
  return map.snapshot().rows.some(function matches(r) { return r.trim() === row; });
}

function moveTo(editor, line) {
  editor.selection = new vscode.Selection(line, 4, line, 4);
}

describe("code map", function () {
  before(async function () {
    map = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).map;
    await vscode.commands.executeCommand("codeNotesMap.map.focus");
    await open("orders.ts");
    await waitFor(function loaded() { return hasRow("Class OrderService"); });
  });

  afterEach(async function () {
    map.setFilter("");
    await vscode.workspace.getConfiguration("codeNotesMap").update("sortBy", undefined, vscode.ConfigurationTarget.Global);
    await vscode.workspace.getConfiguration("codeNotesMap").update("followCursor", undefined, vscode.ConfigurationTarget.Global);
  });

  it("lists the members of the open file, nested like the code", function () {
    assert.deepStrictEqual(map.snapshot().rows, [
      "Class OrderService",
      "  Property saved",
      "  Method calculateTotal",
      "  Method submit",
      "Function createService"
    ]);
  });

  it("jumps to a member", async function () {
    await vscode.commands.executeCommand("codeNotesMap.goTo", map.find("submit"));
    assert.strictEqual(vscode.window.activeTextEditor.selection.active.line, 8);
  });

  it("selects the member under the cursor", async function () {
    const editor = await open("orders.ts");
    moveTo(editor, 4);
    await waitFor(function selected() { return map.snapshot().selected === "calculateTotal"; });
    moveTo(editor, 13);
    await waitFor(function selected() { return map.snapshot().selected === "createService"; });
  });

  it("selects the member when the cursor is in its indentation", async function () {
    const editor = await open("orders.ts");
    moveTo(editor, 13);
    await waitFor(function selected() { return map.snapshot().selected === "createService"; });
    editor.selection = new vscode.Selection(8, 0, 8, 0);
    await waitFor(function selected() { return map.snapshot().selected === "submit"; });
  });

  it("ends on the right member after quick moves", async function () {
    const editor = await open("orders.ts");
    for (const line of [13, 4, 9, 4, 13, 4, 9]) {
      moveTo(editor, line);
      await new Promise(function wait(resolve) { setTimeout(resolve, 5); });
    }
    await new Promise(function wait(resolve) { setTimeout(resolve, 500); });
    assert.strictEqual(map.snapshot().selected, "submit");
  });

  it("stops following the cursor when the setting is off", async function () {
    const editor = await open("orders.ts");
    moveTo(editor, 13);
    await waitFor(function selected() { return map.snapshot().selected === "createService"; });
    await vscode.workspace.getConfiguration("codeNotesMap").update("followCursor", false, vscode.ConfigurationTarget.Global);
    moveTo(editor, 4);
    await new Promise(function wait(resolve) { setTimeout(resolve, 500); });
    assert.notStrictEqual(map.snapshot().selected, "calculateTotal");
  });

  it("sorts and filters", async function () {
    await vscode.commands.executeCommand("codeNotesMap.sortByName");
    await waitFor(function sorted() { return map.snapshot().rows[0] === "Function createService"; });
    map.setFilter("sub");
    assert.deepStrictEqual(map.snapshot().rows, ["Class OrderService", "  Method submit"]);
  });

  it("updates while the file is edited", async function () {
    const editor = await open("orders.ts");
    await editor.edit(function add(edit) { edit.insert(new vscode.Position(11, 0), "\nfunction added() {}\n"); });
    await waitFor(function added() { return hasRow("Function added"); });
    await vscode.commands.executeCommand("workbench.action.files.revert");
    await waitFor(function removed() { return !hasRow("Function added"); });
  });

  it("explains why a file has no map, and recovers", async function () {
    await open("notes.txt");
    await waitFor(function explained() { return /language extension/.test(map.snapshot().message); });
    assert.deepStrictEqual(map.snapshot().rows, []);
    await open("orders.ts");
    await waitFor(function loaded() { return hasRow("Class OrderService"); });
  });

  describe("with regions", function () {
    let editor;
    let provider;
    let marks;

    // The tests run without the C# extension.
    function provideDocumentSymbols(document) {
      function symbol(name, kind, start, end) {
        const range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
        return new vscode.DocumentSymbol(name, "", kind, range, range);
      }
      const type = symbol("Orders", vscode.SymbolKind.Class, 0, 7);
      type.children = [symbol("Total", vscode.SymbolKind.Method, 3, 3), symbol("Submit", vscode.SymbolKind.Method, 6, 6)];
      return [type];
    }

    before(async function () {
      marks = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).marks;
      editor = await open("Regions.cs");
      await waitFor(function explained() { return /language extension/.test(map.snapshot().message); });
      assert.deepStrictEqual(map.snapshot().rows, [], "no regions before there are members");
      provider = vscode.languages.registerDocumentSymbolProvider("csharp", { provideDocumentSymbols: provideDocumentSymbols });
      await waitFor(function loaded() { return hasRow("Region Pricing"); });
    });

    after(async function () {
      provider.dispose();
      await vscode.workspace.getConfiguration("codeNotesMap").update("groupByRegion", undefined, vscode.ConfigurationTarget.Global);
    });

    it("selects the region on its line, and the member inside it", async function () {
      moveTo(editor, 2);
      await waitFor(function selected() { return map.snapshot().selected === "Pricing"; });
      moveTo(editor, 3);
      await waitFor(function selected() { return map.snapshot().selected === "Total"; });
      await vscode.commands.executeCommand("codeNotesMap.goTo", map.find("Pricing"));
      assert.strictEqual(vscode.window.activeTextEditor.selection.active.line, 2);
    });

    it("turns grouping off and on, and keeps the color of a member", async function () {
      await vscode.commands.executeCommand("codeNotesMap.ungroupRegions");
      await waitFor(function ungrouped() { return !hasRow("Region Pricing"); });
      assert.deepStrictEqual(map.snapshot().rows, ["Class Orders", "  Method Total", "  Method Submit"]);
      await marks.colorMember(editor.document, map.find("Total"), "green");
      await vscode.commands.executeCommand("codeNotesMap.groupByRegion");
      await waitFor(function grouped() { return hasRow("Region Pricing"); });
      assert.deepStrictEqual(map.snapshot().rows, ["Class Orders", "  Region Pricing", "    Method Total", "  Method Submit"]);
      assert.strictEqual(marks.memberColor(editor.document, map.find("Total")), "green");
      assert.strictEqual(map.getTreeItem(map.find("Pricing")).contextValue, "region");
      await marks.colorMember(editor.document, map.find("Total"), "none");
    });
  });
});
