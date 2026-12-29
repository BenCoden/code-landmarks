import * as assert from "node:assert";
import { buildMap, findNodeAt, MapNode, MapSymbol, SortOrder, splitName } from "../../src/mapModel";

function symbol(kind: string, name: string, start: number, end: number, children: MapSymbol[] = []): MapSymbol {
  const range = { start: { line: start, character: 0 }, end: { line: end, character: 10 } };
  return { name: name, detail: "", kind: kind, range: range, nameRange: range, children: children };
}

const service = symbol("Class", "OrderService", 0, 30, [
  symbol("Method", "Submit", 20, 25, [symbol("Variable", "total", 21, 21), symbol("Function", "Local", 22, 23)]),
  symbol("Field", "_repository", 2, 2),
  symbol("Method", "CalculateTotal", 10, 15),
  symbol("Method", "Submit", 26, 29)
]);

function names(nodes: MapNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(node.symbol.name, ...names(node.children));
  }
  return result;
}

function map(order: SortOrder, filter = ""): MapNode[] {
  return buildMap([service], order, filter);
}

describe("mapModel", function () {
  it("separates the name from the signature the C# extension adds", function () {
    assert.deepStrictEqual(splitName("Total(Order) : decimal", "Total(Order) : decimal"), { name: "Total", detail: "(Order) : decimal" });
    assert.deepStrictEqual(splitName("Rate : decimal", "Rate : decimal"), { name: "Rate", detail: ": decimal" });
    assert.deepStrictEqual(splitName("operator +(A, B) : A", ""), { name: "operator +", detail: "(A, B) : A" });
    assert.deepStrictEqual(splitName("Cache<TKey>", "Cache<TKey>"), { name: "Cache<TKey>", detail: "" });
    assert.deepStrictEqual(splitName("saved", "number"), { name: "saved", detail: "number" });
  });

  it("lists members in file order and leaves out local variables", function () {
    assert.deepStrictEqual(names(map("position")), ["OrderService", "_repository", "CalculateTotal", "Submit", "Local", "Submit"]);
  });

  it("sorts by name and by kind", function () {
    assert.deepStrictEqual(map("name")[0].children.map(nameOf), ["_repository", "CalculateTotal", "Submit", "Submit"]);
    assert.deepStrictEqual(map("kind")[0].children.map(kindOf), ["Field", "Method", "Method", "Method"]);
  });

  it("gives overloads ids that stay the same in every sort order", function () {
    function ids(order: SortOrder): string[] { return map(order)[0].children.map(idOf).sort(); }
    assert.strictEqual(new Set(ids("position")).size, 4);
    assert.deepStrictEqual(ids("name"), ids("position"));
  });

  it("filters by part of a name and keeps the types around a match", function () {
    assert.deepStrictEqual(names(map("position", " calc ")), ["OrderService", "CalculateTotal"]);
    assert.deepStrictEqual(names(map("position", "missing")), []);
  });

  it("keeps every member of a type whose own name matches", function () {
    assert.strictEqual(names(map("position", "orderservice")).length, 6);
  });

  it("finds the innermost member at a position", function () {
    const nodes = map("name");
    assert.strictEqual(findNodeAt(nodes, { line: 22, character: 3 })?.symbol.name, "Local");
    assert.strictEqual(findNodeAt(nodes, { line: 21, character: 0 })?.symbol.name, "Submit");
    assert.strictEqual(findNodeAt(nodes, { line: 5, character: 0 })?.symbol.name, "OrderService");
    assert.strictEqual(findNodeAt(nodes, { line: 31, character: 0 }), undefined);
  });
});

function nameOf(node: MapNode): string { return node.symbol.name; }
function kindOf(node: MapNode): string { return node.symbol.kind; }
function idOf(node: MapNode): string { return node.id; }
