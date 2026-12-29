import * as assert from "node:assert";
import { anchorLine, anchorMember, groupByFile, groupForCursor, locateLine, locateMember, NotePlace, PlacedNote } from "../../src/noteModel";

function placed(id: string, place: NotePlace, uri: string | undefined, line?: number, insideOf?: string): PlacedNote {
  return { note: { id: id, place: place, text: id, color: "yellow", uri: uri }, line: line, insideOf: insideOf, unattached: false };
}

function summary(groups: { title: string; notes: PlacedNote[] }[]): string[] {
  return groups.map(function toText(group) {
    return group.title + ": " + group.notes.map(function id(item) { return item.note.id; }).join(", ");
  });
}

describe("noteModel", function () {
  it("finds a line again after it is indented and moved", function () {
    const anchor = anchorLine(["{", "  save();", "}"], 1, 2);
    const found = locateLine(["// new", "{", "      save();", "}"], anchor);
    assert.deepStrictEqual(found, { start: { line: 2, character: 6 }, end: { line: 2, character: 13 } });
  });

  it("does not guess between two equal lines", function () {
    const anchor = anchorLine(["a", "save();", "b"], 1, 0);
    assert.strictEqual(locateLine(["x", "x", "save();", "y", "save();"], anchor), undefined);
  });

  describe("the line of a member", function () {
    const file = ["<Button>", "  <P Width/>", "  <P Height/>", "</Button>", "<Text>", "  <P Width/>", "  <P Border/>", "</Text>"];

    function find(line: number, document: string[]): number | undefined {
      return locateMember(document, anchorMember(file, line, 2))?.start.line;
    }

    it("is found after other lines are added, removed, or changed", function () {
      assert.strictEqual(find(5, ["<!-- new -->", ...file]), 6);
      assert.strictEqual(find(2, file.filter(function keep(_, line) { return line !== 1; })), 1);
      assert.strictEqual(find(2, file.with(1, "  <P Left/>")), 2);
    });

    it("is found when only that line changed", function () {
      assert.strictEqual(find(6, file.with(6, "  <P Border=2/>")), 6);
    });

    it("is not mistaken for an equal line somewhere else", function () {
      assert.strictEqual(find(1, file.filter(function keep(_, line) { return line !== 1; })), undefined);
      assert.strictEqual(find(5, file.filter(function keep(_, line) { return line !== 5; })), undefined);
    });

    it("is not guessed when it is gone", function () {
      assert.strictEqual(find(2, file.filter(function keep(_, line) { return line !== 2; })), undefined);
    });
  });

  it("puts the notes for the cursor first, then the file, the project, and the rest", function () {
    const lost = { ...placed("lost", "line", "a", 3), unattached: true };
    const notes = [
      lost,
      placed("project", "project", undefined),
      placed("file", "file", "a"),
      placed("other", "member", "a", 20, "Cancel"),
      placed("inside", "line", "a", 6, "Submit"),
      placed("member", "member", "a", 5, "Submit"),
      placed("elsewhere", "file", "b")
    ];
    assert.deepStrictEqual(summary(groupForCursor(notes, "a", "Submit", 6)), [
      ": member, inside",
      ": file",
      ": project",
      "More in this file: other",
      "Unattached: lost"
    ]);
  });

  it("matches a line note outside of any member by its line", function () {
    const notes = [placed("one", "line", "a", 1), placed("two", "line", "a", 2)];
    assert.deepStrictEqual(summary(groupForCursor(notes, "a", undefined, 2)), [": two", "More in this file: one"]);
  });

  it("lists every note by file", function () {
    const notes = [placed("b", "file", "b"), placed("a2", "line", "a", 9), placed("a1", "line", "a", 2), placed("p", "project", undefined)];
    assert.deepStrictEqual(summary(groupByFile(notes, function path(uri) { return uri + ".cs"; })), [": p", "a.cs: a1, a2", "b.cs: b"]);
  });
});
