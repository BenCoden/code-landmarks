// Finds the comments with a mark, by language. No VS Code API calls, so it can be unit tested.
import { readCSharpCommentMarks } from "./csharpCommentMarks";
import { Range, Region } from "./mapModel";

export const COMMENT_COLORS = ["red", "blue", "green"] as const;
export type CommentColor = typeof COMMENT_COLORS[number];
export const EMPHASES = ["bold", "italic", "strikethrough"] as const;
export type Emphasis = typeof EMPHASES[number];

export interface CommentMark<Style> {
  style: Style;
  range: Range;
}

export interface CommentMarks {
  /** Such as // # Pricing */
  headings: Region[];
  /** Such as // --- */
  separators: Range[];
  /** Such as // ! Not thread safe */
  colors: CommentMark<CommentColor>[];
  /** Such as **bold** inside a comment, with its marks. */
  emphasis: CommentMark<Emphasis>[];
}

/** One reader for each language, by VS Code language id. */
const READERS = new Map<string, (text: string) => CommentMarks>([
  ["csharp", readCSharpCommentMarks]
]);

/** Empty for languages without a reader. */
export function readCommentMarks(language: string, text: string): CommentMarks {
  return READERS.get(language)?.(text) ?? { headings: [], separators: [], colors: [], emphasis: [] };
}
