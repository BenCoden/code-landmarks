import * as assert from "node:assert";
import { findPlaces, Place, placesOf, readLinks, readTarget, suggestionsOf, unfinishedLink } from "../../src/linkModel";
import { MapSymbol, Range } from "../../src/mapModel";

function line(number: number): Range {
  return { start: { line: number, character: 0 }, end: { line: number, character: 5 } };
}

function symbol(name: string, at: number, children: MapSymbol[] = []): MapSymbol {
  return { name: name, detail: "", kind: "Class", range: line(at), nameRange: line(at), children: children };
}

const PLACES = placesOf([symbol("Shop.Orders", 0, [
  symbol("OrderService", 2, [symbol("Total", 5), symbol("Find<T>", 8), symbol("Save", 11), symbol("Save", 14)]),
  symbol("Order", 20, [symbol("Total", 22)])
])], [{ name: "Pricing", range: line(4) }]);

function names(places: Place[]): string[] {
  return places.map(function describe({ name, range }) { return name + " " + range.start.line; });
}

describe("links in comments", function () {
  function targets(text: string): string[] {
    return readLinks("csharp", text).map(function targetOf(link) { return link.target; });
  }

  it("are read from every kind of comment, but not from code or strings", function () {
    assert.deepStrictEqual(targets("// See [[Total]] and [[ #Pricing ]]\n/// <summary>[[a.cs#B]]</summary>\n/* one\n [[Two]] */\nvar a = \"[[No]]\"; x = [[1], [2]];"), ["Total", "#Pricing", "a.cs#B", "Two"]);
    assert.deepStrictEqual(targets("// [[]] [[a [b] [[a]b]]"), []);
    assert.deepStrictEqual(readLinks("typescript", "// [[Total]]"), []);
  });

  it("know their place", function () {
    assert.deepStrictEqual(readLinks("csharp", "a;\r\n  // [[Total]]")[0].range, { start: { line: 1, character: 5 }, end: { line: 1, character: 14 } });
  });

  it("are a member, a heading, a file, or a place in a file", function () {
    assert.deepStrictEqual(readTarget("Total"), [{ member: "Total" }]);
    assert.deepStrictEqual(readTarget("#Pricing"), [{ heading: "Pricing" }]);
    assert.deepStrictEqual(readTarget("OrderService.cs"), [{ member: "OrderService.cs" }, { file: "OrderService.cs" }]);
    assert.deepStrictEqual(readTarget("Orders\\OrderService.cs # Total"), [{ file: "Orders/OrderService.cs", member: "Total", heading: "Total" }]);
    assert.deepStrictEqual(readTarget("#"), []);
  });

  it("never have an address, a full path, a folder above, or a search pattern as their file", function () {
    for (const file of ["https://example.com/a.cs", "file:///a.cs", "C:\\a.cs", "/etc/a.cs", "//server/a.cs", "../a.cs", "a/../../b.cs", "./a.cs", "*.cs", "**/a.cs", "{a,b}.cs", "a?.cs", "command:a.cs"]) {
      assert.deepStrictEqual(readTarget(file + "#Total"), [], file);
      assert.ok(readTarget(file).every(function isMember(target) { return target.file === undefined; }), file);
    }
  });

  it("find members by the end of their name, and headings without case", function () {
    assert.deepStrictEqual(names(findPlaces(PLACES, { member: "Total" })), ["Shop.Orders.OrderService.Total 5", "Shop.Orders.Order.Total 22"]);
    assert.deepStrictEqual(names(findPlaces(PLACES, { member: "Order.Total" })), ["Shop.Orders.Order.Total 22"]);
    assert.deepStrictEqual(names(findPlaces(PLACES, { member: "Find" })), ["Shop.Orders.OrderService.Find<T> 8"]);
    assert.deepStrictEqual(names(findPlaces(PLACES, { heading: "pricing" })), ["Pricing 4"]);
    assert.deepStrictEqual(names(findPlaces(PLACES, { member: "otal" })), []);
    assert.deepStrictEqual(names(findPlaces(PLACES, { member: "Pricing" })), []);
  });

  it("are suggested by the shortest name that is clear", function () {
    assert.deepStrictEqual([...suggestionsOf(PLACES).keys()], ["Orders", "OrderService", "#Pricing", "OrderService.Total", "Find", "Save", "Order", "Order.Total"]);
  });

  it("are suggested only while typing one in a comment", function () {
    function at(text: string): string | undefined { return unfinishedLink(text.replace("|", ""), text.indexOf("|")); }
    assert.deepStrictEqual([at("// [[|"), at("// [[To|]]"), at("a; // [[a.cs#T|"), at("/* a\n [[b| */")], ["", "To", "a.cs#T", "b"]);
    assert.deepStrictEqual([at("a = [[|"), at("// [|"), at("// [[a]] |"), at("s = \"// [[|\";"), at("|// [[")], [undefined, undefined, undefined, undefined, undefined]);
  });
});
