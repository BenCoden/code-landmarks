import * as assert from "node:assert";
import { buildMap, MapNode, MapSymbol } from "../../src/mapModel";
import { matchMembers, MemberMark, shiftMember } from "../../src/memberMarks";

function method(name: string, line: number, detail = "()"): MapSymbol {
  const range = { start: { line: line, character: 4 }, end: { line: line + 2, character: 1 } };
  return { name: name, detail: detail, kind: "Method", range: range, nameRange: range, children: [] };
}

function nodes(...symbols: MapSymbol[]): MapNode[] {
  return buildMap(symbols, "position", "");
}

function marksFor(name: string, from: MapNode[]): MemberMark[] {
  const node = from.find(function matches(n) { return n.symbol.name === name; });
  const marks: MemberMark[] = [{ id: node!.id }];
  matchMembers(marks, from);
  return marks;
}

function nameOf(mark: MemberMark): string | undefined {
  return mark.node?.symbol.name;
}

describe("memberMarks", function () {
  it("follows a member that moves to another line", function () {
    const marks = marksFor("Submit", nodes(method("Submit", 5)));
    assert.strictEqual(matchMembers(marks, nodes(method("Cancel", 5), method("Submit", 20))), false);
    assert.strictEqual(marks[0].node?.symbol.range.start.line, 20);
  });

  it("follows a renamed member and one whose parameters changed", function () {
    const marks = marksFor("Submit", nodes(method("Submit", 5)));
    assert.strictEqual(matchMembers(marks, nodes(method("Send", 5))), true);
    assert.strictEqual(marks[0].node?.symbol.name, "Send");
    assert.strictEqual(matchMembers(marks, nodes(method("Send", 5, "(int)"))), true);
    assert.strictEqual(marks[0].node?.symbol.detail, "(int)");
  });

  it("follows a rename below an edit that has not been scanned yet", function () {
    const marks = marksFor("Submit", nodes(method("Submit", 5)));
    shiftMember(marks[0], { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, text: "\n\n" });
    matchMembers(marks, nodes(method("Cancel", 5), method("Send", 7)));
    assert.strictEqual(marks[0].node?.symbol.name, "Send");
  });

  it("does not move the color to the next member when its own is deleted", function () {
    const marks = marksFor("Submit", nodes(method("Submit", 5), method("Cancel", 8)));
    shiftMember(marks[0], { range: { start: { line: 5, character: 0 }, end: { line: 8, character: 0 } }, text: "" });
    matchMembers(marks, nodes(method("Cancel", 5)));
    assert.deepStrictEqual(marks.map(nameOf), [undefined]);
    matchMembers(marks, nodes(method("Submit", 5), method("Cancel", 8)));
    assert.deepStrictEqual(marks.map(nameOf), ["Submit"]);
  });

  it("stays on the same one of several members with the same name", function () {
    const before = nodes(method("Property", 5), method("Property", 8), method("Property", 11));
    const marks: MemberMark[] = [{ id: before[0].id }, { id: before[1].id }];
    matchMembers(marks, before);
    for (const mark of marks) {
      shiftMember(mark, { range: { start: { line: 4, character: 0 }, end: { line: 4, character: 0 } }, text: "\n\n\n" });
    }
    const after = nodes(method("Property", 5), method("Property", 8), method("Property", 11), method("Property", 14));
    assert.strictEqual(matchMembers(marks, after), true);
    assert.deepStrictEqual(marks.map(function idOf(mark) { return mark.id; }), [after[1].id, after[2].id]);
    assert.deepStrictEqual(marks.map(function lineOf(mark) { return mark.node?.symbol.range.start.line; }), [8, 11]);
  });

  it("does not pass to the next member with the same name when its own is deleted", function () {
    const before = nodes(method("Property", 5), method("Property", 8));
    const marks: MemberMark[] = [{ id: before[0].id }];
    matchMembers(marks, before);
    shiftMember(marks[0], { range: { start: { line: 5, character: 0 }, end: { line: 8, character: 0 } }, text: "" });
    matchMembers(marks, nodes(method("Property", 5)));
    assert.deepStrictEqual(marks.map(nameOf), [undefined]);
    marks[0].nameAt = { line: 5, character: 4 };
    matchMembers(marks, before);
    assert.strictEqual(marks[0].node?.symbol.range.start.line, 5);
  });

  it("is removed with its member when the deletion starts at the name", function () {
    const before = nodes(method("Property", 5), method("Property", 8));
    const marks: MemberMark[] = [{ id: before[0].id }];
    matchMembers(marks, before);
    shiftMember(marks[0], { range: { start: { line: 5, character: 4 }, end: { line: 8, character: 4 } }, text: "" });
    matchMembers(marks, nodes(method("Property", 5)));
    assert.strictEqual(marks[0].node, undefined);
  });

  it("does not take over a member that has its own color", function () {
    const before = nodes(method("Submit", 5), method("Cancel", 8));
    const marks = [...marksFor("Submit", before), ...marksFor("Cancel", before)];
    matchMembers(marks, nodes(method("Cancel", 5)));
    assert.strictEqual(marks[0].node, undefined);
    assert.strictEqual(marks[1].node?.symbol.name, "Cancel");
  });

  it("keeps marks on the same member together when it is renamed", function () {
    const before = nodes(method("Submit", 5));
    const marks = [...marksFor("Submit", before), ...marksFor("Submit", before)];
    matchMembers(marks, nodes(method("Send", 5)));
    assert.deepStrictEqual(marks.map(nameOf), ["Send", "Send"]);
  });
});
