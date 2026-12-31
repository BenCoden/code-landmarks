import * as assert from "node:assert";
import { readCSharpAttributes } from "../../src/csharpAttributes";

/** The text of each attribute. */
function attributesOf(text: string): string[] {
  const lines = text.split("\n");
  return readCSharpAttributes(text).map(function read({ start, end }) {
    if (start.line === end.line) {
      return lines[start.line].slice(start.character, end.character);
    }
    return [lines[start.line].slice(start.character), ...lines.slice(start.line + 1, end.line), lines[end.line].slice(0, end.character)].join("\n");
  });
}

describe("C# attributes", function () {
  it("are found on types, members, parameters, and enum values", function () {
    assert.deepStrictEqual(attributesOf("[ApiController]\n[Route(\"orders/[action]\")]\npublic class Orders\n{\n    [HttpGet, Authorize(Roles = \"A,B\")] public void Get([FromQuery] int id, [FromBody]Order order) { }\n}"),
      ["[ApiController]", "[Route(\"orders/[action]\")]", "[HttpGet, Authorize(Roles = \"A,B\")]", "[FromQuery]", "[FromBody]"]);
    assert.deepStrictEqual(attributesOf("enum State { [Description(\"Open; now\")] Open, [Obsolete] Closed }"), ["[Description(\"Open; now\")]", "[Obsolete]"]);
    assert.deepStrictEqual(attributesOf("int a; [Key] public int Id { get; [Hide] set; }"), ["[Key]", "[Hide]"]);
  });

  it("are found with a target, a long name, a type, and more lines", function () {
    assert.deepStrictEqual(attributesOf("using System;\n[assembly: AssemblyTitle(\"x\")]\n"), ["[assembly: AssemblyTitle(\"x\")]"]);
    assert.deepStrictEqual(attributesOf("[return: NotNull] [System.Obsolete] [Of<Order>] string Get();"), ["[return: NotNull]", "[System.Obsolete]", "[Of<Order>]"]);
    assert.deepStrictEqual(attributesOf("[Case(1,\n    new[] { 2, 3 })] // why ]\nvoid Test() { }"), ["[Case(1,\n    new[] { 2, 3 })]"]);
    assert.deepStrictEqual(attributesOf("#region Tests\n[Fact]\nvoid Test() { }\n#endregion\n#if DEBUG\n[Skip]\n#endif\nvoid Other() { }"), ["[Fact]", "[Skip]"]);
    assert.deepStrictEqual(attributesOf("var f = [Pure] (int x) => x;"), ["[Pure]"]);
  });

  it("are not indexes, lists, keys, or patterns", function () {
    const code = [
      "x[0] = items[i]; int[] a; string[,] b; Go(rows[row]);",
      "int[] c = [a, b]; Go([a], [b]); int[][] d = { [a], [b] }; Go([]); Go([1, 2]);",
      "var e = new Dictionary<string, int> { [\"a\"] = 1, [key] = 2, [Name(x)] = 3 };",
      "if (list is [first] and var x) { } var y = list switch { [a] when b => 1, [a, b] => 2, [\"x\"] or [_] => 3 };",
      "Go([var x] y);",
      "// [Fact] void Test()",
      "var s = \"; [Fact] void\"; var t = $\"{x[0]} [Fact] a\";"
    ];
    for (const line of code) {
      assert.deepStrictEqual(attributesOf(line), [], line);
    }
  });

  it("can be unfinished", function () {
    for (const text of ["[", "[Fact", "[Fact(", "[Fact(1", "[Fact]", "[Fact,", "[assembly:", "class A { [ }", "[Of<"]) {
      assert.deepStrictEqual(attributesOf(text), [], text);
    }
  });
});
