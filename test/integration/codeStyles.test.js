const assert = require("node:assert");
const vscode = require("vscode");

const SOURCE = "class Orders\n{\n    [HttpGet(\"all\")]\n    public int Count() { return items[0]; }\n}\n";

let api;
let editor;

function dimmed() {
  return api.codeStyles.stylesOf(editor.document).dimmed.map(function text(range) { return editor.document.getText(range); });
}

function labels() {
  return api.codeStyles.stylesOf(editor.document).labels.map(function text(end) { return end.line + " " + end.label; });
}

async function waitForLabels(expected) {
  const deadline = Date.now() + 10000;
  while (JSON.stringify(labels()) !== JSON.stringify(expected) && Date.now() < deadline) {
    await new Promise(function wait(resolve) { setTimeout(resolve, 50); });
  }
  assert.deepStrictEqual(labels(), expected);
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

describe("brace labels", function () {
  afterEach(async function () {
    await setOption("codeNotesMap", "labelBlocksLongerThan", undefined);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  });

  it("follow edits and the setting", async function () {
    await open("csharp", "class Orders\n{\n    void Submit()\n    {\n" + "        Run();\n".repeat(20) + "    }\n}\n");
    await waitForLabels(["25 class Orders"]);
    await editor.edit(function add(edit) { edit.insert(new vscode.Position(4, 0), "\n"); });
    await waitForLabels(["25 Submit", "26 class Orders"]);
    await setOption("codeNotesMap", "labelBlocksLongerThan", 0);
    await waitForLabels([]);
  });
});
