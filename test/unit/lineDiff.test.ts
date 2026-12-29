import * as assert from "node:assert";
import { diffLines } from "../../src/lineDiff";

function diff(before: string, after: string): string[] {
  return diffLines([...before], [...after]).map(function describe(hunk) {
    return `${hunk.oldStart}+${hunk.oldCount} ${hunk.newStart}+${hunk.newCount}`;
  });
}

describe("lineDiff", function () {
  it("finds added, removed, and replaced lines", function () {
    assert.deepStrictEqual(diff("abc", "abc"), []);
    assert.deepStrictEqual(diff("", "ab"), ["0+0 0+2"]);
    assert.deepStrictEqual(diff("ab", ""), ["0+2 0+0"]);
    assert.deepStrictEqual(diff("abcdef", "aXcdYef"), ["1+1 1+1", "4+0 4+1"]);
    assert.deepStrictEqual(diff("abcdef", "abef"), ["2+2 2+0"]);
  });

  it("puts a change that fits in several places in the last one", function () {
    assert.deepStrictEqual(diff("a}", "a}b}"), ["2+0 2+2"]);
    assert.deepStrictEqual(diff("xaaay", "xaay"), ["3+1 3+0"]);
  });

  it("turns the old version into the new one, for any change", function () {
    let seed = 7;
    function random(below: number): number { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below; }
    for (let round = 0; round < 3000; round++) {
      const before = Array.from({ length: random(14) }, function letter() { return "abc"[random(3)]; });
      const after = Array.from({ length: random(14) }, function letter() { return "abc"[random(3)]; });
      const result: string[] = [];
      let old = 0;
      for (const hunk of diffLines(before, after)) {
        assert.ok(hunk.oldStart > old || old === 0, "changes don't touch");
        result.push(...before.slice(old, hunk.oldStart));
        assert.strictEqual(result.length, hunk.newStart);
        result.push(...after.slice(hunk.newStart, hunk.newStart + hunk.newCount));
        old = hunk.oldStart + hunk.oldCount;
      }
      assert.deepStrictEqual([...result, ...before.slice(old)], after, before.join("") + " > " + after.join(""));
    }
  });

  it("stays fast when everything changed", function () {
    const before = Array.from({ length: 10000 }, function line(_, i) { return "a" + i; });
    const after = Array.from({ length: 10000 }, function line(_, i) { return "b" + i; });
    assert.deepStrictEqual(diffLines(["x", ...before], ["x", ...after]), [{ oldStart: 1, oldCount: 10000, newStart: 1, newCount: 10000 }]);
  });
});
