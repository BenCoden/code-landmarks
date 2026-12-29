import * as assert from "node:assert";
import { memberKey, merge, noteContent, noteKey, readShared, Shared, writeShared } from "../../src/exportModel";

const anchor = { range: { start: { line: 3, character: 2 }, end: { line: 3, character: 9 } }, lines: ["total();"], before: "{", after: "}" };
const SHARED: Shared = {
  notes: [
    { id: "1", place: "project", text: "whole project", color: "cyan" },
    { id: "2", place: "member", text: "a member", color: "yellow", path: "src/A.cs", memberId: "Method:Total#0", anchor: anchor }
  ],
  marks: { "src/A.cs": { members: [{ id: "Method:Total#0", color: "green" }], highlights: [{ color: "pink", anchor: anchor }] } },
  files: { "src": "green", "src/A.cs": "pink" }
};

function isColor(value: unknown): boolean {
  return ["yellow", "green", "cyan", "pink"].includes(String(value));
}

function read(data: unknown): Shared {
  return readShared(JSON.stringify(data), isColor);
}

describe("exportModel", function () {
  it("reads what it writes", function () {
    assert.deepStrictEqual(readShared(writeShared(SHARED), isColor), SHARED);
  });

  it("explains why a file can't be read", function () {
    assert.throws(function read() { readShared("{", isColor); }, /not valid JSON/);
    assert.throws(function other() { read({ notes: [] }); }, /not an export/);
    assert.throws(function newer() { read({ format: "code-notes-map", version: 2 }); }, /newer version/);
  });

  it("leaves out entries that are damaged or point outside the repository", function () {
    const [project, member] = SHARED.notes;
    const file = SHARED.marks["src/A.cs"];
    const paths = ["../A.cs", "/etc/A.cs", "C:/A.cs", "src/../../A.cs", "src\\A.cs", ""];
    const found = read({
      format: "code-notes-map",
      version: 1,
      notes: [project, null, { ...project, color: "red" }, { ...project, text: 1 }, { ...member, anchor: { lines: [] } }, ...paths.map(function at(path) { return { ...member, path: path }; })],
      marks: { ...Object.fromEntries(paths.map(function at(path) { return [path, file]; })), "B.cs": { members: [{ id: 1, color: "green" }], highlights: "none" } },
      files: { ...Object.fromEntries(paths.map(function at(path) { return [path, "green"]; })), "B.cs": "red", "C.cs": "green" }
    });
    assert.deepStrictEqual(found, { notes: [project], marks: { "B.cs": { members: [], highlights: [] } }, files: { "C.cs": "green" } });
  });

  it("reads exports from before files had colors", function () {
    const { files, ...older } = SHARED;
    assert.deepStrictEqual(read({ format: "code-notes-map", version: 1, ...older }), { ...older, files: {} });
  });

  it("adds what is new, and replaces what is different only when asked", function () {
    const here = [{ id: "1", text: "mine", color: "yellow" }, { id: "2", text: "same", color: "yellow" }];
    const incoming = [{ id: "1", text: "theirs", color: "yellow" }, { id: "2", text: "same", color: "yellow" }, { id: "3", text: "new", color: "yellow" }];
    const kept = merge(here, incoming, noteKey, noteContent, false);
    assert.deepStrictEqual([kept.added, kept.different, kept.items.map(noteContent)], [1, 1, ["yellow\nmine", "yellow\nsame", "yellow\nnew"]]);
    assert.deepStrictEqual(merge(here, incoming, noteKey, noteContent, true).items.map(noteContent), ["yellow\ntheirs", "yellow\nsame", "yellow\nnew"]);
  });

  it("compares repeated names by their line", function () {
    assert.strictEqual(memberKey({ id: "a#0", color: "green", anchor: anchor, repeats: true }), memberKey({ id: "a#3", color: "green", anchor: anchor, repeats: true }));
    assert.strictEqual(memberKey({ id: "a#0", color: "green", anchor: anchor, repeats: false }), "a#0");
  });
});
