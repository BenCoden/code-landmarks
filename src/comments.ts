// Finds what the comments in the code say about a member. No VS Code API calls, so it can be unit tested.
import { readCSharpComments } from "./csharpComments";
import { MapSymbol } from "./mapModel";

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

/** One reader for each language, by VS Code language id. */
const READERS = new Map<string, (text: string, symbol: MapSymbol) => MemberComments>([
  ["csharp", readCSharpComments]
]);

export function hasCommentReader(language: string): boolean {
  return READERS.has(language);
}

export function readComments(language: string, text: string, symbol: MapSymbol): MemberComments {
  return READERS.get(language)?.(text, symbol) ?? { sections: [], inline: [] };
}
