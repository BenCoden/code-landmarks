import * as assert from "node:assert";
import { addReview, describeFilter, emptyReview, hide, isHidden, isReviewed, progress, unhide } from "../../src/reviewModel";

describe("reviewModel", function () {
  it("is no longer reviewed when the content changes", function () {
    const state = emptyReview();
    addReview(state, "a.cs", "v2", "v1");
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], "v2", "v1"), true);
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], "v3", "v1"), false);
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], undefined, "v1"), false);
  });

  it("covers only the difference that was reviewed", function () {
    const state = emptyReview();
    addReview(state, "a.cs", "v3", "v2");
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], "v3", "v1"), false);
    addReview(state, "a.cs", "v3", "v1");
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], "v3", "v1"), true);
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], "v3", "v2"), true);
    addReview(state, "a.cs", "v4", "v2");
    assert.strictEqual(isReviewed(state.reviewed["a.cs"], "v4", "v1"), false);
  });

  it("drops the oldest reviews when there are very many", function () {
    const state = emptyReview();
    for (let i = 0; i < 2001; i++) {
      addReview(state, "file" + i, "v2", "v1");
      addReview(state, "file0", "v2", "v1");
    }
    assert.strictEqual(Object.keys(state.reviewed).length, 2000);
    assert.ok(state.reviewed["file0"]);
    assert.strictEqual(state.reviewed["file1"], undefined);
  });

  it("hides files, and everything in a hidden folder", function () {
    const state = emptyReview();
    hide(state, "gen/a.cs");
    hide(state, "b.cs");
    hide(state, "gen/");
    hide(state, "gen/c.cs");
    assert.deepStrictEqual(state.hidden, ["b.cs", "gen/"]);
    assert.strictEqual(isHidden(state, "gen/deep/new.cs"), true);
    assert.strictEqual(isHidden(state, "generated.cs"), false);
    unhide(state, ["gen/"]);
    assert.deepStrictEqual(state.hidden, ["b.cs"]);
  });

  it("describes the progress", function () {
    assert.strictEqual(progress(4, 12, 0), "4 of 12 reviewed");
    assert.strictEqual(progress(4, 12, 3), "4 of 12 reviewed, 3 hidden");
    assert.strictEqual(progress(0, 0, 3), "All 3 changed files are hidden.");
  });

  it("says what the filter for deleted files leaves out", function () {
    const deleted = { isDeleted: true, reviewed: false };
    const changed = { isDeleted: false, reviewed: false };
    const done = { reviewed: true };
    assert.strictEqual(describeFilter("shown", [deleted, changed], true), "");
    assert.strictEqual(describeFilter("hidden", [changed], false), "");
    assert.strictEqual(describeFilter("hidden", [deleted, changed], false), ", 1 deleted file not shown");
    assert.strictEqual(describeFilter("hidden", [deleted, deleted], false), ", 2 deleted files not shown. Nothing else changed.");
    assert.strictEqual(describeFilter("hidden", [deleted, { ...changed, ...done }], true), ", 1 deleted file not shown. All other files are reviewed.");
    assert.strictEqual(describeFilter("only", [deleted, changed], true), ", only deleted files shown");
    assert.strictEqual(describeFilter("only", [changed], false), ". No files are deleted.");
    assert.strictEqual(describeFilter("only", [{ ...deleted, ...done }, changed], true), ". All deleted files are reviewed.");
    assert.strictEqual(describeFilter("only", [], false), "");
  });
});
