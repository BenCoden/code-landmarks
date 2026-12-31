import * as vscode from "vscode";
import { choicesFor, choose, chooseAutomatic, shortName } from "./branchChoice";
import { BranchStore } from "./branchStore";
import { nameOf } from "./changeModel";
import { Branch, findMainBranch, mainBranchSetting, mergeBase, readBranches } from "./compareBase";
import { GitRepository } from "./gitApi";

interface BranchItem extends vscode.QuickPickItem {
  /** Undefined for Automatic. */
  ref?: string;
}

/** Asks which branch a repository is compared with, and saves it. Returns false when nothing was chosen. */
export async function pickBranch(repository: GitRepository, store: BranchStore): Promise<boolean> {
  const root = repository.rootUri;
  const branch = repository.state.HEAD?.name ?? "";
  const picked = await vscode.window.showQuickPick(branchItems(repository, store, branch), {
    title: "Choose Branch to Compare With", placeHolder: "Compare the files in " + nameOf(root.path) + " with"
  });
  if (!picked) {
    return false;
  }
  if (!picked.ref) {
    await store.save(root, chooseAutomatic(store.of(root), branch));
    return true;
  }
  if (!await mergeBase(repository, picked.ref)) {
    void vscode.window.showWarningMessage(picked.label + " has no commit in common with what is checked out, so they can't be compared.");
    return false;
  }
  const scopes = [
    { label: branch ? "Only for " + branch : "Only while no branch is checked out", always: false },
    { label: "Always in this repository", detail: "On every branch without a choice of its own", always: true }
  ];
  const scope = await vscode.window.showQuickPick(scopes, { title: "Compare with " + picked.label, placeHolder: "When?" });
  if (!scope) {
    return false;
  }
  await store.save(root, choose(store.of(root), branch, { ref: picked.ref, always: scope.always }));
  return true;
}

export async function pickRepository(repositories: GitRepository[]): Promise<GitRepository | undefined> {
  if (repositories.length < 2) {
    return repositories[0];
  }
  const items = repositories.map(function toItem(repository) {
    return { label: nameOf(repository.rootUri.path), description: repository.rootUri.fsPath, repository: repository };
  });
  const picked = await vscode.window.showQuickPick(items, { title: "Choose Branch to Compare With", placeHolder: "In which repository?", matchOnDescription: true });
  return picked?.repository;
}

async function branchItems(repository: GitRepository, store: BranchStore, current: string): Promise<BranchItem[]> {
  const [main, all] = await Promise.all([findMainBranch(repository), readBranches(repository)]);
  const [chosen] = choicesFor(store.of(repository.rootUri), current);
  const source = mainBranchSetting(repository) ? ", from the setting codeNotesMap.mainBranch" : "";
  const branches = all.filter(function isOther(branch) { return branch.ref !== "refs/heads/" + current; });

  function toItem(branch: Branch): BranchItem {
    return { label: shortName(branch.ref), description: branch.ref === chosen?.ref ? (chosen.always ? "chosen, always" : "chosen") : "", ref: branch.ref };
  }

  return [
    { label: "Automatic", description: main ? main.label + source : "No main branch found" },
    { label: "Branches", kind: vscode.QuickPickItemKind.Separator },
    ...branches.filter(isLocal).map(toItem),
    { label: "Remote branches", kind: vscode.QuickPickItemKind.Separator },
    ...branches.filter(isRemote).map(toItem)
  ];
}

function isLocal(branch: Branch): boolean {
  return !branch.isRemote;
}

function isRemote(branch: Branch): boolean {
  return branch.isRemote;
}
