import * as assert from "node:assert";
import { capture, locate, shiftRange, subtract } from "../../src/anchor";
import { Range } from "../../src/mapModel";

function range(startLine: number, start: number, endLine: number, end: number): Range {
  return { start: { line: startLine, character: start }, end: { line: endLine, character: end } };
}

const code = ["a();", "return null;", "b();", "return null;", "c();"];

describe("anchor", function () {
  describe("locate", function () {
    it("finds code that has not moved", function () {
      const anchor = capture(code, range(3, 7, 3, 11));
      assert.deepStrictEqual(locate(code, anchor), range(3, 7, 3, 11));
    });

    it("tells equal lines apart by the lines around them", function () {
      const anchor = capture(code, range(3, 7, 3, 11));
      assert.deepStrictEqual(locate(["new();", "new();", ...code], anchor), range(5, 7, 5, 11));
    });

    it("finds unique code whose neighbors changed", function () {
      const anchor = capture(code, range(2, 0, 2, 4));
      assert.deepStrictEqual(locate(["x();", "y();", "z();", "b();", "w();"], anchor), range(3, 0, 3, 4));
    });

    it("does not guess between equal matches or invent one", function () {
      const anchor = capture(code, range(1, 0, 1, 6));
      assert.strictEqual(locate(["x();", "y();", "return null;", "z();", "return null;"], anchor), undefined);
      assert.strictEqual(locate(["x();"], anchor), undefined);
    });

    it("finds code that covers several lines", function () {
      const anchor = capture(code, range(1, 7, 2, 1));
      assert.deepStrictEqual(locate(["new();", ...code], anchor), range(2, 7, 3, 1));
    });
  });

  describe("shiftRange", function () {
    const mark = range(5, 4, 5, 10);

    it("moves with edits before it", function () {
      assert.deepStrictEqual(shiftRange(mark, { range: range(1, 0, 1, 0), text: "a\nb\n" }), range(7, 4, 7, 10));
      assert.deepStrictEqual(shiftRange(mark, { range: range(5, 0, 5, 2), text: "xyz" }), range(5, 5, 5, 11));
      assert.deepStrictEqual(shiftRange(mark, { range: range(4, 3, 5, 0), text: "" }), range(4, 7, 4, 13));
    });

    it("ignores edits after it", function () {
      assert.deepStrictEqual(shiftRange(mark, { range: range(6, 0, 7, 0), text: "" }), mark);
    });

    it("does not grow when typing at either edge", function () {
      assert.deepStrictEqual(shiftRange(mark, { range: range(5, 4, 5, 4), text: "ab" }), range(5, 6, 5, 12));
      assert.deepStrictEqual(shiftRange(mark, { range: range(5, 10, 5, 10), text: "ab" }), mark);
    });

    it("grows and shrinks with edits inside it", function () {
      assert.deepStrictEqual(shiftRange(mark, { range: range(5, 6, 5, 6), text: "a\nb" }), range(5, 4, 6, 5));
      assert.deepStrictEqual(shiftRange(mark, { range: range(5, 8, 5, 20), text: "" }), range(5, 4, 5, 8));
    });

    it("covers the new text when all of it is replaced, as in a rename", function () {
      assert.deepStrictEqual(shiftRange(mark, { range: mark, text: "renamed" }), range(5, 4, 5, 11));
    });

    it("is lost when its text is deleted", function () {
      assert.strictEqual(shiftRange(mark, { range: range(5, 0, 6, 0), text: "" }), undefined);
      assert.strictEqual(shiftRange(mark, { range: mark, text: "" }), undefined);
    });
  });

  it("cuts one range out of another", function () {
    const whole = range(1, 0, 3, 5);
    assert.deepStrictEqual(subtract(whole, range(2, 0, 2, 4)), [range(1, 0, 2, 0), range(2, 4, 3, 5)]);
    assert.deepStrictEqual(subtract(whole, range(0, 0, 9, 0)), []);
    assert.deepStrictEqual(subtract(whole, range(3, 5, 4, 0)), [whole]);
  });
});
