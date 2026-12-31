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

  it("tells a screen reader the kind, line, and color of a row", async function () {
    const node = map.getChildren().find(function isService(n) { return n.symbol.name === "OrderService"; });
    const line = node.symbol.nameRange.start.line;
    const editor = await open("orders.ts");
    editor.selection = new vscode.Selection(line, 0, line, 0);
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "pink");
    const label = map.getTreeItem(node).accessibilityInformation.label;
    await vscode.commands.executeCommand("codeNotesMap.colorMemberAtCursor", "none");
    assert.strictEqual(label, `Class OrderService, line ${line + 1}, Pink`);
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

  it("shows the comments of a C# member when the mouse is on it, also unsaved ones", async function () {
    const provider = vscode.languages.registerDocumentSymbolProvider("csharp", {
      provideDocumentSymbols: function provide(document) {
        const start = document.positionAt(document.getText().indexOf("Total(Order"));
        const end = document.positionAt(document.getText().indexOf("rounds up"));
        return [new vscode.DocumentSymbol("Total", "", vscode.SymbolKind.Method, new vscode.Range(start, end), new vscode.Range(start, start.translate(0, 5)))];
      }
    });
    function tooltip() {
      const node = map.find("Total");
      const item = map.getTreeItem(node);
      assert.strictEqual(item.tooltip, undefined, "read later");
      return map.resolveTreeItem(item, node).tooltip;
    }
    const editor = await open("Comments.cs");
    await waitFor(function loaded() { return hasRow("Method Total"); });
    assert.match(tooltip().value, /^Method Total {2}\nLine 30\n\n---\n\nAdds the discount and the tax&#46;[^]*\*\*Returns\*\*: The total in cents[^]*\*\*Line 32\*\*: The discount comes first/);
    assert.ok(!tooltip().isTrusted && !tooltip().supportHtml);

    await editor.edit(function change(edit) { edit.insert(new vscode.Position(30, 0), "        // Just typed\n"); });
    assert.doesNotMatch(tooltip().value, /Adds the discount/, "lines are not known yet");
    await waitFor(function reloaded() { return /Just typed/.test(tooltip().value); });

    const settings = vscode.workspace.getConfiguration("codeNotesMap");
    await settings.update("showInlineComments", false, vscode.ConfigurationTarget.Global);
    assert.match(tooltip().value, /Adds the discount/);
    assert.doesNotMatch(tooltip().value, /Just typed/);
    await settings.update("showInlineComments", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.files.revert");
    provider.dispose();
  });

  it("shows XML attributes, updates them, and keeps the color of an element", async function () {
    const marks = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).marks;
    // The tests run without the XML extension. This finds the elements that start a line.
    const provider = vscode.languages.registerDocumentSymbolProvider("xml", {
      provideDocumentSymbols: function provide(document) {
        const found = [];
        for (const match of document.getText().matchAll(/(?<=^ *)<(\w+)[^>]*>/gm)) {
          const range = new vscode.Range(document.positionAt(match.index), document.positionAt(match.index + match[0].length));
          found.push(new vscode.DocumentSymbol(match[1], "", vscode.SymbolKind.Field, range, range));
        }
        return found;
      }
    });
    function row(name) {
      return map.getChildren().find(function matches(node) { return map.getTreeItem(node).description.includes(name); });
    }
    const editor = await open("theme.xml");
    await waitFor(function loaded() { return row("Height"); });
    assert.strictEqual(map.getTreeItem(row("Height")).description, "name=\"Height\" value=\"24\"");
    assert.ok(map.getTreeItem(row("BackColor")).description.startsWith("name=\"BackColor\" type="));
    assert.match(map.getTreeItem(row("BackColor")).tooltip, /\n\ntype="System.Drawing.Color"\nvalue='a "quoted" > b &amp; c'\nname="BackColor"$/);
    await marks.colorMember(editor.document, row("Height"), "green");
    const line = row("Height").symbol.range.start.line;
    await editor.edit(function change(edit) {
      edit.replace(editor.document.lineAt(line).range, "    <Property name=\"Height\" value=\"30\" />");
    });
    await waitFor(function updated() { return row("value=\"30\""); });
    assert.strictEqual(marks.memberColor(editor.document, row("Height")), "green");
    await editor.edit(function add(edit) { edit.insert(new vscode.Position(line - 1, 0), "    <Property name=\"Left\" />\n"); });
    await waitFor(function added() { return row("Left"); });
    assert.strictEqual(marks.memberColor(editor.document, row("Height")), "green");
    assert.strictEqual(marks.memberColor(editor.document, row("Width")), undefined);
    await marks.colorMember(editor.document, row("Height"), "none");
    await vscode.commands.executeCommand("workbench.action.files.revert");
    provider.dispose();
  });

  it("shows the elements of XML and their comments without another extension", async function () {
    function find(nodes, name) {
      for (const node of nodes) {
        const found = map.getTreeItem(node).description.includes(name) ? node : find(map.getChildren(node), name);
        if (found) {
          return found;
        }
      }
      return undefined;
    }
    const settings = vscode.workspace.getConfiguration("codeNotesMap");
    await open("Schema.xsd");
    await waitFor(function loaded() { return find(map.getChildren(), "name=\"Total\""); });
    const type = find(map.getChildren(), "name=\"Order\"");
    const total = find(map.getChildren(), "name=\"Total\"");
    assert.strictEqual(map.getTreeItem(type).description, "name=\"Order\" \u00B7 One order of a customer.");
    assert.ok(map.getTreeItem(total).description.endsWith(" \u00B7 The total with tax, in the currency of the order."));
    assert.match(map.getTreeItem(total).tooltip, /The total with tax, in the currency of the order\./);
    await settings.update("showCommentsOnRows", false, vscode.ConfigurationTarget.Global);
    assert.strictEqual(map.getTreeItem(type).description, "name=\"Order\"");
    assert.match(map.getTreeItem(type).tooltip, /One order of a customer\./);
    await settings.update("showCommentsOnRows", undefined, vscode.ConfigurationTarget.Global);
  });
});
