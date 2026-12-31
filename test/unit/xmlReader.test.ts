import * as assert from "node:assert";
import { addComments, shortComment } from "../../src/comments";
import { MapSymbol } from "../../src/mapModel";
import { lineStarts, positionAt } from "../../src/positionReader";
import { readXml, readXmlSymbols, XmlElement } from "../../src/xmlReader";

/** One line for each element, indented like the elements, with its comment. */
function rows(text: string): string[] {
  function describe(indent: string, { name, comment, children }: XmlElement): string[] {
    const row = indent + name + (comment ? ": " + comment.replace(/\n/g, "|") : "");
    return [row, ...children.flatMap(describe.bind(null, indent + " "))];
  }
  return readXml(text).flatMap(describe.bind(null, ""));
}

describe("XML elements", function () {
  it("reads nested elements, and skips what is not an element", function () {
    assert.deepStrictEqual(rows("<?xml version=\"1.0\"?>\n<!DOCTYPE a [<!ENTITY b \"<c>\">]>\n<a>\n  <b x=\"1 > 0\" /><![CDATA[<no>]]>text\n  <c><d></d></c>\n</a>"), ["a", " b", " c", "  d"]);
  });

  it("reads XML that is still being typed", function () {
    assert.deepStrictEqual(rows("<a>\n  <b name=\"x\n  <c>\n</a>\n<d"), ["a", " b", "  c", "d"]);
    assert.deepStrictEqual(rows("</a><b/><!-- open"), ["b: open"]);
  });

  it("gives each element its place in the text", function () {
    const text = "<a>\r\n  <b />\r\n</a>\r\n";
    const [a] = readXmlSymbols(text);
    assert.deepStrictEqual(a.range, { start: { line: 0, character: 0 }, end: { line: 2, character: 4 } });
    assert.deepStrictEqual(a.children[0].range, { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } });
  });

  it("finds the position of any place in the text", function () {
    const starts = lineStarts("a\n\nbc\n");
    assert.deepStrictEqual([0, 1, 2, 3, 5, 6].map(function at(offset) { const { line, character } = positionAt(starts, offset); return [line, character]; }), [[0, 0], [0, 1], [1, 0], [2, 0], [2, 2], [3, 0]]);
  });

  it("reads a large file quickly", function () {
    const text = "<root>\n" + "  <!-- An item. -->\n  <item name=\"x\"><value>1</value></item>\n".repeat(20000) + "</root>";
    const start = Date.now();
    const symbols = readXmlSymbols(text);
    addComments("xml", text, symbols);
    assert.strictEqual(symbols[0].children[19999].comment, "An item.");
    assert.ok(Date.now() - start < 3000, `Took ${Date.now() - start} ms`);
  });
});

describe("XML comments", function () {
  it("belong to the element below them", function () {
    assert.deepStrictEqual(rows("<a>\n  <!-- First -->\n  <!-- Second -->\n  <b/>\n  <c/>\n</a>"), ["a", " b: First|Second", " c"]);
  });

  it("belong to the element before them on the same line", function () {
    assert.deepStrictEqual(rows("<a> <!-- Outer -->\n  <b/> <!-- For b -->\n  <c>1</c><!-- For c -->\n  <d/>\n</a>"), ["a: Outer", " b: For b", " c: For c", " d"]);
  });

  it("belong to the element after them on the same line", function () {
    assert.deepStrictEqual(rows("<a><b/><!-- For c --><c/></a>"), ["a", " b", " c: For c"]);
  });

  it("are left out when an empty line, text, or an end tag is below them", function () {
    assert.deepStrictEqual(rows("<!-- File -->\n\n<a>\n  <b>\n    <!-- Last -->\n  </b>\n  <!-- Text -->\n  words\n  <c/>\n</a>"), ["a", " b", " c"]);
  });

  it("are left out when they are XML that is turned off, or a line", function () {
    assert.deepStrictEqual(rows("<a>\n  <!-- <b/> -->\n  <!-- ======= -->\n  <c/>\n</a>"), ["a", " c"]);
  });

  it("keep their lines without the shared indentation", function () {
    assert.deepStrictEqual(rows("<!--\n    One\n      Two\n-->\n<a/>"), ["a: One|  Two"]);
  });
});

describe("xs:documentation", function () {
  it("belongs to the element or type around it", function () {
    const text = `<xs:schema>
  <!-- An order. -->
  <xs:complexType name="Order">
    <xs:annotation>
      <xs:documentation>Has at least one line &amp; a <b>total</b>.</xs:documentation>
    </xs:annotation>
    <xs:element name="Total"><xs:annotation><xs:documentation>With tax.</xs:documentation></xs:annotation></xs:element>
  </xs:complexType>
</xs:schema>`;
    assert.deepStrictEqual(rows(text).filter(function hasComment(row) { return row.includes(": "); }), [
      " xs:complexType: An order.|Has at least one line & a total.",
      "  xs:element: With tax."
    ]);
  });

  it("is only text elsewhere", function () {
    assert.deepStrictEqual(rows("<a><documentation>Text</documentation></a>"), ["a", " documentation"]);
  });
});

describe("comments on the map", function () {
  function comments(language: string, text: string, symbols: MapSymbol[]): (string | undefined)[] {
    addComments(language, text, symbols);
    return symbols.map(function commentOf(symbol) { return symbol.comment; });
  }

  function member(text: string, name: string): MapSymbol {
    const starts = lineStarts(text);
    const range = { start: positionAt(starts, text.indexOf(name)), end: positionAt(starts, text.indexOf(name) + name.length) };
    return { name: name, detail: "", kind: "Method", range: range, nameRange: range, children: [] };
  }

  it("shows the summary of a C# member, without the rest", function () {
    const text = `class Orders
{
    /// <summary>
    /// Adds the <see cref="Tax"/> to
    /// the total.
    /// </summary>
    /// <param name="rate">From 0 to 1.</param>
    [Pure]
    decimal AddTax(decimal rate) => 0;

    /// <inheritdoc/>
    void Save() { }

    // Not documentation.
    void Send() { }
}`;
    const found = comments("csharp", text, ["AddTax", "Save", "Send"].map(function find(name) { return member(text, name); }));
    assert.deepStrictEqual(found.map(function short(comment) { return shortComment(comment ?? ""); }), ["Adds the Tax to the total.", "", ""]);
  });

  it("reads nothing in other languages", function () {
    assert.deepStrictEqual(comments("typescript", "/** Text */\nfunction a() {}", [member("/** Text */\nfunction a() {}", "a()")]), [undefined]);
  });

  it("shortens a long comment to one line", function () {
    assert.strictEqual(shortComment(" One\n  two "), "One two");
    const long = shortComment("word ".repeat(50));
    assert.ok(long.length <= 101 && long.endsWith("word\u2026"), long);
  });
});
