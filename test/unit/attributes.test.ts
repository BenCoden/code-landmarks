import * as assert from "node:assert";
import { addAttributes, readAttributes, summarize, textOf } from "../../src/attributes";
import { buildMap, MapNode, MapSymbol } from "../../src/mapModel";

function read(text: string): string[] {
  return readAttributes(text, 0).map(textOf);
}

const FILE = [
  "<Theme>",
  "  <Control name=\"TextBox\">",
  "    <Property name=\"Width\" value=\"100\" />",
  "    <Property value='24' name='Height'/>",
  "  </Control>",
  "</Theme>"
];

function element(name: string, line: number, character: number, children: MapSymbol[] = []): MapSymbol {
  const range = { start: { line: line, character: character }, end: { line: line, character: 60 } };
  return { name: name, detail: "", kind: "Field", range: range, nameRange: range, children: children };
}

function symbols(): MapSymbol[] {
  return [element("Theme", 0, 0, [element("Control", 1, 2, [element("Property", 2, 4), element("Property", 3, 4)])])];
}

function outline(nodes: MapNode[]): string[] {
  const rows: string[] = [];
  for (const node of nodes) {
    rows.push((node.symbol.name + " " + summarize(node.symbol.attributes ?? [])).trim(), ...outline(node.children));
  }
  return rows;
}

function ids(nodes: MapNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(node.id, ...ids(node.children));
  }
  return result;
}

describe("XML attributes", function () {
  it("reads both quote styles, several lines, and characters that end a tag", function () {
    assert.deepStrictEqual(read("<a one=\"1\" x:two = 'say \"2\" > /'\r\n\tthree=\"3\r\n   4\"/><b no=\"1\"/>"), ["one=\"1\"", "x:two='say \"2\" > /'", "three=\"3 4\""]);
    assert.deepStrictEqual(read("<a one=\"\">text=\"no\"</a>"), ["one=\"\""]);
  });

  it("reads nothing from elements without attributes and from other markup", function () {
    for (const text of ["<a>", "<a/>", "<a", "<a >b=\"1\"</a>", "<?xml version=\"1.0\"?>", "<!-- a=\"1\" -->", "a=\"1\"", ""]) {
      assert.deepStrictEqual(read(text), [], text);
    }
  });

  it("reads XML that is not finished", function () {
    assert.deepStrictEqual(read("<a one=\"1\" two=\"half\n<b three=\"3\"/>"), ["one=\"1\"", "two=\"half"]);
    assert.deepStrictEqual(read("<a one= two"), ["one=two"]);
    assert.deepStrictEqual(read("<a one=\n<b/>"), ["one"]);
    assert.deepStrictEqual(read("<a one=1 checked>"), ["one=1", "checked"]);
  });

  it("puts name, id, and key first, and shortens very long lists", function () {
    assert.strictEqual(summarize(readAttributes("<a type=\"t\" key=\"k\" x:Name=\"n\" id=\"i\" b=\"b\">", 0)), "x:Name=\"n\" id=\"i\" key=\"k\" type=\"t\" b=\"b\"");
    assert.strictEqual(summarize([{ name: "a", text: "x".repeat(500) }]).length, 301);
  });

  it("adds attributes to every element, with any line ending", function () {
    for (const ending of ["\n", "\r\n"]) {
      const found = symbols();
      addAttributes("xml", FILE.join(ending), found);
      assert.deepStrictEqual(outline(buildMap(found, "position", "")), [
        "Theme", "Control name=\"TextBox\"", "Property name=\"Width\" value=\"100\"", "Property name='Height' value='24'"
      ]);
    }
  });

  it("does not change ids, or files in other languages", function () {
    const found = symbols();
    addAttributes("typescript", FILE.join("\n"), found);
    assert.strictEqual(found[0].attributes, undefined);
    const before = ids(buildMap(found, "position", ""));
    addAttributes("xml", FILE.join("\n"), found);
    assert.deepStrictEqual(ids(buildMap(found, "position", "")), before);
  });

  it("filters by attribute name and value", function () {
    const found = symbols();
    addAttributes("xml", FILE.join("\n"), found);
    assert.deepStrictEqual(outline(buildMap(found, "position", "height")), ["Theme", "Control name=\"TextBox\"", "Property name='Height' value='24'"]);
    assert.strictEqual(outline(buildMap(found, "position", "VALUE=")).length, 4);
    assert.deepStrictEqual(outline(buildMap(found, "position", "missing")), []);
  });
});
