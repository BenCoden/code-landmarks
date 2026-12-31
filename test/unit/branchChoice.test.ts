import * as assert from "node:assert";
import { BranchChoices, choicesFor, choose, chooseAutomatic, shortName } from "../../src/branchChoice";

const MAIN = "refs/remotes/origin/main";
const DEVELOP = "refs/heads/develop";

function refsFor(choices: BranchChoices, branch: string): string[] {
  return choicesFor(choices, branch).map(function refOf(chosen) { return chosen.ref; });
}

describe("branches to compare with", function () {
  it("puts the choice of the branch before the one for always", function () {
    let choices = choose({ only: [] }, "feature/a", { ref: MAIN, always: true });
    choices = choose(choices, "feature/a", { ref: DEVELOP, always: false });
    assert.deepStrictEqual(refsFor(choices, "feature/a"), [DEVELOP, MAIN]);
    assert.deepStrictEqual(refsFor(choices, "feature/b"), [MAIN]);
    assert.deepStrictEqual(choicesFor(choices, "feature/b"), [{ ref: MAIN, always: true }]);
  });

  it("replaces an earlier choice of the same branch", function () {
    const first = choose({ only: [] }, "a", { ref: MAIN, always: false });
    assert.deepStrictEqual(choose(first, "a", { ref: DEVELOP, always: false }).only, [{ branch: "a", ref: DEVELOP }]);
  });

  it("drops the choice of the branch when one is chosen for always, and keeps those of others", function () {
    let choices = choose({ only: [] }, "a", { ref: DEVELOP, always: false });
    choices = choose(choices, "b", { ref: DEVELOP, always: false });
    choices = choose(choices, "a", { ref: MAIN, always: true });
    assert.deepStrictEqual(refsFor(choices, "a"), [MAIN]);
    assert.deepStrictEqual(refsFor(choices, "b"), [DEVELOP, MAIN]);
  });

  it("goes back to automatic, except on other branches with their own choice", function () {
    let choices = choose({ only: [] }, "b", { ref: DEVELOP, always: false });
    choices = choose(choices, "a", { ref: MAIN, always: true });
    choices = chooseAutomatic(choices, "a");
    assert.deepStrictEqual(refsFor(choices, "a"), []);
    assert.deepStrictEqual(refsFor(choices, "b"), [DEVELOP]);
  });

  it("keeps a choice for when no branch is checked out", function () {
    const choices = choose({ only: [] }, "", { ref: DEVELOP, always: false });
    assert.deepStrictEqual(refsFor(choices, ""), [DEVELOP]);
    assert.deepStrictEqual(refsFor(choices, "a"), []);
  });

  it("works for a branch named like something built in", function () {
    assert.deepStrictEqual(refsFor({ only: [] }, "constructor"), []);
  });

  it("shortens only the start of a name", function () {
    assert.strictEqual(shortName(MAIN), "origin/main");
    assert.strictEqual(shortName("refs/heads/refs/heads/odd"), "refs/heads/odd");
  });
});
