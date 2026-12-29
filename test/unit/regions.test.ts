import * as assert from "node:assert";
import { buildMap, findNodeAt, MapNode, MapSymbol, SortOrder } from "../../src/mapModel";
import { readRegions } from "../../src/regions";

/** Each region as "name start-end", with line numbers from 0. */
function regionsOf(...lines: string[]): string[] {
  return readRegions("csharp", lines.join("\n")).map(function describe(region) {
    return region.name + " " + region.range.start.line + "-" + region.range.end.line;
  });
}

function symbol(kind: string, name: string, start: number, end: number, children: MapSymbol[] = []): MapSymbol {
  const range = { start: { line: start, character: 0 }, end: { line: end, character: 80 } };
  return { name: name, detail: "", kind: kind, range: range, nameRange: range, children: children };
}

const FILE = [
  "#region Types",               // 0
  "class Orders",                // 1
  "{",
  "    int first;",              // 3
  "    #region Pricing",         // 4
  "    void Total()",            // 5
  "    {",
  "        #region Steps",       // 7
  "        #endregion",
  "    }",
  "    #region Tax",             // 10
  "    void Rate() { }",         // 11
  "    #endregion",
  "    void Add() { }",          // 13
  "    #endregion",              // 14
  "    void Add() { }",          // 15
  "}",
  "#endregion",                  // 17
  "class Other { }"              // 18
].join("\n");

const SYMBOLS = [
  symbol("Class", "Orders", 1, 16, [
    symbol("Field", "first", 3, 3),
    symbol("Method", "Total", 5, 9),
    symbol("Method", "Rate", 11, 11),
    symbol("Method", "Add", 13, 13),
    symbol("Method", "Add", 15, 15)
  ]),
  symbol("Class", "Other", 18, 18)
];

function outline(nodes: MapNode[], indent = ""): string[] {
  const rows: string[] = [];
  for (const node of nodes) {
    rows.push(indent + node.symbol.name, ...outline(node.children, indent + " "));
  }
  return rows;
}

function ids(nodes: MapNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(...node.symbol.kind === "Region" ? [] : [node.id], ...ids(node.children));
  }
  return result.sort();
}

function map(order: SortOrder = "position", filter = "", text = FILE): MapNode[] {
  return buildMap(SYMBOLS, order, filter, readRegions("csharp", text));
}

describe("C# regions", function () {
  it("reads names, nesting, and spacing", function () {
    assert.deepStrictEqual(regionsOf("#region A", "  # region  B c ", "#endregion", "#endregion // A"), ["A 0-3", "B c 1-2"]);
    assert.deepStrictEqual(readRegions("csharp", "a\r\n  #region A\r\n#endregion\r\n")[0].range, { start: { line: 1, character: 2 }, end: { line: 2, character: 10 } });
  });

  it("handles missing names and ends", function () {
    assert.deepStrictEqual(regionsOf("#region", "#endregion", "#endregion", "#region Open", "x", ""), ["Unnamed region 0-1", "Open 3-5"]);
  });

  it("ignores regions in comments and strings", function () {
    assert.deepStrictEqual(regionsOf("/*", "#region A", "*/", "// #region B", "/// it's", "#region Yes", "#endregion"), ["Yes 5-6"]);
    assert.deepStrictEqual(regionsOf('var a = @"', "#region A", '"" ";', 'var b = $@"', "#region B", '";', 'var c = $$"""', '#region C ""', '""";', "#region Yes"), ["Yes 9-9"]);
  });

  it("is not confused by quotes and comment marks", function () {
    assert.deepStrictEqual(regionsOf("#region Don't \"stop\" /* here", 'var a = "/*" + \'"\' + "\\"/*" + $"{f("/*")} {{" + @"c:\\";', "#endregion"), ["Don't \"stop\" /* here 0-2"]);
  });

  it("reads other languages without regions", function () {
    assert.deepStrictEqual(readRegions("typescript", "#region A"), []);
  });
});

describe("map with regions", function () {
  it("puts members under their regions and leaves out regions inside methods", function () {
    assert.deepStrictEqual(outline(map()), [
      "Types", " Orders", "  first", "  Pricing", "   Total", "   Tax", "    Rate", "   Add", "  Add", "Other"
    ]);
  });

  it("does not change the ids of members", function () {
    assert.deepStrictEqual(ids(map()), ids(buildMap(SYMBOLS, "position", "")));
    assert.deepStrictEqual(ids(map("name")), ids(map()));
  });

  it("sorts inside each region", function () {
    assert.deepStrictEqual(outline(map("name")[1].children[0].children), ["Add", "first", "Pricing", " Add", " Tax", "  Rate", " Total"]);
  });

  it("filters by the name of a region or a member", function () {
    assert.deepStrictEqual(outline(map("position", "tax")), ["Types", " Orders", "  Pricing", "   Tax", "    Rate"]);
    assert.deepStrictEqual(outline(map("position", "total")), ["Types", " Orders", "  Pricing", "   Total"]);
  });

  it("finds the member at a position, or the region around it", function () {
    function at(line: number, nodes = map()): string | undefined { return findNodeAt(nodes, { line: line, character: 8 })?.symbol.name; }
    assert.deepStrictEqual([4, 7, 10, 11, 14, 15, 0].map(function find(line) { return at(line); }), ["Pricing", "Total", "Tax", "Rate", "Pricing", "Add", "Types"]);
  });

  it("copes with regions that cross members", function () {
    const lines = FILE.split("\n").map(function keep(line) { return line.includes("region") ? "" : line; });
    lines[4] = "#region Crossing";
    lines[6] = "#endregion";
    lines[8] = "#region Starts inside";
    lines[14] = "#endregion";
    const crossing = map("position", "", lines.join("\n"));
    assert.deepStrictEqual(outline(crossing), ["Orders", " first", " Crossing", "  Total", " Rate", " Add", " Add", "Other"]);
    assert.strictEqual(findNodeAt(crossing, { line: 9, character: 0 })?.symbol.name, "Total");
    lines[8] = "";
    lines[14] = "#region Open";
    assert.deepStrictEqual(outline(map("position", "", lines.join("\n"))).slice(4), [" Rate", " Add", " Open", "  Add", "Other"]);
  });
});
