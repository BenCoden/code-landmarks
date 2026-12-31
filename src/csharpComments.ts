// Finds the comments of a C# member. The C# extension doesn't report them.
import { InlineComment, MemberComments } from "./comments";
import { readDoc } from "./csharpDoc";
import { plainCode, readTokens, REGION_MARK } from "./csharpTokens";
import { CONTAINER_KINDS, MapSymbol, Position } from "./mapModel";
import { lineStarts, PositionReader } from "./positionReader";

interface Comment {
  start: number;
  end: number;
  position: Position;
  text: string;
  isDoc: boolean;
}

interface Source {
  text: string;
  /** The text as `plainCode`. */
  code: string;
  comments: Comment[];
  starts: number[];
}

/** The comments of one member: before it, and from its name to the end of its last line. */
interface Found {
  docs: Comment[];
  inline: Comment[];
}

const DOC = /^(?:\/\/\/(?!\/)|\/\*\*(?![*\/]))/;

export function readCSharpComments(text: string, symbol: MapSymbol): MemberComments {
  const source = readSource(text);
  const found = find(source, symbol);
  let inline = found.inline;
  if (CONTAINER_KINDS.has(symbol.kind)) {
    const ofMembers = new Set<Comment>();
    for (const member of symbol.children) {
      const { docs, inline } = find(source, member);
      for (const comment of [...docs, ...inline]) {
        ofMembers.add(comment);
      }
    }
    inline = inline.filter(function isOwn(comment) { return !ofMembers.has(comment); });
  }
  return { sections: readDoc(found.docs.map(docText).join("\n")), inline: group(source, inline) };
}

/** Puts the summary of each documentation comment on its symbol. */
export function addCSharpSummaries(text: string, symbols: MapSymbol[]): void {
  const source = readSource(text);
  source.comments = source.comments.filter(function isDoc(comment) { return comment.isDoc; });
  function add(symbol: MapSymbol): void {
    symbol.comment = summaryOf(source, symbol);
    symbol.children.forEach(add);
  }
  symbols.forEach(add);
}

function summaryOf(source: Source, symbol: MapSymbol): string {
  const name = nextCode(source.code, offsetOf(source, symbol.nameRange.start));
  const xml = commentsBefore(source, symbol, name).docs.map(docText).join("\n");
  // Without a <summary>, the text can still be one. "The comment is inherited" says nothing on a row.
  const summary = /<inheritdoc\b/i.test(xml) && !/<summary\b/i.test(xml) ? undefined : readDoc(xml).find(function isSummary(section) { return section.label === ""; });
  return summary ? summary.parts.map(function textOf(part) { return part.style === "break" ? " " : part.text; }).join("") : "";
}

function readSource(text: string): Source {
  const positions = new PositionReader(text);
  const comments: Comment[] = [];
  for (const match of readTokens(text)) {
    const token = match[0];
    if (token.startsWith("//") || token.startsWith("/*")) {
      comments.push({ start: match.index, end: match.index + token.length, position: positions.at(match.index), text: token, isDoc: DOC.test(token) });
    }
  }
  return { text: text, code: plainCode(text), comments: comments, starts: lineStarts(text) };
}

function find(source: Source, symbol: MapSymbol): Found {
  const { code, comments } = source;
  const name = nextCode(code, offsetOf(source, symbol.nameRange.start));
  const end = Math.max(name, offsetOf(source, symbol.range.end));
  const before = commentsBefore(source, symbol, name);
  const after = comments.filter(function isInside(comment) {
    // One at the end of the last line belongs to it too, also after the comma of an enum value.
    return comment.start >= name && (comment.start < end || /^[ \t,;]*$/.test(code.slice(end, comment.start)));
  });
  return { docs: before.docs, inline: [...before.inline, ...after] };
}

function commentsBefore({ text, code, comments }: Source, symbol: MapSymbol, name: number): Found {
  const start = startOf(code, name, symbol.kind === "EnumMember");
  const found: Found = { docs: [], inline: [] };
  const between = comments.filter(function isBetween(comment) { return comment.start >= start && comment.end <= name; });
  let next = name;
  for (const comment of between.reverse()) {
    const isAfterOther = start > 0 && !hasBreak(text.slice(start, comment.start)) && hasBreak(text.slice(comment.end, name));
    if (isAfterOther) {
      break;
    }
    next = Math.min(next, nextCode(code, comment.end));
    if (comment.isDoc) {
      found.docs.unshift(comment);
    } else if (countBreaks(text.slice(comment.end, next)) <= 1) {
      found.inline.unshift(comment);
    } else {
      // An empty line below it, so it is not about this member.
      break;
    }
    next = comment.start;
  }
  return found;
}

/** Where the code of a member starts, with its attributes. Goes back from its name to the end of what is before it. */
function startOf(code: string, name: number, isEnumMember: boolean): number {
  let depth = 0;
  for (let i = name - 1; i >= 0; i--) {
    const character = code[i];
    if (character === REGION_MARK) {
      return i + 1;
    }
    if (depth === 0 && (";{}([".includes(character) || (isEnumMember && character === ","))) {
      return i + 1;
    }
    if (")]}".includes(character)) {
      depth++;
    } else if ("([{".includes(character)) {
      depth--;
    }
  }
  return 0;
}

/** Comments on lines that follow each other are one comment, when they start in the same column. */
function group({ text }: Source, comments: Comment[]): InlineComment[] {
  const groups: InlineComment[] = [];
  let previous: Comment | undefined;
  for (const comment of comments) {
    const isNext = previous?.text.startsWith("//") && comment.text.startsWith("//")
      && comment.position.line === previous.position.line + 1
      && comment.position.character === previous.position.character
      && text.slice(previous.end, comment.start).trim() === "";
    if (isNext) {
      groups[groups.length - 1].lines.push(...plainLines(comment));
    } else {
      groups.push({ line: comment.position.line, lines: plainLines(comment) });
    }
    previous = comment;
  }
  return groups.map(trimLines).filter(hasWords);
}

/** Lines without words, such as a row of dashes, say nothing. */
function trimLines({ line, lines }: InlineComment): InlineComment {
  const first = lines.findIndex(isWorded);
  const last = lines.findLastIndex(isWorded);
  return { line: line + Math.max(first, 0), lines: first === -1 ? [] : lines.slice(first, last + 1) };
}

function hasWords({ lines }: InlineComment): boolean {
  return lines.length > 0;
}

function isWorded(line: string): boolean {
  return /[\p{L}\p{N}]/u.test(line);
}

function plainLines({ text }: Comment): string[] {
  return text.startsWith("//") ? [text.replace(/^\/+ ?/, "").trimEnd()] : blockLines(text);
}

function docText({ text }: Comment): string {
  return text.startsWith("//") ? text.replace(/^\/\/\/ ?/, "") : blockLines(text).join("\n");
}

/** The lines of a block comment, without the stars in front of them. */
function blockLines(text: string): string[] {
  const lines = text.replace(/^\/\*+ ?/, "").replace(/\s*\**\/$/, "").split(/\r\n|\r|\n/);
  const hasStars = lines.slice(1).every(function hasStar(line) { return /^\s*(\*|$)/.test(line); });
  const rest = lines.slice(1).map(function withoutStar(line) { return (hasStars ? line.replace(/^\s*\* ?/, "") : line).trimEnd(); });
  const indents = rest.filter(isWorded).map(function indentOf(line) { return line.search(/\S/); });
  const indent = Math.min(...indents, Infinity);
  return [lines[0].trimEnd(), ...rest.map(function dedent(line) { return Number.isFinite(indent) ? line.slice(indent) : line; })];
}

function offsetOf({ starts, text }: Source, { line, character }: Position): number {
  return Math.min((starts[line] ?? text.length) + character, text.length);
}

function nextCode(code: string, offset: number): number {
  let i = offset;
  while (i < code.length && /\s/.test(code[i])) {
    i++;
  }
  return i;
}

function hasBreak(text: string): boolean {
  return countBreaks(text) > 0;
}

function countBreaks(text: string): number {
  return text.match(/\r\n|\r|\n/g)?.length ?? 0;
}
