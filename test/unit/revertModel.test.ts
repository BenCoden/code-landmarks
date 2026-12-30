import * as assert from "node:assert";
import { diffLines } from "../../src/lineDiff";
import { blocksOf } from "../../src/lineMarks";
import { askDetail, askTitle, differingPart, doneMessage, hasMixedBreaks, PlannedFile, revertBlocks, TextChange, toVersion } from "../../src/revertModel";

/** Changes text as an editor does. */
function apply(text: string, changes: TextChange[], lineBreak: string): string {
  const lines = text.split(lineBreak);
  function offset({ line, character }: { line: number; character: number }): number {
    return lines.slice(0, line).reduce(function add(sum, item) { return sum + item.length + lineBreak.length; }, 0) + character;
  }
  let result = text;
  for (const change of [...changes].reverse()) {
    result = result.slice(0, offset(change.start)) + change.text + (change.end ? result.slice(offset(change.end)) : "");
  }
  return result;
}

function revert(before: string, after: string, only?: number, lineBreak = "\n"): string {
  const old = toVersion(before);
  const now = toVersion(after);
  const blocks = blocksOf(old.lines, now.lines);
  const chosen = only === undefined ? blocks : [blocks[only]];
  return apply(after.replaceAll("\n", lineBreak), revertBlocks(old, now, chosen, lineBreak), lineBreak);
}

function planned(path: string, step: PlannedFile["step"], more: Partial<PlannedFile> = {}): PlannedFile {
  return { path: path, originalPath: path, step: step, hasUnsavedEdits: false, isStaged: false, ...more };
}

describe("reverting lines", function () {
  it("puts back one block and leaves the others", function () {
    const before = "a\nb\nc\nd\ne\n";
    const after = "a\nB1\nB2\nc\ne\nf\n";
    assert.strictEqual(revert(before, after, 0), "a\nb\nc\ne\nf\n");
    assert.strictEqual(revert(before, after, 1), "a\nB1\nB2\nc\nd\ne\nf\n");
    assert.strictEqual(revert(before, after, 2), "a\nB1\nB2\nc\ne\n");
    assert.strictEqual(revert(before, after), before);
  });

  it("uses the line endings of the editor", function () {
    assert.strictEqual(revert("a\nb\nc\n", "a\nc\nd\n", 0, "\r\n"), "a\r\nb\r\nc\r\nd\r\n");
    assert.strictEqual(revert("a\nb", "a\nx\ny\n", undefined, "\r\n"), "a\r\nb");
  });

  it("gets every combination of lines and last line breaks back", function () {
    const texts: string[] = [""];
    for (const lines of ["a", "b", "a\nb", "b\na", "a\n\nb", "\n", "a\na", "a\nb\nc", "c\nb\na", "\n\n"]) {
      texts.push(lines, lines + "\n");
    }
    for (const before of texts) {
      for (const after of texts) {
        const old = toVersion(before);
        const now = toVersion(after);
        const touchesEnd = diffLines(old.lines, now.lines).some(function atEnd(hunk) { return hunk.newStart + hunk.newCount === now.lines.length; });
        const expected = touchesEnd || before === after ? before : old.lines.join("\n") + (now.endsWithBreak ? "\n" : "");
        assert.strictEqual(revert(before, after), expected, JSON.stringify([before, after]));
      }
    }
  });

  it("knows mixed line endings", function () {
    assert.strictEqual(hasMixedBreaks("a\r\nb\r\n"), false);
    assert.strictEqual(hasMixedBreaks("a\nb\n"), false);
    assert.strictEqual(hasMixedBreaks("a\r\nb\n"), true);
    assert.strictEqual(hasMixedBreaks("\na\r\n"), true);
  });

  it("replaces only what differs, and no half characters", function () {
    const texts = ["", "abc", "abXc", "aabc", "a\r\nb", "a\r\n\r\nb", "x\u{1F600}y", "x\u{1F601}y", "x\u{1F600}\u{1F600}y"];
    for (const before of texts) {
      for (const after of texts) {
        const { start, end, text } = differingPart(before, after);
        assert.ok(start <= end, JSON.stringify([before, after]));
        assert.strictEqual(before.slice(0, start) + text + before.slice(end), after);
        for (const place of [start, end]) {
          assert.ok(!/[\uDC00-\uDFFF]/.test(before[place] ?? "") && !(before[place - 1] === "\r" && before[place] === "\n"), JSON.stringify([before, after]));
        }
      }
    }
  });
});

describe("the question before reverting", function () {
  it("names the file or the number, and what it goes back to", function () {
    assert.strictEqual(askTitle([planned("/r/a.cs", "restore")], "the last commit"), "Revert a.cs to the last commit?");
    assert.strictEqual(askTitle([planned("/r/a.cs", "restore"), planned("/r/b.cs", "trash")], "origin/main"), "Revert 2 files to origin/main?");
  });

  it("says remove or recreate when that is all that happens", function () {
    const added = [planned("/r/a.cs", "trash"), planned("/r/b.cs", "trash")];
    const deleted = [planned("/r/c.cs", "recreate")];
    assert.strictEqual(askTitle(added, "main"), "Remove 2 files?");
    assert.strictEqual(askTitle(deleted, "main"), "Recreate c.cs from main?");
    assert.strictEqual(askTitle([...added, ...deleted], "main"), "Revert 3 files to main?");
    assert.strictEqual(doneMessage(added, 1, "main"), "Removed 1 file.");
    assert.strictEqual(doneMessage(deleted, 1, "main"), "Recreated c.cs from main.");
    assert.strictEqual(doneMessage([...added, ...deleted], 3, "main"), "Reverted 3 files to main.");
    assert.match(askDetail(added, [], 0, true, "trash"), /^New on this branch\./);
  });

  it("says what happens to each file", function () {
    const files = [
      planned("/r/a.cs", "restore", { hasUnsavedEdits: true, isStaged: true }),
      planned("/r/b.cs", "trash"),
      planned("/r/c.cs", "recreate"),
      planned("/r/new.cs", "rename", { originalPath: "/r/old.cs" }),
      planned("/r/x/d.cs", "rename", { originalPath: "/r/d.cs" })
    ];
    assert.strictEqual(askDetail(files, [{ path: "/r/m.cs", reason: "it has a merge conflict" }], 2, false, "recycle bin"), [
      "a.cs: changes taken back\nb.cs: new, moves to the recycle bin\nc.cs: comes back\nnew.cs: gets its old name old.cs back\nd.cs: moves back to its old folder",
      "Unsaved edits are taken back too:\na.cs",
      "Staged changes of 1 file are taken back too.",
      "2 files hidden from this list stay as they are.",
      "Not reverted:\nm.cs: it has a merge conflict",
      "You can undo this afterwards."
    ].join("\n\n"));
  });

  it("doesn't list more than fits", function () {
    const files = Array.from({ length: 30 }, function make(_, i) { return planned(`/r/${i}.cs`, "restore"); });
    assert.match(askDetail(files, [], 0, true, "trash"), /^That is the version from where this branch started[^]*\nand 20 more\n/);
  });
});
