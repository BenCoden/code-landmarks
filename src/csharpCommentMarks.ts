// Reads the marks in the // comments of C#.
import { CommentColor, CommentMarks, Emphasis } from "./commentMarks";
import { readTokens } from "./csharpTokens";
import { Range } from "./mapModel";
import { PositionReader } from "./positionReader";

// The space after // keeps out code that is commented out, such as //*p = 1.
const HEADING = /^\/\/[ \t]+#[ \t]+(\S.*)$/;
const SEPARATOR = /^\/\/[ \t]+-{3,}$/;
const COLOR = /^\/\/[ \t]+([!?*])[ \t]+\S/;
const COLORS = new Map<string, CommentColor>([["!", "red"], ["?", "blue"], ["*", "green"]]);
// Code between backticks is skipped. A mark has to touch the text in it, so 2 * 3 * 4 and *.cs don't count.
const EMPHASIS = /`[^`]*`|(?<![\p{L}\p{N}*~])(\*\*|~~|\*)(?=[\p{L}\p{N}"'(`])(?:(?!\1).)*?(?<![\s*~\/])\1(?![\p{L}\p{N}*~])/gu;
const EMPHASES = new Map<string, Emphasis>([["**", "bold"], ["*", "italic"], ["~~", "strikethrough"]]);

export function readCSharpCommentMarks(text: string): CommentMarks {
  const positions = new PositionReader(text);
  const marks: CommentMarks = { headings: [], separators: [], colors: [], emphasis: [] };
  for (const match of readTokens(text)) {
    const comment = match[0].trimEnd();
    // Documentation has its own format.
    if (!/^\/\/(?!\/)/.test(comment)) {
      continue;
    }
    function toRange(start: number, end: number): Range {
      return { start: positions.at(match.index + start), end: positions.at(match.index + end) };
    }
    const heading = HEADING.exec(comment);
    const color = COLORS.get(COLOR.exec(comment)?.[1] ?? "");
    if (heading && isAlone(text, match.index)) {
      marks.headings.push({ name: withoutMarks(heading[1]), range: toRange(0, comment.length) });
      continue;
    }
    if (SEPARATOR.test(comment) && isAlone(text, match.index)) {
      marks.separators.push(toRange(0, comment.length));
      continue;
    }
    if (color) {
      marks.colors.push({ style: color, range: toRange(0, comment.length) });
    }
    for (const part of comment.matchAll(EMPHASIS)) {
      const emphasis = EMPHASES.get(part[1]);
      if (emphasis) {
        marks.emphasis.push({ style: emphasis, range: toRange(part.index, part.index + part[0].length) });
      }
    }
  }
  return marks;
}

/** Whether there is only space before it on its line. */
function isAlone(text: string, index: number): boolean {
  return /(?:^|[\r\n])[ \t]*$/.test(text.slice(Math.max(0, index - 500), index));
}

function withoutMarks(name: string): string {
  return name.replace(EMPHASIS, function inside(part: string, mark: string | undefined) { return mark ? part.slice(mark.length, -mark.length) : part; });
}
