import * as assert from "node:assert";
import { ChangedFile, ChangedFolder, changedFiles, describeChange, groupByFolder, groupByName, hasGroupName } from "../../src/changeModel";

function change(path: string, status: number, originalPath = path): { path: string; originalPath: string; status: number } {
  return { path: path, originalPath: originalPath, status: status };
}

function summary(files: ChangedFile[]): string[] {
  return files.map(function toText(file) { return file.path + " " + file.kind; });
}

function outline(folder: ChangedFolder<{ file: ChangedFile }>, indent = ""): string[] {
  const lines: string[] = [];
  for (const child of folder.folders) {
    lines.push(indent + child.name + "/", ...outline(child, indent + "  "));
  }
  for (const row of folder.files) {
    lines.push(indent + row.file.path.split("/").pop());
  }
  return lines;
}

describe("changeModel", function () {
  it("leaves out ignored files, and sorts by folder", function () {
    const tracked = [change("/r/src/b.cs", 5), change("/r/z.cs", 1), change("/r/gone.cs", 6), change("/r/staged.cs", 2), change("/r/bin.dll", 8)];
    assert.deepStrictEqual(summary(changedFiles(tracked, [change("/r/src/a.cs", 7)])), ["/r/gone.cs Deleted", "/r/staged.cs Deleted", "/r/z.cs New", "/r/src/a.cs New", "/r/src/b.cs Changed"]);
  });

  it("shows a conflict instead of a change", function () {
    assert.deepStrictEqual(summary(changedFiles([change("/r/a.cs", 5)], [], [change("/r/a.cs", 18)])), ["/r/a.cs Conflict"]);
  });

  it("puts files in folders and joins folders that hold only one folder", function () {
    const files = changedFiles([change("/r/a.cs", 5), change("/r/src/b.cs", 5), change("/r/src/models/c.cs", 5), change("/r/test/unit/deep/d.cs", 5)]);
    const rows = files.map(function toRow(file) { return { file: file }; });
    const top = groupByFolder(rows, "/r");
    assert.deepStrictEqual(outline(top), ["src/", "  models/", "    c.cs", "  b.cs", "test/unit/deep/", "  d.cs", "a.cs"]);
    assert.strictEqual(top.folders[1].path, "/r/test/unit/deep");
  });

  it("groups files that share a name", function () {
    const names = ["Order.cs", "Order.Designer.cs", "Order.xsd", "OrderLine.cs", "Shop.Core.csproj", "Shop.Web.csproj", "Page.xaml", "Page.xaml.cs", ".gitignore", ".gitattributes"];
    const rows = names.map(function toRow(name) { return { file: changedFiles([change("/r/" + name, 5)])[0] }; });
    const result = groupByName(rows).map(function toText(item) {
      return "files" in item ? item.name + ": " + item.files.length : item.file.path.slice(3);
    });
    assert.deepStrictEqual(result, ["Order: 3", "OrderLine.cs", "Shop.Core.csproj", "Shop.Web.csproj", "Page: 2", ".gitignore", ".gitattributes"]);
  });

  it("knows which files belong in a group", function () {
    for (const name of ["Order.cs", "order.XSD", "Order.Designer.cs", "Order.Designer.vb.cs", "Order"]) {
      assert.ok(hasGroupName("/r/" + name, "Order"), name);
    }
    for (const name of ["OrderLine.cs", "Order-old.cs", "My.Order.cs", ".Order"]) {
      assert.ok(!hasGroupName("/r/" + name, "Order"), name);
    }
    assert.ok(!hasGroupName("/r/Shop.cs", "Shop.Core"));
  });

  it("describes renames, moves, and folders", function () {
    const [moved, renamed] = changedFiles([change("/r/new/a.cs", 3, "/r/a.cs"), change("/r/src/b.cs", 3, "/r/src/old.cs")]);
    assert.strictEqual(describeChange(moved, "/r"), "Moved \u00B7 new");
    assert.strictEqual(describeChange(renamed, "/r"), "Renamed from old.cs \u00B7 src");
  });
});
