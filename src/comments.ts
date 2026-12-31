// Finds what the comments in the code say about a member. No VS Code API calls, so it can be unit tested.
import { addCSharpSummaries, readCSharpComments } from "./csharpComments";
import { MapSymbol } from "./mapModel";
import { addXmlComments } from "./xmlReader";

export interface DocPart {
  /** "code" is part of a sentence, "block" is on lines of its own. */
  style: "text" | "code" | "block" | "break";
  text: string;
}

/** One part of a documentation comment, such as what a method returns. */
export interface DocSection {
  /** Empty for the summary. */
  label: string;
  /** The parameter or exception it is about. */
  name: string;
  parts: DocPart[];
}

export interface InlineComment {
  /** From 0. */
  line: number;
  /** Without the comment marks. */
  lines: string[];
}

export interface MemberComments {
  sections: DocSection[];
  inline: InlineComment[];
}

const MAX_ROW_LENGTH = 100;

/** What puts the comment for its row on each symbol, by VS Code language id. */
const ROW_READERS = new Map<string, (text: string, symbols: MapSymbol[]) => void>([
  ["csharp", addCSharpSummaries],
  ["xml", addXmlComments],
  ["xsl", addXmlComments]
]);

export function addComments(language: string, text: string, symbols: MapSymbol[]): void {
  ROW_READERS.get(language)?.(text, symbols);
}

/** A comment on one line, short enough for a row. */
export function shortComment(comment: string): string {
  const line = comment.replace(/\s+/g, " ").trim();
  return line.length > MAX_ROW_LENGTH ? line.slice(0, MAX_ROW_LENGTH).trimEnd() + "\u2026" : line;
}

/** What reads all comments of one member for its pop-up, by VS Code language id. */
const READERS = new Map<string, (text: string, symbol: MapSymbol) => MemberComments>([
  ["csharp", readCSharpComments]
]);

export function hasCommentReader(language: string): boolean {
  return READERS.has(language);
}

export function readComments(language: string, text: string, symbol: MapSymbol): MemberComments {
  return READERS.get(language)?.(text, symbol) ?? { sections: [], inline: [] };
}
