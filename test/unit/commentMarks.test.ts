import * as assert from "node:assert";
import { readCommentMarks } from "../../src/commentMarks";
import { buildMap, MapNode, MapSymbol, Range, Region } from "../../src/mapModel";

function textAt(text: string, { start, end }: Range): string {
  return text.split("\n").slice(start.line, end.line + 1).join("\n").slice(start.character, end.character);
}

/** Every mark as its kind and its text, in a list for each kind. */
function marks(text: string): string[] {
  const { headings, separators, colors, emphasis } = readCommentMarks("csharp", text);
  function describe({ style, range }: { style: string; range: Range }): string { return style + ": " + textAt(text, range); }
  return [
    ...headings.map(function toText({ name }) { return "heading: " + name; }),
    ...separators.map(function toText(range) { return "separator: " + textAt(text, range); }),
    ...colors.map(describe),
    ...emphasis.map(describe)
  ];
}

describe("marks in comments", function () {
  it("are headings, separators, and colors", function () {
    assert.deepStrictEqual(marks("// # Pricing\n  // ---\n// ! Not thread safe\n// ? Why\n  // * Done\r\n"), [
      "heading: Pricing", "separator: // ---", "red: // ! Not thread safe", "blue: // ? Why", "green: // * Done"
    ]);
  });

  it("need a space after the slashes and text after the mark", function () {
    assert.deepStrictEqual(marks("//# Pricing\n//---\n//! No\n//*p = 1;\n// #tag\n// #\n// !important\n// -- \n// ! \n// --- a"), []);
  });

  it("are only read in // comments", function () {
    assert.deepStrictEqual(marks("/// # Docs\n/* # Block **a** */\nvar a = \"// # Text\";\n#region # A\n#endregion"), []);
  });

  it("color a comment behind code, but don't make it a heading or a separator", function () {
    assert.deepStrictEqual(marks("a = 1; // ! Careful\nb = 2; // # No\nc = 3; // ---"), ["red: // ! Careful"]);
  });

  it("are bold, italic, and strikethrough", function () {
    assert.deepStrictEqual(marks("// A **bold word**, *one*, and ~~old~~.\n// ! **Never** call"), [
      "red: // ! **Never** call", "bold: **bold word**", "italic: *one*", "strikethrough: ~~old~~", "bold: **Never**"
    ]);
  });

  it("leave math, file patterns, and code alone", function () {
    assert.deepStrictEqual(marks("// 2 * 3 * 4 and a*b*c\n// *.cs and *.xsd, or **/*.cs and **/bin\n// Use `*a*` here\n// ~/a and ~/b\n// **open"), []);
  });

  it("don't show in the name of a heading", function () {
    assert.deepStrictEqual(readCommentMarks("csharp", "// # The **new** `*a*` way").headings[0].name, "The new `*a*` way");
  });

  it("are for C# only", function () {
    assert.deepStrictEqual(readCommentMarks("typescript", "// # Pricing").headings, []);
  });
});

describe("headings on the map", function () {
  function lines(start: number, end: number): Range {
    return { start: { line: start, character: 0 }, end: { line: end, character: 0 } };
  }

  function symbol(name: string, kind: string, start: number, end: number, children: MapSymbol[] = []): MapSymbol {
    return { name: name, detail: "", kind: kind, range: lines(start, end), nameRange: lines(start, start), children: children };
  }

  function outline(nodes: MapNode[], indent = ""): string[] {
    return nodes.flatMap(function toRows(node) { return [indent + node.symbol.name, ...outline(node.children, indent + "  ")]; });
  }

  function heading(name: string, line: number): Region {
    return { name: name, range: lines(line, line) };
  }

  const TYPE = symbol("Orders", "Class", 1, 30, [symbol("Load", "Method", 5, 10), symbol("Save", "Method", 20, 29)]);
  const HEADINGS = [heading("File", 0), heading("Reading", 3), heading("Step", 7), heading("Writing", 15), heading("Step", 25), heading("End", 40)];

  it("are in their place, inside the member around them", function () {
    assert.deepStrictEqual(outline(buildMap([TYPE], "position", "", [], HEADINGS)), ["File", "Orders", "  Reading", "  Load", "    Step", "  Writing", "  Save", "    Step", "End"]);
  });

  it("work together with regions, and with the filter", function () {
    assert.deepStrictEqual(outline(buildMap([TYPE], "position", "", [{ name: "Region", range: lines(12, 29) }], HEADINGS)), ["File", "Orders", "  Reading", "  Load", "    Step", "  Region", "    Writing", "    Save", "      Step", "End"]);
    assert.deepStrictEqual(outline(buildMap([TYPE], "position", "writ", [], HEADINGS)), ["Orders", "  Writing"]);
  });

  it("don't change the id of a member, and have their own", function () {
    function ids(nodes: MapNode[]): string[] {
      return nodes.flatMap(function toIds(node) { return [node.id, ...ids(node.children)]; });
    }
    const all = ids(buildMap([TYPE], "position", "", [], [...HEADINGS, heading("Reading", 4)]));
    assert.strictEqual(new Set(all).size, all.length);
    assert.deepStrictEqual(ids(buildMap([TYPE], "position", "")).filter(function isMissing(id) { return !all.includes(id); }), []);
  });
});
