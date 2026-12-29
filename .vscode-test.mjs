import { defineConfig } from "@vscode/test-cli";
import { cpSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A copy outside of this repository, so the tests start in a folder without Git.
const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "code-notes-map-")));
cpSync("test/fixture", folder, { recursive: true });

export default defineConfig({
  files: "test/integration/**/*.test.js",
  workspaceFolder: folder,
  launchArgs: ["--disable-extensions"],
  mocha: { ui: "bdd", timeout: 30000 }
});
