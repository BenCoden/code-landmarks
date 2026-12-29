// Which changed lines of a file are reviewed. No VS Code API calls, so it can be unit tested.
import { diffLines, Hunk } from "./lineDiff";

/** Changed lines that touch. Line numbers start at 0. */
export interface Block {
  /** The first added line, or the line after the removed ones when nothing was added. */
  line: number;
  added: number;
  /** The first removed line, in the old version. */
  removedLine: number;
  removed: number;
}

/** How a file differs from the version it is compared with. */
export interface FileDiff {
  /** Fingerprints of the two versions. */
  content: string;
  base: string;
  /** A short code for each line of the two versions. */
  before: string[];
  after: string[];
  blocks: Block[];
}

/** The reviewed lines of one version of a file, as they are saved. */
export interface LineMarks {
  /** The code of every line, joined. Used to find the lines again after an edit. */
  lines: string;
  /** Reviewed lines, as the first line and how many follow each other. */
  added: [number, number][];
  /** Reviewed removals: the line they were above, and the code of the removed line. */
  removed: [number, string][];
}

export const CODE_LENGTH = 4;
const CODES = new RegExp(`.{${CODE_LENGTH}}`, "g");

export function blocksOf(before: string[], after: string[]): Block[] {
  const blocks: Block[] = [];
  for (const hunk of diffLines(before, after)) {
    blocks.push({ line: hunk.newStart, added: hunk.newCount, removedLine: hunk.oldStart, removed: hunk.oldCount });
  }
  return blocks;
}

/** The marks of a file while they are read or changed. */
export class ReviewedLines {
  private constructor(private lines: string[], private added: Set<number>, private removed: [number, string][]) {}

  static read(marks: LineMarks | undefined): ReviewedLines {
    const added = new Set<number>();
    for (const [start, count] of marks?.added ?? []) {
      for (let line = start; line < start + count; line++) {
        added.add(line);
      }
    }
    return new ReviewedLines(marks?.lines.match(CODES) ?? [], added, [...marks?.removed ?? []]);
  }

  save(): LineMarks {
    const added: [number, number][] = [];
    for (const line of [...this.added].sort(function ascending(a, b) { return a - b; })) {
      const last = added.at(-1);
      if (last && last[0] + last[1] === line) {
        last[1]++;
      } else {
        added.push([line, 1]);
      }
    }
    return { lines: this.lines.join(""), added: added, removed: this.removed };
  }

  isEmpty(): boolean {
    return this.added.size === 0 && this.removed.length === 0;
  }

  /** Follows the lines to another version of the file. Lines that changed lose their mark. */
  moveTo(lines: string[]): void {
    const hunks = this.isEmpty() ? [] : diffLines(this.lines, lines);
    const added = new Set<number>();
    const gone: number[] = [];
    for (const line of this.added) {
      const hunk = hunks.findLast(function startsBefore(item) { return item.oldStart <= line; });
      if (!hunk || line >= hunk.oldStart + hunk.oldCount) {
        added.add(line + shiftAfter(hunk));
      } else if (hunk.newCount === 0) {
        // A reviewed line is gone, and no line is left to show that. The lines around it do.
        gone.push(hunk.newStart - 1, hunk.newStart);
      }
    }
    for (const line of gone) {
      added.delete(line);
    }
    const removed: [number, string][] = [];
    for (const [line, code] of this.removed) {
      const hunk = hunks.findLast(function startsBefore(item) { return item.oldStart <= line; });
      if (!hunk || line > hunk.oldStart + hunk.oldCount) {
        removed.push([line + shiftAfter(hunk), code]);
      }
    }
    this.lines = lines;
    this.added = added;
    this.removed = removed;
  }

  hasLine(line: number): boolean {
    return this.added.has(line);
  }

  addedIn(block: Block): number {
    let count = 0;
    for (let line = block.line; line < block.line + block.added; line++) {
      count += this.added.has(line) ? 1 : 0;
    }
    return count;
  }

  /** The removed lines of a block that are reviewed, by their place in the old version. */
  removedIn(block: Block, diff: FileDiff): number[] {
    const left: string[] = [];
    for (const [line, code] of this.removed) {
      if (isBeside(block, line)) {
        left.push(code);
      }
    }
    const reviewed: number[] = [];
    for (let line = block.removedLine; line < block.removedLine + block.removed; line++) {
      const index = left.indexOf(diff.before[line]);
      if (index !== -1) {
        left.splice(index, 1);
        reviewed.push(line);
      }
    }
    return reviewed;
  }

  isReviewed(block: Block, diff: FileDiff): boolean {
    return this.addedIn(block) === block.added && this.removedIn(block, diff).length === block.removed;
  }

  setBlock(block: Block, diff: FileDiff, reviewed: boolean): void {
    this.setLines(block, block.line, block.line + block.added - 1, reviewed);
    this.setRemoved(block, diff, block.removedLine, block.removedLine + block.removed - 1, reviewed);
  }

  /** Marks the added lines between two lines. Reviewing every line that replaced others covers those too. */
  setAdded(block: Block, diff: FileDiff, first: number, last: number, reviewed: boolean): void {
    this.setLines(block, first, last, reviewed);
    if (block.added > 0 && this.addedIn(block) === block.added) {
      this.setBlock(block, diff, true);
    }
  }

  /** Marks the removed lines between two lines of the old version. */
  setRemoved(block: Block, diff: FileDiff, first: number, last: number, reviewed: boolean): void {
    const lines = new Set(this.removedIn(block, diff));
    for (let line = Math.max(first, block.removedLine); line <= Math.min(last, block.removedLine + block.removed - 1); line++) {
      if (reviewed) {
        lines.add(line);
      } else {
        lines.delete(line);
      }
    }
    this.removed = this.removed.filter(function isElsewhere([line]) { return !isBeside(block, line); });
    for (const line of lines) {
      this.removed.push([block.line, diff.before[line]]);
    }
  }

  private setLines(block: Block, first: number, last: number, reviewed: boolean): void {
    for (let line = Math.max(first, block.line); line <= Math.min(last, block.line + block.added - 1); line++) {
      if (reviewed) {
        this.added.add(line);
      } else {
        this.added.delete(line);
      }
    }
  }
}

/** How far lines after a change moved. */
function shiftAfter(hunk: Hunk | undefined): number {
  return hunk ? hunk.newStart + hunk.newCount - hunk.oldStart - hunk.oldCount : 0;
}

function isBeside(block: Block, line: number): boolean {
  return line >= block.line && line <= block.line + block.added;
}
