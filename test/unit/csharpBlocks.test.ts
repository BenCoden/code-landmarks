import * as assert from "node:assert";
import { readCSharpBlockEnds } from "../../src/csharpBlocks";

/** The label of a block with this in front of its brace. Undefined when it has none. */
function labelOf(header: string, before = ""): string | undefined {
  return readCSharpBlockEnds(before + header + "\n{\n\n}", 0)[0]?.label;
}

describe("labels of closing braces", function () {
  it("name types and members", function () {
    const cases: Array<[string, string]> = [
      ["public sealed class Orders : List<Order>, IOrders", "class Orders"],
      ["class Map<TKey, TValue> where TKey : class, new()", "class Map<TKey,TValue>"],
      ["public record struct Point(int X, int Y)", "record struct Point"],
      ["namespace Shop.Orders", "namespace Shop.Orders"],
      ["public enum State : byte", "enum State"],
      ["[HttpGet(\"{id}\")]\n[Authorize]\npublic async Task<Order?> Get([FromRoute] int id = 5, string? name = null)", "Get"],
      ["T Find<T>(Func<T, bool> test) where T : new()", "Find<T>"],
      ["public Orders(int id) : base(id)", "Orders"],
      ["~Orders()", "~Orders"],
      ["public static Money operator +(Money a, Money b)", "operator +"],
      ["public static implicit operator int(Money a)", "operator int"],
      ["void IOrders.Submit()", "IOrders.Submit"],
      ["public new string ToString()", "ToString"],
      ["(int, int) Split()", "Split"],
      ["public required Dictionary<int, string> Names", "Names"],
      ["public int this[int index]", "this"],
      ["public event EventHandler Changed", "Changed"],
      ["private set", "set"]
    ];
    for (const [header, label] of cases) {
      assert.strictEqual(labelOf(header, "using System;\n"), label, header);
    }
  });

  it("show statements with their condition", function () {
    const cases = ["if (order is null)", "else if (a && (b || c))", "else", "for (int i = 0; i < 3; i++)", "foreach (var line in order.Lines)", "await foreach (var line in Read())",
      "while (true)", "switch (kind)", "try", "catch", "catch (IOException error) when (error.HResult == 5)", "finally", "using (var file = Open(\"a b; {\"))", "lock (key)", "case State.Open:"];
    for (const header of cases) {
      assert.strictEqual(labelOf(header, "Run(); "), header);
    }
    assert.strictEqual(labelOf("if (a // why (\n    && b)"), "if (a && b)");
    assert.strictEqual(labelOf("if (" + "a".repeat(80) + ")")?.length, 60);
  });

  it("leave out lambdas, values, and bare blocks", function () {
    for (const header of ["", "x => ", "Run(x =>", "Run(async () =>", "var a = new Order", "return new Order()", "Run(new Order()", "Run(new List<Dictionary<int, string>>()", "new Order", "int[] a =",
      "return kind switch", "var b = a with", "if (a is Order", "if (a) return new Order", "using var a = new Order", "delegate (int a)", "total +="]) {
      assert.strictEqual(labelOf(header, "Run(); "), undefined, header);
    }
  });

  it("are only for long blocks, and for one block on a line", function () {
    const text = "class A\n{\n    void B()\n    {\n        Run();\n        Run();\n    }\n    void C() { Run(); }\n}\n";
    assert.deepStrictEqual(readCSharpBlockEnds(text, 1), [{ line: 6, character: 5, label: "B" }, { line: 8, character: 1, label: "class A" }]);
    assert.deepStrictEqual(readCSharpBlockEnds(text, 2).map(function line(end) { return end.line; }), [8]);
    assert.deepStrictEqual(readCSharpBlockEnds(text, 6), []);
    assert.deepStrictEqual(readCSharpBlockEnds("class A {\n void B() {\n\n } }", 0), [{ line: 3, character: 4, label: "class A" }]);
  });

  it("are not added when the line goes on", function () {
    assert.deepStrictEqual(readCSharpBlockEnds("do\n{\n\n} while (a);\nif (a)\n{\n\n} // if\ntry {\n\n} catch {\n\n}", 0), [{ line: 12, character: 1, label: "catch" }]);
  });

  it("cope with braces in text and with unfinished code", function () {
    assert.deepStrictEqual(readCSharpBlockEnds("void A()\r\n{\r\n    var s = \"}\"; // }\r\n}  \r\n", 0), [{ line: 3, character: 1, label: "A" }]);
    assert.deepStrictEqual(readCSharpBlockEnds("}\n}\nclass A\n{\n\n}\n{", 0).length, 1);
  });
});
