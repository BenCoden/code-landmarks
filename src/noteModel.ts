// Notes and how they are grouped in the panel. No VS Code API calls, so it can be unit tested.
import { Anchor, capture, locate } from "./anchor";
import { Range } from "./mapModel";

export type NotePlace = "member" | "line" | "file" | "project";

export interface Note {
  id: string;
  place: NotePlace;
  text: string;
  color: string;
  /** The file, for every place except the project. */
  uri?: string;
  /** The map id and name of the member, for a member note. */
  memberId?: string;
  memberName?: string;
  /** True when other members had the same name. */
  memberRepeats?: boolean;
  /** The line of the note, or the line with the member's name. */
  anchor?: Anchor;
}

/** A note and where it is now. */
export interface PlacedNote {
  note: Note;
  /** Zero-based. Undefined for file and project notes. */
  line?: number;
  /** The name of the member now, for a member note. */
  memberName?: string;
  /** The map id of the innermost member around the note. */
  insideOf?: string;
  /** True when the code the note belongs to can't be found. */
  unattached: boolean;
}

export interface NoteGroup {
  /** Empty when the titles of the notes already say it. */
  title: string;
  notes: PlacedNote[];
}

/** Remembers a line without its indentation, so the note survives reformatting. */
export function anchorLine(document: string[], line: number, character: number): Anchor {
  const lines = document.map(trimLine);
  const start = Math.max(0, character - indentOf(document[line]));
  return capture(lines, { start: { line: line, character: start }, end: { line: line, character: lines[line].length } });
}

export function locateLine(document: string[], anchor: Anchor): Range | undefined {
  const found = locate(document.map(trimLine), anchor);
  if (!found) {
    return undefined;
  }
  const line = found.start.line;
  const indent = indentOf(document[line]);
  return {
    start: { line: line, character: found.start.character + indent },
    end: { line: line, character: found.end.character + indent }
  };
}

/** Like anchorLine, for the line with the name of a member. Remembers whether that line can be mistaken for another. */
export function anchorMember(document: string[], line: number, character: number): Anchor {
  const anchor = anchorLine(document, line, character);
  const { same, close } = findCopies(document.map(trimLine), anchor);
  return { ...anchor, uniqueBy: same.length === 1 ? "line" : close.length === 1 ? "place" : "nothing" };
}

/** Finds the line of a member again. Returns undefined rather than the line of another member. */
export function locateMember(document: string[], anchor: Anchor): Range | undefined {
  if (!anchor.uniqueBy) {
    return locateLine(document, anchor);
  }
  const lines = document.map(trimLine);
  const { same, close } = findCopies(lines, anchor);
  const original = anchor.range.start.line;
  if (anchor.uniqueBy === "line" && same.length === 1) {
    return rangeOn(document, same[0], anchor);
  }
  if (anchor.uniqueBy !== "nothing" && close.length === 1) {
    return rangeOn(document, close[0], anchor);
  }
  if (close.includes(original)) {
    return rangeOn(document, original, anchor);
  }
  // The line itself was edited: look for the one between the same neighbors.
  const between: number[] = [];
  for (let line = 1; line + 1 < lines.length; line++) {
    if (lines[line] !== "" && anchor.before !== "" && lines[line - 1] === anchor.before && lines[line + 1] === anchor.after) {
      between.push(line);
    }
  }
  return same.length === 0 && between.length === 1 ? rangeOn(document, between[0], anchor) : undefined;
}

function findCopies(lines: string[], anchor: Anchor): { same: number[]; close: number[] } {
  const same: number[] = [];
  const close: number[] = [];
  for (let line = 0; line < lines.length; line++) {
    if (lines[line] === anchor.lines[0]) {
      same.push(line);
      if ((lines[line - 1] ?? "") === anchor.before && (lines[line + 1] ?? "") === anchor.after) {
        close.push(line);
      }
    }
  }
  return { same: same, close: close };
}

function rangeOn(document: string[], line: number, anchor: Anchor): Range {
  const indent = indentOf(document[line]);
  return {
    start: { line: line, character: anchor.range.start.character + indent },
    end: { line: line, character: document[line].trimEnd().length }
  };
}

function trimLine(line: string): string {
  return line.trim();
}

export function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Notes for the code at the cursor first, then the open file, the project, and the rest of the file. */
export function groupForCursor(
  notes: PlacedNote[],
  uri: string | undefined,
  memberId: string | undefined,
  cursorLine: number | undefined
): NoteGroup[] {
  const here: NoteGroup = { title: "", notes: [] };
  const file: NoteGroup = { title: "", notes: [] };
  const project: NoteGroup = { title: "", notes: [] };
  const more: NoteGroup = { title: "More in this file", notes: [] };
  const unattached: NoteGroup = { title: "Unattached", notes: [] };
  for (const placed of notes) {
    if (placed.note.place === "project") {
      project.notes.push(placed);
    } else if (placed.note.uri !== uri) {
      continue;
    } else if (placed.note.place === "file") {
      file.notes.push(placed);
    } else if (placed.unattached) {
      unattached.notes.push(placed);
    } else if (memberId ? placed.insideOf === memberId : placed.line === cursorLine) {
      here.notes.push(placed);
    } else {
      more.notes.push(placed);
    }
  }
  here.notes.sort(compareLine);
  more.notes.sort(compareLine);
  return [here, file, project, more, unattached].filter(hasNotes);
}

/** Every note, with the project first and then each file by path. */
export function groupByFile(notes: PlacedNote[], pathOf: (uri: string) => string): NoteGroup[] {
  const project: NoteGroup = { title: "", notes: [] };
  const files = new Map<string, NoteGroup>();
  for (const placed of notes) {
    if (!placed.note.uri) {
      project.notes.push(placed);
      continue;
    }
    let group = files.get(placed.note.uri);
    if (!group) {
      group = { title: pathOf(placed.note.uri), notes: [] };
      files.set(placed.note.uri, group);
    }
    group.notes.push(placed);
  }
  const groups = [...files.values()].sort(compareTitle);
  for (const group of groups) {
    group.notes.sort(compareLine);
  }
  return [project, ...groups].filter(hasNotes);
}

function hasNotes(group: NoteGroup): boolean {
  return group.notes.length > 0;
}

function compareTitle(a: NoteGroup, b: NoteGroup): number {
  return a.title.localeCompare(b.title);
}

function compareLine(a: PlacedNote, b: PlacedNote): number {
  return (a.line ?? -1) - (b.line ?? -1);
}
