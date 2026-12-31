const assert = require("node:assert");
const path = require("node:path");
const vscode = require("vscode");

const FOLDER = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, "links-" + Date.now());
const ORDER = `class LinkedOrder
{
    // # Pricing
    // [[Total]], [[#Pricing]], [[Missing]], [[LinkedTax.cs]], [[LinkedTax.cs#Rate]], [[Nothing.cs]], [[../links.cs]]
    int Total() { return 0; }
    // [[
}
`;
const TAX = "class LinkedTax\n{\n    int Rate() { return 7; }\n}\n";

let provider;

function uri(name) {
  return vscode.Uri.joinPath(FOLDER, name);
}

/** The tests run without the C# extension. This finds the classes and the methods in them. */
function provideDocumentSymbols(document) {
  const text = document.getText();
  function toSymbol(match, kind) {
    const start = document.positionAt(match.index + match[0].indexOf(match[1]));
    const range = new vscode.Range(start, document.lineAt(kind === vscode.SymbolKind.Class ? document.lineCount - 1 : start.line).range.end);
    return new vscode.DocumentSymbol(match[1], "", kind, range, new vscode.Range(start, start.translate(0, match[1].length)));
  }
  const type = toSymbol(/class (\w+)/.exec(text), vscode.SymbolKind.Class);
  type.children = [...text.matchAll(/int (\w+)\(/g)].map(function toMethod(match) { return toSymbol(match, vscode.SymbolKind.Method); });
  return [type];
}

async function open(name) {
  return vscode.window.showTextDocument(uri(name), { preview: false });
}

async function links(document) {
  const found = await vscode.commands.executeCommand("vscode.executeLinkProvider", document.uri);
  return found.filter(function isOurs(link) { return link.target?.scheme === "command"; });
}

async function follow(document, text) {
  const link = (await links(document)).find(function matches({ range }) { return document.getText(range) === `[[${text}]]`; });
  assert.ok(link, text);
  await vscode.commands.executeCommand(link.target.path, ...JSON.parse(link.target.query));
  const editor = vscode.window.activeTextEditor;
  return `${path.basename(editor.document.uri.path)} ${editor.selection.active.line}`;
}

describe("links in comments", function () {
  before(async function () {
    await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
    provider = vscode.languages.registerDocumentSymbolProvider({ language: "csharp", pattern: "**/links-*/*.cs" }, { provideDocumentSymbols: provideDocumentSymbols });
    await vscode.workspace.fs.writeFile(uri("LinkedOrder.cs"), Buffer.from(ORDER));
    await vscode.workspace.fs.writeFile(uri("LinkedTax.cs"), Buffer.from(TAX));
  });

  after(async function () {
    provider.dispose();
    await vscode.workspace.getConfiguration("codeNotesMap").update("commentLinks", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await vscode.workspace.fs.delete(FOLDER, { recursive: true });
  });

  it("are shown only when they go somewhere", async function () {
    const { document } = await open("LinkedOrder.cs");
    const found = await links(document);
    assert.deepStrictEqual(found.map(function textOf({ range }) { return document.getText(range); }), ["[[Total]]", "[[#Pricing]]", "[[LinkedTax.cs]]", "[[LinkedTax.cs#Rate]]"]);
  });

  it("go to a member, a heading, a file, and a member in a file", async function () {
    const { document } = await open("LinkedOrder.cs");
    assert.strictEqual(await follow(document, "Total"), "LinkedOrder.cs 4");
    assert.strictEqual(await follow(document, "#Pricing"), "LinkedOrder.cs 2");
    assert.strictEqual(await follow(document, "LinkedTax.cs"), "LinkedTax.cs 0");
    assert.strictEqual(await follow(document, "LinkedTax.cs#Rate"), "LinkedTax.cs 2");
  });

  it("don't open a file outside the workspace", async function () {
    const { document } = await open("LinkedOrder.cs");
    for (const target of ["../LinkedTax.cs", FOLDER.fsPath + "/LinkedTax.cs", uri("LinkedTax.cs").toString(), "https://example.com/a.cs"]) {
      await vscode.commands.executeCommand("codeNotesMap.openLink", document.uri.toString(), target);
      assert.strictEqual(vscode.window.activeTextEditor.document, document, target);
    }
  });

  it("are suggested after the brackets", async function () {
    const { document } = await open("LinkedOrder.cs");
    async function suggested(position) {
      const { items } = await vscode.commands.executeCommand("vscode.executeCompletionItemProvider", document.uri, position, "[");
      return items.map(function textOf(item) { return item.insertText; });
    }
    const items = await suggested(new vscode.Position(5, 9));
    for (const text of ["Total]]", "#Pricing]]", "LinkedTax.cs]]"]) {
      assert.ok(items.includes(text), text);
    }
    assert.ok(!(await suggested(new vscode.Position(4, 8))).includes("Total]]"));
    assert.ok((await suggested(new vscode.Position(3, ORDER.split("\n")[3].indexOf("Rate")))).includes("LinkedTax.cs#Rate]]"));
  });

  it("can be turned off", async function () {
    const { document } = await open("LinkedOrder.cs");
    await vscode.workspace.getConfiguration("codeNotesMap").update("commentLinks", false, vscode.ConfigurationTarget.Global);
    assert.deepStrictEqual(await links(document), []);
  });
});
