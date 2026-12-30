// The text and the questions for reverting changes. No VS Code API calls, so it can be unit tested.
import { nameOf } from "./changeModel";
import { Block } from "./lineMarks";

/** Replaces the text from one place to another. Without an end, everything after the start. */
export interface TextChange {
  start: { line: number; character: number };
  end: { line: number; character: number } | undefined;
  text: string;
}

export interface Version {
  /** Without line breaks. */
  lines: string[];
  endsWithBreak: boolean;
}

/** Splits text the way the comparison does. */
export function toVersion(text: string): Version {
  const lines = text.split("\n");
  const endsWithBreak = lines.length > 1 && lines.at(-1) === "";
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return { lines: lines, endsWithBreak: endsWithBreak };
}

/** The changes that put the old lines of these blocks back. */
export function revertBlocks(before: Version, after: Version, blocks: Block[], lineBreak: string): TextChange[] {
  const changes: TextChange[] = [];
  for (const block of blocks) {
    const old = before.lines.slice(block.removedLine, block.removedLine + block.removed);
    const end = block.line + block.added;
    if (end < after.lines.length) {
      const text = old.map(function withBreak(line) { return line + lineBreak; }).join("");
      changes.push({ start: { line: block.line, character: 0 }, end: { line: end, character: 0 }, text: text });
      continue;
    }
    // At the end of the file, the last line break is part of the change.
    const last = before.endsWithBreak && before.lines.length > 0 ? lineBreak : "";
    const previous = after.lines[block.line - 1];
    changes.push(previous === undefined
      ? { start: { line: 0, character: 0 }, end: undefined, text: old.join(lineBreak) + last }
      : { start: { line: block.line - 1, character: previous.length }, end: undefined, text: old.map(function withBreak(line) { return lineBreak + line; }).join("") + last });
  }
  return changes;
}

/** What to replace to turn one text into the other. Leaves the rest alone, so notes and highlights there stay. */
export function differingPart(before: string, after: string): { start: number; end: number; text: string } {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) {
    start++;
  }
  // An editor can't replace half of a character or line break that takes two places.
  if (/[\uD800-\uDBFF\r]/.test(before[start - 1] ?? "")) {
    start--;
  }
  let same = 0;
  while (same < shortest - start && before[before.length - 1 - same] === after[after.length - 1 - same]) {
    same++;
  }
  if (/[\uDC00-\uDFFF\n]/.test(before[before.length - same] ?? "")) {
    same--;
  }
  return { start: start, end: before.length - same, text: after.slice(start, after.length - same) };
}

/** Whether a file has both kinds of line endings. An editor makes them all the same. */
export function hasMixedBreaks(text: string): boolean {
  return text.includes("\r\n") && /(^|[^\r])\n/.test(text);
}

export type RevertStep = "restore" | "recreate" | "trash" | "rename";

export interface PlannedFile {
  path: string;
  originalPath: string;
  step: RevertStep;
  hasUnsavedEdits: boolean;
  isStaged: boolean;
}

export interface Refused {
  path: string;
  reason: string;
}

const MAX_LISTED = 10;

export function countFiles(count: number): string {
  return count === 1 ? "1 file" : count + " files";
}

/** What reverting these files comes down to. */
export function verbOf(files: PlannedFile[]): "Revert" | "Remove" | "Recreate" {
  const steps = new Set(files.map(function stepOf(file) { return file.step; }));
  if (steps.size !== 1) {
    return "Revert";
  }
  return steps.has("trash") ? "Remove" : steps.has("recreate") ? "Recreate" : "Revert";
}

export function askTitle(files: PlannedFile[], base: string): string {
  const what = files.length === 1 ? nameOf(files[0].path) : files.length + " files";
  return `${verbOf(files)} ${what}${goesTo(files, base)}?`;
}

/** Says what was done to the files, of which some can have failed. */
export function doneMessage(files: PlannedFile[], done: number, base: string): string {
  const what = files.length === 1 ? nameOf(files[0].path) : countFiles(done);
  return `${verbOf(files).replace(/e?$/, "ed")} ${what}${goesTo(files, base)}.`;
}

function goesTo(files: PlannedFile[], base: string): string {
  switch (verbOf(files)) {
    case "Revert": return " to " + base;
    case "Recreate": return " from " + base;
    case "Remove": return "";
  }
}

/** What will happen, for below the question. */
export function askDetail(files: PlannedFile[], refused: Refused[], notShown: number, isBranch: boolean, bin: string): string {
  const parts: string[] = [];
  if (isBranch && verbOf(files) === "Remove") {
    parts.push("New on this branch. Commits you made since it started stay as they are.");
  } else if (isBranch) {
    parts.push("That is the version from where this branch started. Commits you made since then stay, but their changes to these files are taken out of the working folder.");
  }
  parts.push(list(files.map(describe.bind(undefined, bin))));
  const unsaved = files.filter(function isUnsaved(file) { return file.hasUnsavedEdits; }).map(namePath);
  if (unsaved.length > 0) {
    parts.push("Unsaved edits are taken back too:\n" + list(unsaved));
  }
  const staged = files.filter(function staged(file) { return file.isStaged; }).length;
  if (staged > 0) {
    parts.push(`Staged changes of ${countFiles(staged)} are taken back too.`);
  }
  if (notShown > 0) {
    parts.push(`${countFiles(notShown)} hidden from this list ${notShown === 1 ? "stays as it is" : "stay as they are"}.`);
  }
  if (refused.length > 0) {
    parts.push("Not reverted:\n" + list(refused.map(describeRefused)));
  }
  parts.push("You can undo this afterwards.");
  return parts.join("\n\n");
}

export function describeRefused({ path, reason }: Refused): string {
  return nameOf(path) + ": " + reason;
}

export function list(lines: string[]): string {
  const more = lines.length - MAX_LISTED;
  return (more > 1 ? [...lines.slice(0, MAX_LISTED), `and ${more} more`] : lines).join("\n");
}

function describe(bin: string, file: PlannedFile): string {
  const name = nameOf(file.path);
  switch (file.step) {
    case "restore": return name + ": changes taken back";
    case "recreate": return name + ": comes back";
    case "trash": return `${name}: new, moves to the ${bin}`;
    case "rename": return nameOf(file.originalPath) === name ? name + ": moves back to its old folder" : `${name}: gets its old name ${nameOf(file.originalPath)} back`;
  }
}

function namePath(file: PlannedFile): string {
  return nameOf(file.path);
}
