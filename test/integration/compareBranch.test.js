const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");

let api;
let changes;
let orders;
let invoices;
let day = 10;
/** What each list showed. */
let asked;

function git(root, ...args) {
  cp.execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args],
    { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: `2026-01-${day}T10:00:00Z` } });
}

function commit(root, name) {
  day++;
  fs.writeFileSync(path.join(root, name), name + "\n");
  git(root, "add", ".");
  git(root, "commit", "-m", name);
}

function create(name) {
  const root = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "compare-"))), name);
  fs.mkdirSync(root);
  git(root, "init", "-b", "main");
  commit(root, "start.cs");
  git(root, "checkout", "-b", "release");
  commit(root, "release.cs");
  git(root, "checkout", "-b", "feature");
  commit(root, "feature.cs");
  return root;
}

function repositoryOf(root) {
  return api.repositories.find(function matches(repository) { return repository.rootUri.fsPath === vscode.Uri.file(root).fsPath; });
}

function rowOf(root) {
  return changes.getChildren().find(function matches(row) { return row.repository?.rootUri.fsPath === vscode.Uri.file(root).fsPath; });
}

function comparedWith(root) {
  return changes.getTreeItem(rowOf(root)).description;
}

function filesIn(root) {
  return rowOf(root).files.map(function nameOf(row) { return path.basename(row.file.path); });
}

async function refresh(root) {
  await repositoryOf(root).status();
  await changes.refresh(true);
}

async function checkout(root, ...args) {
  git(root, "checkout", ...args);
  await refresh(root);
}

/** Picks these labels one after the other. Undefined closes the list. */
function choose(root, ...labels) {
  return chooseFrom(root && rowOf(root), ...labels);
}

async function chooseFrom(row, ...labels) {
  const original = vscode.window.showQuickPick;
  asked = [];
  vscode.window.showQuickPick = async function pick(items) {
    const shown = await items;
    asked.push(shown);
    const label = labels.shift();
    const picked = label && shown.find(function matches(item) { return item.label === label; });
    assert.ok(picked || !label, label + " isn't in " + shown.map(function labelOf(item) { return item.label; }));
    return picked;
  };
  try {
    await vscode.commands.executeCommand(row ? "codeNotesMap.chooseBranchForRow" : "codeNotesMap.chooseBranch", row ?? changes.find("feature.cs"));
  } finally {
    vscode.window.showQuickPick = original;
  }
  assert.deepStrictEqual(labels, [], "every list was shown");
}

function labels(items) {
  return items.map(function labelOf(item) { return item.label; });
}

describe("branch to compare with", function () {
  before(async function () {
    changes = (await vscode.extensions.getExtension("bencoden.code-notes-map").activate()).changes;
    api = (await vscode.extensions.getExtension("vscode.git").activate()).getAPI(1);
    await vscode.commands.executeCommand("codeNotesMap.changes.focus");
    orders = create("Orders");
    invoices = create("Invoices");
    const server = path.join(path.dirname(orders), "server.git");
    git(orders, "init", "--bare", server);
    git(orders, "remote", "add", "origin", server);
    git(orders, "push", "origin", "main", "release:only-remote");
    git(orders, "remote", "set-head", "origin", "main");
    for (const root of [orders, invoices]) {
      fs.writeFileSync(path.join(root, "new.cs"), "x\n");
      await api.openRepository(vscode.Uri.file(root));
      await refresh(root);
    }
  });

  after(async function () {
    for (const root of [orders, invoices]) {
      await vscode.commands.executeCommand("git.close", vscode.Uri.file(root));
    }
    await vscode.workspace.getConfiguration("codeNotesMap").update("compareWith", undefined, vscode.ConfigurationTarget.Global);
    await vscode.workspace.getConfiguration("codeNotesMap").update("mainBranch", undefined, vscode.ConfigurationTarget.Global);
  });

  it("switches to the branch, only for the one that is checked out", async function () {
    assert.strictEqual(comparedWith(orders), "compared with last commit");
    await choose(orders, "release", "Only for feature");
    assert.strictEqual(comparedWith(orders), "compared with release");
    assert.deepStrictEqual(filesIn(orders), ["feature.cs", "new.cs"]);
    assert.strictEqual(comparedWith(invoices).includes("release"), false, "the other repository has its own choice");
  });

  it("lists automatic, then the local and the remote branches", async function () {
    await choose(orders, undefined);
    assert.deepStrictEqual(labels(asked[0]), ["Automatic", "Branches", "release", "main", "Remote branches", "origin/only-remote", "origin/main"]);
    assert.strictEqual(asked[0][0].description, "origin/main");
    assert.strictEqual(asked[0][2].description, "chosen");
    assert.strictEqual(comparedWith(orders), "compared with release", "closing the list changes nothing");
    await choose(orders, "main", undefined);
    assert.strictEqual(comparedWith(orders), "compared with release", "closing the second list changes nothing");
  });

  it("asks for the repository when there are several and none was clicked", async function () {
    await choose(undefined, "Invoices", "main", "Always in this repository");
    assert.ok(labels(asked[0]).includes("Orders"));
    assert.strictEqual(comparedWith(invoices), "always with main");
    assert.strictEqual(comparedWith(orders), "compared with release");
  });

  it("uses the repository of the row, without asking", async function () {
    fs.mkdirSync(path.join(orders, "sets"));
    for (const name of ["Order.cs", "Order.xsd"]) {
      fs.writeFileSync(path.join(orders, "sets", name), "x\n");
    }
    fs.appendFileSync(path.join(orders, "start.cs"), "changed\n");
    await refresh(orders);
    const group = changes.getChildren(rowOf(orders)).find(function matches(row) { return row.name === "Order"; });
    const [block] = await changes.getChildren(changes.find("start.cs"));
    await vscode.commands.executeCommand("codeNotesMap.showChangesAsFolders");
    const folder = changes.getChildren(rowOf(orders)).find(function matches(row) { return row.folders; });
    await vscode.commands.executeCommand("codeNotesMap.showChangesAsList");
    assert.ok(group && block && folder);
    for (const row of [group, block, folder, changes.find("Order.xsd")]) {
      await chooseFrom(row, undefined);
      assert.strictEqual(asked[0][0].label, "Automatic", "the first list is that of the branches");
      assert.ok(labels(asked[0]).includes("origin/only-remote"), "the branches are those of Orders");
    }
    fs.rmSync(path.join(orders, "sets"), { recursive: true });
    git(orders, "checkout", "--", "start.cs");
    await refresh(orders);
  });

  it("follows the branch that is checked out", async function () {
    await checkout(orders, "-b", "other");
    assert.strictEqual(comparedWith(orders), "compared with origin/main");
    await choose(orders, "origin/only-remote", "Always in this repository");
    assert.strictEqual(comparedWith(orders), "always with origin/only-remote");
    await checkout(orders, "feature");
    assert.strictEqual(comparedWith(orders), "compared with release");
    await checkout(orders, "other");
    assert.strictEqual(comparedWith(orders), "always with origin/only-remote");
  });

  it("has a choice for when no branch is checked out", async function () {
    await checkout(orders, "--detach", "feature");
    assert.strictEqual(comparedWith(orders), "always with origin/only-remote");
    await choose(orders, "main", "Only while no branch is checked out");
    assert.strictEqual(comparedWith(orders), "compared with main");
    await checkout(orders, "feature");
    assert.strictEqual(comparedWith(orders), "compared with release");
  });

  it("uses the next one when a branch is gone, and says so", async function () {
    git(orders, "branch", "-D", "release");
    await refresh(orders);
    assert.strictEqual(comparedWith(orders), "always with origin/only-remote");
    assert.ok(changes.snapshot().message.startsWith("release is gone, so origin/only-remote is used \u00B7 "), changes.snapshot().message);
    git(orders, "update-ref", "-d", "refs/remotes/origin/only-remote");
    await refresh(orders);
    assert.strictEqual(comparedWith(orders), "compared with origin/main");
    assert.ok(changes.snapshot().message.startsWith("release is gone, origin/only-remote is gone, so origin/main is used \u00B7 "), changes.snapshot().message);
  });

  it("uses the setting before automatic, and a choice before the setting", async function () {
    await vscode.workspace.getConfiguration("codeNotesMap").update("mainBranch", "other", vscode.ConfigurationTarget.Global);
    await changes.refresh(true);
    assert.strictEqual(comparedWith(orders), "compared with other");
    assert.strictEqual(comparedWith(invoices), "always with main");
    await choose(orders, undefined);
    assert.strictEqual(asked[0][0].description, "other, from the setting codeNotesMap.mainBranch");
    await vscode.workspace.getConfiguration("codeNotesMap").update("mainBranch", undefined, vscode.ConfigurationTarget.Global);
  });

  it("goes back to automatic", async function () {
    await choose(orders, "Automatic");
    assert.strictEqual(comparedWith(orders), "compared with origin/main");
    assert.strictEqual(changes.snapshot().message.includes("is gone"), false);
    await checkout(orders, "other");
    assert.strictEqual(comparedWith(orders), "compared with origin/main", "the choice for always is gone too");
  });

  it("refuses a branch without a commit in common", async function () {
    git(orders, "checkout", "--orphan", "unrelated");
    git(orders, "commit", "-m", "unrelated");
    await checkout(orders, "other");
    const original = vscode.window.showWarningMessage;
    let warning;
    vscode.window.showWarningMessage = async function show(text) { warning = text; };
    try {
      await choose(orders, "unrelated");
    } finally {
      vscode.window.showWarningMessage = original;
    }
    assert.ok(warning.startsWith("unrelated has no commit in common"));
    assert.strictEqual(comparedWith(orders), "compared with origin/main");
  });
});
