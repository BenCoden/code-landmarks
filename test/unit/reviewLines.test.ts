import * as assert from "node:assert";
import { blocksOf, FileDiff, ReviewedLines } from "../../src/lineMarks";
import { emptyReview, isReviewed, linesFor, ReviewState, saveLines } from "../../src/reviewModel";

/** Every character is a line. The codes have the length the real ones have. */
function diff(before: string, after: string): FileDiff {
  const codes = [before, after].map(function toCodes(text) { return [...text].map(function pad(c) { return c.padEnd(4, "."); }); });
  return { content: after, base: before, before: codes[0], after: codes[1], blocks: blocksOf(codes[0], codes[1]) };
}

/** Each block, with "x" when it is reviewed and the number of reviewed added lines. */
function blocks(state: ReviewState, shown: FileDiff): string {
  const lines = linesFor(state.reviewed["a"], shown);
  return shown.blocks.map(function describe(block) {
    return `${block.line}-${block.added}${lines.isReviewed(block, shown) ? "x" : ":" + lines.addedIn(block)}`;
  }).join(" ");
}

function change(state: ReviewState, shown: FileDiff, edit: (lines: ReviewedLines) => void, unmarked = false): boolean {
  const lines = linesFor(state.reviewed["a"], shown);
  edit(lines);
  return saveLines(state, "a", shown, lines, unmarked);
}

function reviewAll(state: ReviewState, shown: FileDiff): boolean {
  return change(state, shown, function all(lines) {
    for (const block of shown.blocks) {
      lines.setBlock(block, shown, true);
    }
  });
}

describe("review by line", function () {
  it("is reviewed once every block is", function () {
    const state = emptyReview();
    const shown = diff("abcdef", "aXYcdZf");
    assert.strictEqual(blocks(state, shown), "1-2:0 5-1:0");
    assert.strictEqual(change(state, shown, function first(lines) { lines.setBlock(shown.blocks[0], shown, true); }), false);
    assert.strictEqual(blocks(state, shown), "1-2x 5-1:0");
    assert.strictEqual(change(state, shown, function second(lines) { lines.setBlock(shown.blocks[1], shown, true); }), true);
    assert.strictEqual(isReviewed(state.reviewed["a"], shown.content, shown.base), true);
  });

  it("marks and unmarks single lines", function () {
    const state = emptyReview();
    const shown = diff("ab", "aXYZb");
    const block = shown.blocks[0];
    change(state, shown, function one(lines) { lines.setAdded(block, shown, 2, 2, true); });
    assert.strictEqual(blocks(state, shown), "1-3:1");
    change(state, shown, function rest(lines) { lines.setAdded(block, shown, 0, 9, true); });
    assert.strictEqual(blocks(state, shown), "1-3x");
    change(state, shown, function none(lines) { lines.setAdded(block, shown, 1, 1, false); }, true);
    assert.strictEqual(blocks(state, shown), "1-3:2");
    assert.strictEqual(isReviewed(state.reviewed["a"], shown.content, shown.base), false);
  });

  it("keeps the marks of lines that did not change, and follows them", function () {
    const state = emptyReview();
    reviewAll(state, diff("abcdef", "aXYcdZf"));
    assert.strictEqual(blocks(state, diff("abcdef", "aXQcdZf")), "1-2:1 5-1x");
    assert.strictEqual(blocks(state, diff("abcdef", "12aXYcdZf")), "0-2:0 3-2x 7-1x");
    assert.strictEqual(blocks(state, diff("abcdef", "acdZf")), "1-0:0 3-1x");
  });

  it("notices when a reviewed line is taken out again", function () {
    const state = emptyReview();
    reviewAll(state, diff("ab", "aWXYZb"));
    assert.strictEqual(blocks(state, diff("ab", "aWXZb")), "1-3:1");
    assert.strictEqual(blocks(state, diff("ab", "aWXYb")), "1-3:2");
    assert.strictEqual(blocks(state, diff("ab", "ab")), "");
  });

  it("does not hide a line that is removed next to reviewed ones", function () {
    const state = emptyReview();
    reviewAll(state, diff("abcd", "aXcd"));
    assert.strictEqual(blocks(state, diff("abcd", "aXd")), "1-1:1");
    assert.strictEqual(blocks(state, diff("abcd", "aX")), "1-1:1");
  });

  it("reviews removed lines, and follows them", function () {
    const state = emptyReview();
    const shown = diff("abcdef", "adef");
    const block = shown.blocks[0];
    change(state, shown, function one(lines) { lines.setRemoved(block, shown, 2, 2, true); });
    assert.strictEqual(blocks(state, shown), "1-0:0");
    assert.deepStrictEqual(linesFor(state.reviewed["a"], shown).removedIn(block, shown), [2]);
    assert.strictEqual(reviewAll(state, shown), true);
    assert.strictEqual(blocks(state, diff("abcdef", "XadeYf")), "0-1:0 2-0x 4-1:0");
    assert.strictEqual(blocks(state, diff("abcdef", "aef")), "1-0:0");
  });

  it("does not bring a mark back when an edit is undone", function () {
    const state = emptyReview();
    const first = diff("ab", "aXb");
    reviewAll(state, first);
    const second = diff("ab", "aYb");
    saveLines(state, "a", second, linesFor(state.reviewed["a"], second));
    assert.strictEqual(blocks(state, first), "1-1:0");
  });

  it("covers only the difference that was shown", function () {
    const state = emptyReview();
    reviewAll(state, diff("aXb", "aXYb"));
    assert.strictEqual(blocks(state, diff("ab", "aXYb")), "1-2:1");
    assert.strictEqual(reviewAll(state, diff("ab", "aXYb")), true);
    assert.deepStrictEqual(state.reviewed["a"].bases, ["aXb", "ab"]);
  });

  it("carries over files reviewed by an earlier version", function () {
    const state = emptyReview();
    const shown = diff("abcd", "aXcdY");
    state.reviewed["a"] = { content: shown.content, bases: ["other", shown.base] };
    assert.strictEqual(blocks(state, shown), "1-1x 4-1x");
    assert.strictEqual(saveLines(state, "a", shown, linesFor(state.reviewed["a"], shown)), true);
    assert.deepStrictEqual(state.reviewed["a"].bases, ["other", shown.base]);
    assert.strictEqual(blocks(state, diff("abcd", "aXcdZ")), "1-1x 4-1:0");
  });

  it("forgets a file without reviewed lines", function () {
    const state = emptyReview();
    const shown = diff("a", "ab");
    reviewAll(state, shown);
    change(state, shown, function none(lines) { lines.setBlock(shown.blocks[0], shown, false); }, true);
    assert.deepStrictEqual(state.reviewed, {});
  });

  it("saves lines as ranges", function () {
    const state = emptyReview();
    reviewAll(state, diff("ab", "aXYZbW"));
    assert.deepStrictEqual(state.reviewed["a"].marks?.added, [[1, 3], [5, 1]]);
  });
});
