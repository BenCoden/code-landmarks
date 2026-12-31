import * as vscode from "vscode";
import { choicesFor, shortName } from "./branchChoice";
import { BranchStore } from "./branchStore";
import { GitRepository } from "./gitApi";

const USUAL_MAIN_BRANCHES = ["origin/main", "origin/master", "main", "master"];
/** The type of a remote branch in the API of the Git extension. */
const REMOTE = 1;

type CompareWith = "lastCommit" | "mainBranch";

/** What the files of a repository are compared with. */
export interface Base {
  /** Undefined before the first commit. */
  commit: string | undefined;
  label: string;
  /** Whether it was chosen for every branch of the repository. */
  always: boolean;
  /** The names of the chosen branches that can't be used, with the reason. */
  problems: string[];
}

export interface Branch {
  ref: string;
  isRemote: boolean;
}

export async function findBase(repository: GitRepository, store: BranchStore): Promise<Base | undefined> {
  const settings = vscode.workspace.getConfiguration("codeNotesMap", repository.rootUri);
  const head = repository.state.HEAD;
  if (settings.get<CompareWith>("compareWith", "lastCommit") === "lastCommit" || !head?.commit) {
    return { commit: head?.commit, label: "last commit", always: false, problems: [] };
  }
  const problems: string[] = [];
  for (const chosen of choicesFor(store.of(repository.rootUri), head.name ?? "")) {
    const commit = await mergeBase(repository, chosen.ref);
    if (commit) {
      return { commit: commit, label: shortName(chosen.ref), always: chosen.always, problems: problems };
    }
    problems.push(await whyNot(repository, chosen.ref));
  }
  const found = await findMainBranch(repository);
  return found && { ...found, always: false, problems: problems };
}

/** The branch in the setting, or without one the branch this one was started from. */
export async function findMainBranch(repository: GitRepository): Promise<{ commit: string; label: string } | undefined> {
  const setting = mainBranchSetting(repository);
  const candidates = setting ? [setting] : [await branchBase(repository, repository.state.HEAD?.name), ...USUAL_MAIN_BRANCHES];
  for (const name of candidates) {
    const commit = name && await mergeBase(repository, name);
    if (commit) {
      return { commit: commit, label: name };
    }
  }
  return undefined;
}

export function mainBranchSetting(repository: GitRepository): string {
  return vscode.workspace.getConfiguration("codeNotesMap", repository.rootUri).get("mainBranch", "").trim();
}

/** The local and remote branches, the one with the newest commit first. */
export async function readBranches(repository: GitRepository): Promise<Branch[]> {
  const branches: Branch[] = [];
  for (const { type, name } of await repository.getBranches({ remote: true, sort: "committerdate" })) {
    // origin/HEAD is another name for the default branch.
    if (name && !(type === REMOTE && name.endsWith("/HEAD"))) {
      branches.push({ ref: (type === REMOTE ? "refs/remotes/" : "refs/heads/") + name, isRemote: type === REMOTE });
    }
  }
  return branches;
}

/** Short, because there is little room for it. */
export function describeBase(base: Base): string {
  return (base.always ? "always with " : "compared with ") + base.label;
}

async function whyNot(repository: GitRepository, ref: string): Promise<string> {
  const exists = (await readBranches(repository)).some(function matches(branch) { return branch.ref === ref; });
  return shortName(ref) + (exists ? " has no commit in common with this branch" : " is gone");
}

/** The branch this one was started from, when Git knows it. */
async function branchBase(repository: GitRepository, name: string | undefined): Promise<string | undefined> {
  try {
    const base = name ? await repository.getBranchBase(name) : undefined;
    return base?.remote && base.name && !base.name.startsWith(base.remote + "/") ? base.remote + "/" + base.name : base?.name;
  } catch {
    return undefined;
  }
}

export async function mergeBase(repository: GitRepository, branch: string): Promise<string | undefined> {
  try {
    return await repository.getMergeBase("HEAD", branch);
  } catch {
    // The branch doesn't exist.
    return undefined;
  }
}
