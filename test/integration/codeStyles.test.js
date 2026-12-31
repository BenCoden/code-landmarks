const assert = require("node:assert");
const vscode = require("vscode");

const SOURCE = "class Orders\n{\n    [HttpGet(\"all\")]\n    public int Count() { return items[0]; }\n}\n";

let api;
let editor;

function dimmed() {
  return api.codeStyles.dimmedRanges(editor.document).map(function text(range) { return editor.document.getText(range); });
}

async function waitFor(expected) {
  const deadline = Date.now() + 10000;
  while (JSON.stringify(dimmed()) !== JSON.stringify(expected) && Date.now() < deadline) {
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.deepStrictEqual(dimmed(), expected);
}

async function open(language, content) {
  editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: language, content: content }));
}

function setOption(section, name, value) {
  return vscode.workspace.getConfiguration(section).update(name, value, vscode.ConfigurationTarget.Global);
}

describe("dimmed attributes", function () {
  before(async function () {
    api = await vscode.extensions.getExtension("bencoden.code-notes-map").activate();
  });

  afterEach(async function () {
    await setOption("codeNotesMap", "dimAttributes", undefined);
    await setOption("workbench", "colorTheme", undefined);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  });

  it("follow edits and the setting", async function () {
    await open("csharp", SOURCE);
    await waitFor(["[HttpGet(\"all\")]"]);
    await editor.edit(function add(edit) { edit.insert(new vscode.Position(0, 0), "[ApiController]\n"); });
    await waitFor(["[ApiController]", "[HttpGet(\"all\")]"]);
    await setOption("codeNotesMap", "dimAttributes", false);
    await waitFor([]);
    await setOption("codeNotesMap", "dimAttributes", true);
    await waitFor(["[ApiController]", "[HttpGet(\"all\")]"]);
  });

  it("are for C# only", async function () {
    await open("typescript", SOURCE);
    await waitFor([]);
  });

  it("stay as they are in high contrast themes", async function () {
    await open("csharp", SOURCE);
    await waitFor(["[HttpGet(\"all\")]"]);
    await setOption("workbench", "colorTheme", "Default High Contrast");
    await waitFor([]);
  });
});
