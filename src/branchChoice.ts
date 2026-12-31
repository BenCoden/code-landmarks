/** The branches chosen to compare one repository with. */
export interface BranchChoices {
  /** For every branch without a choice of its own. */
  always?: string;
  only: BranchChoice[];
}

export interface BranchChoice {
  /** The branch that is checked out. Empty when there is none. */
  branch: string;
  /** With its full name, such as refs/remotes/origin/main, because a tag can have the same short name. */
  ref: string;
}

export interface Chosen {
  ref: string;
  always: boolean;
}

/** The choices for a branch, the one to try first at the start. */
export function choicesFor(choices: BranchChoices, branch: string): Chosen[] {
  const found: Chosen[] = [];
  const own = choices.only.find(function matches(choice) { return choice.branch === branch; });
  if (own) {
    found.push({ ref: own.ref, always: false });
  }
  if (choices.always) {
    found.push({ ref: choices.always, always: true });
  }
  return found;
}

/** Choosing one for always drops the choice of this branch, which would come first. */
export function choose(choices: BranchChoices, branch: string, chosen: Chosen): BranchChoices {
  const only = choices.only.filter(function isOther(choice) { return choice.branch !== branch; });
  return chosen.always
    ? { always: chosen.ref, only: only }
    : { always: choices.always, only: [...only, { branch: branch, ref: chosen.ref }] };
}

/** Back to automatic on this branch, and on every branch without a choice of its own. */
export function chooseAutomatic(choices: BranchChoices, branch: string): BranchChoices {
  return { only: choices.only.filter(function isOther(choice) { return choice.branch !== branch; }) };
}

export function shortName(ref: string): string {
  return ref.replace(/^refs\/(heads|remotes)\//, "");
}
