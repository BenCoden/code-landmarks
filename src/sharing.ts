import * as vscode from "vscode";
import { ColorName, isColorName } from "./colors";
import {
  colorOf, highlightKey, memberKey, merge, noteContent, noteKey, readShared, Shared, SharedNote, writeShared
} from "./exportModel";
import { FileColors } from "./fileColors";
import { Marks } from "./marks";
import { MarkStore, StoredMarks } from "./markStore";
import { Note } from "./noteModel";
import { Notes } from "./notes";

const FILTERS = { "Code Notes": ["json"] };

interface Plan {
  notes: Note[];
  marks: Record<string, StoredMarks>;
  files: Record<string, ColorName>;
  added: number;
  different: number;
}

/** Saves notes, colors, and highlights to a file, and adds them from one. */
export class Sharing {
  constructor(private readonly notes: Notes, private readonly marks: Marks, private readonly markStore: MarkStore, private readonly fileColors: FileColors) {}

  async exportAll(): Promise<void> {
    const roots = await findRoots();
    if (roots.length === 0) {
      return;
    }
    const shared: Shared = { notes: [], marks: {}, files: {} };
    let outside = 0;
    for (const { uri, ...note } of this.notes.written()) {
      const path = uri === undefined ? undefined : pathIn(roots, uri);
      if (uri !== undefined && path === undefined) {
        outside++;
        continue;
      }
      shared.notes.push({ ...note, path: path });
    }
    let count = shared.notes.length;
    for (const [uri, marks] of Object.entries(this.markStore.readAll())) {
      const path = pathIn(roots, uri);
      const inFile = marks.members.length + marks.highlights.length;
      if (path === undefined) {
        outside += inFile;
        continue;
      }
      shared.marks[path] = marks;
      count += inFile;
    }
    for (const [uri, color] of Object.entries(this.fileColors.readAll())) {
      const path = pathIn(roots, uri);
      if (path === undefined) {
        outside++;
        continue;
      }
      shared.files[path] = color;
      count++;
    }
    if (count === 0) {
      void vscode.window.showInformationMessage("There are no notes, colors, or highlights to export.");
      return;
    }
    const target = await vscode.window.showSaveDialog({
      title: "Export Notes, Colors, and Highlights",
      defaultUri: vscode.Uri.joinPath(roots[0], "code-notes.json"),
      filters: FILTERS
    });
    if (!target) {
      return;
    }
    await vscode.workspace.fs.writeFile(target, Buffer.from(writeShared(shared), "utf8"));
    const left = outside > 0 ? ` ${outside} in files outside this folder ${outside === 1 ? "was" : "were"} left out.` : "";
    void vscode.window.showInformationMessage(`Exported ${items(count)}.${left}`);
  }

  async importAll(): Promise<void> {
    const roots = await findRoots();
    if (roots.length === 0) {
      return;
    }
    const picked = await vscode.window.showOpenDialog({
      title: "Import Notes, Colors, and Highlights", openLabel: "Import", defaultUri: roots[0], filters: FILTERS
    });
    if (picked) {
      await this.importFrom(picked[0], roots);
    }
  }

  private async importFrom(file: vscode.Uri, roots: vscode.Uri[]): Promise<void> {
    let shared: Shared;
    try {
      shared = readShared(Buffer.from(await vscode.workspace.fs.readFile(file)).toString("utf8"), isColorName);
    } catch (error) {
      void vscode.window.showErrorMessage("Nothing was imported. " + (error instanceof Error ? error.message : String(error)));
      return;
    }
    const uris = await findFiles(shared, roots);
    let plan = this.plan(shared, uris, false);
    let replaced = 0;
    if (plan.different > 0) {
      const answer = await vscode.window.showWarningMessage(
        `${items(plan.different)} here ${plan.different === 1 ? "is" : "are"} different in the file.`,
        { modal: true, detail: "Replace them with the ones from the file, or keep yours? New ones are added either way." },
        "Replace", "Keep Mine"
      );
      if (!answer) {
        return;
      }
      if (answer === "Replace") {
        replaced = plan.different;
        plan = this.plan(shared, uris, true);
      }
    }
    if (plan.added + replaced === 0) {
      void vscode.window.showInformationMessage("Nothing to import. Everything in the file is already here.");
      return;
    }
    await this.markStore.writeAll(plan.marks);
    this.marks.reload();
    await this.fileColors.writeAll(plan.files);
    this.notes.replaceAll(plan.notes);
    const messages = [plan.added > 0 ? `Added ${items(plan.added)}.` : "", replaced > 0 ? `Replaced ${items(replaced)}.` : ""];
    void vscode.window.showInformationMessage(messages.join(" ").trim());
  }

  private plan(shared: Shared, uris: Map<string, string>, replace: boolean): Plan {
    function toNote({ path, ...note }: SharedNote): Note {
      return path === undefined ? note : { ...note, uri: uris.get(path) };
    }
    const notes = merge(this.notes.written(), shared.notes.map(toNote), noteKey, noteContent, replace);
    const plan: Plan = { notes: notes.items, marks: this.markStore.readAll(), files: this.fileColors.readAll(), added: notes.added, different: notes.different };
    for (const [path, marks] of Object.entries(shared.marks)) {
      const uri = uris.get(path) ?? "";
      const here = plan.marks[uri] ?? { members: [], highlights: [] };
      const members = merge(here.members, marks.members, memberKey, colorOf, replace);
      const highlights = merge(here.highlights, marks.highlights, highlightKey, colorOf, replace);
      plan.marks[uri] = { members: members.items, highlights: highlights.items };
      plan.added += members.added + highlights.added;
      plan.different += members.different + highlights.different;
    }
    for (const [path, color] of Object.entries(shared.files)) {
      const uri = uris.get(path) ?? "";
      const here = plan.files[uri];
      if (here === undefined) {
        plan.added++;
      } else if (here !== color) {
        plan.different++;
      }
      if (here === undefined || replace) {
        plan.files[uri] = color;
      }
    }
    return plan;
  }
}

function items(count: number): string {
  return count === 1 ? "1 item" : count + " items";
}

/** The repository of each open folder, or the folder itself when it isn't in one. */
async function findRoots(): Promise<vscode.Uri[]> {
  const roots = new Map<string, vscode.Uri>();
  for (const { uri } of vscode.workspace.workspaceFolders ?? []) {
    const root = await findRepository(uri) ?? uri;
    // On Windows, the drive letter can be upper case here, but it is lower case in saved URIs.
    roots.set(root.toString(), vscode.Uri.parse(root.toString()));
  }
  if (roots.size === 0) {
    void vscode.window.showInformationMessage("Open the folder of your project first.");
  }
  return [...roots.values()];
}

async function findRepository(folder: vscode.Uri): Promise<vscode.Uri | undefined> {
  for (let current = folder; ; current = vscode.Uri.joinPath(current, "..")) {
    if (await exists(vscode.Uri.joinPath(current, ".git"))) {
      return current;
    }
    if (vscode.Uri.joinPath(current, "..").path === current.path) {
      return undefined;
    }
  }
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

function pathIn(roots: vscode.Uri[], uri: string): string | undefined {
  const file = vscode.Uri.parse(uri);
  for (const root of roots) {
    const folder = root.path.replace(/\/$/, "") + "/";
    if (file.scheme === root.scheme && file.authority === root.authority && file.path.startsWith(folder)) {
      return file.path.slice(folder.length);
    }
  }
  return undefined;
}

/** Where each path in an export is here. With several repositories, that is the one that has the file. */
async function findFiles(shared: Shared, roots: vscode.Uri[]): Promise<Map<string, string>> {
  const uris = new Map<string, string>();
  const paths = [...shared.notes.map(function pathOf(note) { return note.path; }), ...Object.keys(shared.marks), ...Object.keys(shared.files)];
  for (const path of new Set(paths)) {
    if (path === undefined) {
      continue;
    }
    let found = vscode.Uri.joinPath(roots[0], path);
    for (const root of roots.length > 1 ? roots : []) {
      const candidate = vscode.Uri.joinPath(root, path);
      if (await exists(candidate)) {
        found = candidate;
        break;
      }
    }
    uris.set(path, found.toString());
  }
  return uris;
}
