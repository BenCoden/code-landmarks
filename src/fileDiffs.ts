import * as vscode from "vscode";
import { fingerprint, lineCode, NO_FILE, readText, toText } from "./fingerprint";
import { GitRepository } from "./gitApi";
import { blocksOf, FileDiff } from "./lineMarks";

/** Files with more lines are reviewed as a whole. */
const MAX_LINES = 20000;

/** A difference with the text of its lines. */
export interface ShownDiff extends FileDiff {
  beforeText: string[];
  afterText: string[];
}

export interface Comparison {
  uri: vscode.Uri;
  repository: GitRepository;
  commit: string | undefined;
  /** Where the file was in that commit. */
  original: vscode.Uri;
  /** The version of the file in that commit. */
  base: string;
}

interface Known {
  content: string;
  base: string;
  diff: ShownDiff | undefined;
}

/** Compares files by line. Keeps the last answer for each file, because reading a commit is slow. */
export class FileDiffs {
  private readonly known = new Map<string, Known>();

  /** Undefined when there are no lines to compare, such as in an image or a file that was only renamed. */
  async of(comparison: Comparison): Promise<ShownDiff | undefined> {
    const text = await readText(comparison.uri);
    if (text === undefined) {
      return undefined;
    }
    const content = fingerprint(text);
    const key = comparison.uri.toString();
    const known = this.known.get(key);
    if (known?.content === content && known.base === comparison.base) {
      return known.diff;
    }
    const before = await readBase(comparison);
    if (before === undefined) {
      return undefined;
    }
    const diff = compare(before, text, comparison.base, content);
    this.known.set(key, { content: content, base: comparison.base, diff: diff });
    return diff;
  }
}

async function readBase({ base, commit, repository, original }: Comparison): Promise<string | undefined> {
  if (base === NO_FILE || !commit) {
    return "";
  }
  try {
    return toText(await repository.buffer(commit, original.fsPath));
  } catch {
    return undefined;
  }
}

function compare(before: string, after: string, base: string, content: string): ShownDiff | undefined {
  // Only files that aren't text have this character. UTF-16 counts as not text here.
  if (before.includes("\0") || after.includes("\0")) {
    return undefined;
  }
  const beforeText = toLines(before);
  const afterText = toLines(after);
  if (beforeText.length > MAX_LINES || afterText.length > MAX_LINES) {
    return undefined;
  }
  const beforeCodes = beforeText.map(lineCode);
  const afterCodes = afterText.map(lineCode);
  const blocks = blocksOf(beforeCodes, afterCodes);
  return blocks.length === 0 ? undefined : {
    content: content, base: base, before: beforeCodes, after: afterCodes, blocks: blocks, beforeText: beforeText, afterText: afterText
  };
}

function toLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}
