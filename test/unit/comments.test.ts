import * as assert from "node:assert";
import { readFileSync } from "node:fs";
import { readComments } from "../../src/comments";
import { readDoc } from "../../src/csharpDoc";
import { memberTooltip } from "../../src/memberTooltip";
import { MapSymbol } from "../../src/mapModel";

const FILE = readFileSync("test/fixture/Comments.cs", "utf8").replaceAll("\r\n", "\n");

/** A symbol from the first line with its name to the line that ends it. */
function symbol(text: string, kind: string, name: string, end = name, children: MapSymbol[] = []): MapSymbol {
  const start = text.indexOf(name);
  const last = text.indexOf(end, start) + end.length;
  const range = { start: positionAt(text, start), end: positionAt(text, last) };
  return { name: name, detail: "", kind: kind, range: range, nameRange: { start: range.start, end: positionAt(text, start + name.length) }, children: children };
}

function positionAt(text: string, offset: number): { line: number; character: number } {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines[lines.length - 1].length };
}

function inline(text: string, member: MapSymbol): string[] {
  return readComments("csharp", text, member).inline.map(function describe({ line, lines }) { return line + 1 + " " + lines.join("|"); });
}

function sections(xml: string): string[] {
  return readDoc(xml).map(function describe({ label, name, parts }) {
    return [label, name, parts.map(function textOf({ style, text }) {
      return style === "break" ? "|" : style === "text" ? text.replace(/\s+/g, " ") : `[${text}]`;
    }).join("").trim()].filter(Boolean).join(" ");
  });
}

function docs(text: string, member: MapSymbol): string {
  return memberTooltip([], { sections: readComments("csharp", text, member).sections, inline: [] });
}

const FIELD = symbol(FILE, "Field", "highest", "5;");
const TOTAL = symbol(FILE, "Method", "Total(Order", "rounds up\n    }");
const TEXT = symbol(FILE, "Method", "ToString", "\"\";");
const TAX = symbol(FILE, "Method", "AddTax(int", "net;");
const TOTALS = symbol(FILE, "Class", "Totals", "\n}", [FIELD, TOTAL, TEXT, TAX]);
const NEW = symbol(FILE, "EnumMember", "New");
const SENT = symbol(FILE, "EnumMember", "Sent");
const STATUS = symbol(FILE, "Enum", "Status", "\n}", [NEW, SENT, symbol(FILE, "EnumMember", "Gone")]);

describe("comments of a C# member", function () {
  it("finds what is before, in, and behind a member", function () {
    assert.deepStrictEqual(inline(FILE, TOTAL), ["28 Slow for large orders.|Keep it simple.", "32 The discount comes first,|as on the invoice.", "35 a|block", "38 rounds up"]);
    assert.deepStrictEqual(inline(FILE, FIELD), ["19 in cents"]);
    assert.deepStrictEqual(inline(FILE, TAX), []);
    assert.deepStrictEqual(inline(FILE, NEW), ["50 the default"]);
    assert.deepStrictEqual(inline(FILE, SENT), []);
  });

  it("leaves the comments of members out of a type", function () {
    assert.deepStrictEqual(inline(FILE, TOTALS), ["13 one per customer", "15 Helpers below."]);
    assert.deepStrictEqual(inline(FILE, STATUS), []);
  });

  it("finds documentation, also with attributes and code in strings in between", function () {
    assert.match(docs(FILE, TOTALS), /^Adds up orders/);
    assert.match(docs(FILE, FIELD), /^The highest total&#44; such as `1 < 2`/);
    assert.match(docs(FILE, TEXT), /^The comment is inherited/);
    assert.strictEqual(docs(FILE, TAX), "");
    assert.strictEqual(docs(FILE, NEW), "Just made&#46;");
    assert.strictEqual(docs(FILE, SENT), "On its way&#46;");
  });

  it("stops at a region, and at an empty line below a comment", function () {
    const text = "// License\n\n#region A\n// Old\n\n/** <summary>Both\n * lines</summary> */\n// Near\nclass A { }";
    assert.deepStrictEqual(inline(text, symbol(text, "Class", "A { }")), ["8 Near"]);
    assert.strictEqual(docs(text, symbol(text, "Class", "A { }")), "Both lines");
  });

  it("reads Windows line endings the same", function () {
    assert.deepStrictEqual(readComments("csharp", FILE.replaceAll("\n", "\r\n"), TOTAL), readComments("csharp", FILE, TOTAL));
  });

  it("is empty for other languages", function () {
    assert.deepStrictEqual(readComments("typescript", "// x\nclass A { }", symbol("// x\nclass A { }", "Class", "A")), { sections: [], inline: [] });
  });
});

describe("C# documentation text", function () {
  it("puts sections in a fixed order", function () {
    assert.deepStrictEqual(sections("<returns>r</returns><param name=\"b\">p</param><exception cref=\"T:E\"/><remarks>m</remarks><summary>s</summary><typeparam name='T'>t</typeparam>"),
      ["s", "Type parameter T t", "Parameter b p", "Returns r", "Throws E", "Remarks m"]);
  });

  it("replaces tags with text", function () {
    assert.deepStrictEqual(sections("<summary>A <see cref=\"M:List{T}\"/> or <see langword=\"null\"></see>, <see cref=\"X\">this</see>.<br/>B<para>C</para> <paramref name=\"p\"/> &amp; <c>x</c></summary>"),
      ["A [List<T>] or [null], this.|B||C|| [p] & [x]"]);
    assert.deepStrictEqual(sections("<list type=\"bullet\"><item><term>a</term><description>b</description></item></list>"), ["||\u2022 a: b|"]);
    assert.deepStrictEqual(sections("<example><code>\nvar a = 1;\n</code></example>"), ["Example [\nvar a = 1;\n]"]);
  });

  it("keeps the text when the XML is wrong", function () {
    assert.deepStrictEqual(sections("Only text, with a < b & List<int>"), ["Only text, with a < b & List<int>"]);
    assert.deepStrictEqual(sections("<summary>Not closed <c>x\n<param name=\"a\">First</returns>"), ["Not closed [x\n]", "Parameter a First"]);
  });

  it("says where a comment is inherited from", function () {
    assert.deepStrictEqual(sections("<inheritdoc cref=\"Base.Run\"/>"), ["The comment is inherited from [Base.Run]"]);
  });
});

describe("pop-up of a member", function () {
  it("shows the first comments and how many more there are", function () {
    const comments = Array.from({ length: 12 }, function make(_, i) { return { line: i, lines: ["c" + i] }; });
    const text = memberTooltip(["Method A\nLine 1", "note"], { sections: [], inline: comments });
    assert.match(text, /^Method A {2}\nLine 1\n\nnote\n\n---\n\n\*\*Line 1\*\*: c0 {2}\n[^]*\*\*Line 10\*\*: c9 {2}\nand 2 more$/);
  });

  it("shows signs as text only", function () {
    const bad = "![x](https://example.com/a.png) [run](command:x) <img src=a> www.example.com";
    const text = memberTooltip([bad], { sections: readDoc(bad), inline: [{ line: 0, lines: [bad] }] });
    assert.doesNotMatch(text.replaceAll("\n\n---\n\n", "").replace("**Line 1**: ", ""), /[^\w\s&#;]/);
  });

  it("keeps backticks inside code", function () {
    assert.strictEqual(memberTooltip([], { sections: readDoc("<c>a `b`</c>"), inline: [] }), "`` a `b` ``");
  });
});
