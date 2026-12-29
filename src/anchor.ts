// Keeps a piece of code marked while the text around it changes. No VS Code API calls, so it can be unit tested.
import { comparePositions, Position, Range } from "./mapModel";

export interface TextChange {
  range: Range;
  text: string;
}

/** Where a mark was, and enough of the text around it to find it again. */
export interface Anchor {
  range: Range;
  /** The full lines the mark covers. */
  lines: string[];
  before: string;
  after: string;
  /** Members only: whether other lines had the same text ("line"), or the same text and neighbors ("place"). Missing before 0.11. */
  uniqueBy?: "line" | "place" | "nothing";
}

export function capture(document: string[], range: Range): Anchor {
  return {
    range: range,
    lines: document.slice(range.start.line, range.end.line + 1),
    before: document[range.start.line - 1] ?? "",
    after: document[range.end.line + 1] ?? ""
  };
}

/** Finds an anchor in a document that may have changed. Returns undefined instead of guessing between equal matches. */
export function locate(document: string[], anchor: Anchor): Range | undefined {
  const matches: number[] = [];
  const closeMatches: number[] = [];
  for (let line = 0; line + anchor.lines.length <= document.length; line++) {
    if (!linesMatch(document, line, anchor.lines)) {
      continue;
    }
    matches.push(line);
    const before = document[line - 1] ?? "";
    const after = document[line + anchor.lines.length] ?? "";
    if (before === anchor.before && after === anchor.after) {
      closeMatches.push(line);
    }
  }
  const original = anchor.range.start.line;
  for (const candidates of [closeMatches, matches]) {
    if (candidates.length === 1) {
      return moveToLine(anchor.range, candidates[0]);
    }
    if (candidates.includes(original)) {
      return anchor.range;
    }
  }
  return undefined;
}

function linesMatch(document: string[], start: number, lines: string[]): boolean {
  for (let i = 0; i < lines.length; i++) {
    if (document[start + i] !== lines[i]) {
      return false;
    }
  }
  return true;
}

function moveToLine(range: Range, line: number): Range {
  const height = range.end.line - range.start.line;
  return {
    start: { line: line, character: range.start.character },
    end: { line: line + height, character: range.end.character }
  };
}

/** Moves a range along with an edit. Returns undefined when the edit removed all of its text. */
export function shiftRange(range: Range, change: TextChange): Range | undefined {
  const inserted = endOfInsertedText(change);
  const replacesAll = comparePositions(range.start, change.range.start) === 0
    && comparePositions(range.end, change.range.end) === 0;
  if (replacesAll && change.text !== "") {
    return { start: change.range.start, end: inserted };
  }
  const start = comparePositions(range.start, change.range.start) < 0
    ? range.start
    : shiftPosition(range.start, change);
  const end = comparePositions(range.end, change.range.start) <= 0
    ? range.end
    : comparePositions(range.end, change.range.end) < 0 ? change.range.start : shiftPosition(range.end, change);
  return comparePositions(start, end) < 0 ? { start: start, end: end } : undefined;
}

/** Moves a position at or after the start of an edit. A position inside the replaced text goes to the end of the new text. */
export function shiftPosition(position: Position, change: TextChange): Position {
  const inserted = endOfInsertedText(change);
  const end = change.range.end;
  if (comparePositions(position, end) <= 0) {
    return inserted;
  }
  if (position.line === end.line) {
    return { line: inserted.line, character: inserted.character + position.character - end.character };
  }
  return { line: position.line + inserted.line - end.line, character: position.character };
}

function endOfInsertedText(change: TextChange): Position {
  const lines = change.text.split(/\r\n|\r|\n/);
  const start = change.range.start;
  const last = lines[lines.length - 1].length;
  return lines.length === 1
    ? { line: start.line, character: start.character + last }
    : { line: start.line + lines.length - 1, character: last };
}

/** The parts of a range left after cutting another range out of it. */
export function subtract(range: Range, cut: Range): Range[] {
  if (comparePositions(range.end, cut.start) <= 0 || comparePositions(cut.end, range.start) <= 0) {
    return [range];
  }
  const parts: Range[] = [];
  if (comparePositions(range.start, cut.start) < 0) {
    parts.push({ start: range.start, end: cut.start });
  }
  if (comparePositions(cut.end, range.end) < 0) {
    parts.push({ start: cut.end, end: range.end });
  }
  return parts;
}
