// Reads the elements of an XML file and the comments about them. No VS Code API calls, so it can be unit tested.
import { MapSymbol } from "./mapModel";
import { lineStarts, positionAt } from "./positionReader";

export interface XmlElement {
  name: string;
  start: number;
  end: number;
  children: XmlElement[];
  /** The comments above or next to it, or its xs:documentation. Can have more lines. */
  comment: string;
}

/** What was read last, to tell which element a comment is about. */
interface Last {
  element: XmlElement | undefined;
  end: number;
}

// A comment, CDATA, <?xml ?>, <!DOCTYPE>, or a tag. A tag that is still being typed ends at the next one.
const PIECES = /<!--([\s\S]*?)(?:-->|$(?![\s\S]))|<!\[CDATA\[[\s\S]*?(?:\]\]>|$(?![\s\S]))|<\?[\s\S]*?(?:\?>|$(?![\s\S]))|<![^<>[]*(?:\[[\s\S]*?\]\s*)?>|<(\/?)([^\s<>\/?!"'=]+)((?:"[^"<]*"|'[^'<]*'|[^<>"'])*)>?/g;
const ENTITIES = new Map([["lt", "<"], ["gt", ">"], ["amp", "&"], ["quot", "\""], ["apos", "'"]]);

export function readXml(text: string): XmlElement[] {
  const root: XmlElement = { name: "", start: 0, end: text.length, children: [], comment: "" };
  const open = [root];
  let above: string[] = [];
  let last: Last = { element: undefined, end: 0 };
  for (const match of text.matchAll(PIECES)) {
    const [piece, comment, slash, name, rest] = match;
    const end = match.index + piece.length;
    const between = text.slice(last.end, match.index);
    if (comment !== undefined) {
      const isNext = last.element !== undefined && /^[ \t]*$/.test(between) && /^[ \t]*(?:\r|\n|$(?![\s\S]))/.test(text.slice(end, end + 200));
      const words = commentText(comment);
      if (isNext && last.element && !hasBreak(piece)) {
        last.element.comment = join(last.element.comment, words);
        last = { element: last.element, end: end };
        continue;
      }
      above = isApart(between) ? [words] : [...above, words];
    } else if (name && !slash) {
      const element: XmlElement = { name: name, start: match.index, end: end, children: [], comment: isApart(between) ? "" : above.reduce(join, "") };
      open[open.length - 1].children.push(element);
      above = [];
      if (!rest.trimEnd().endsWith("/")) {
        open.push(element);
      }
      last = { element: element, end: end };
      continue;
    } else if (name) {
      above = [];
      const index = open.findLastIndex(function hasName(element) { return element.name === name; });
      if (index > 0) {
        for (const element of open.splice(index)) {
          element.end = end;
        }
        const closed = open[open.length - 1].children.at(-1);
        addDocumentation(open, closed, text);
        last = { element: closed, end: end };
        continue;
      }
    }
    last = { element: undefined, end: end };
  }
  for (const element of open) {
    element.end = text.length;
  }
  return root.children;
}

/** The elements as an XML extension reports them, so colors and notes stay when one is installed or removed. */
export function readXmlSymbols(text: string): MapSymbol[] {
  const starts = lineStarts(text);
  function toSymbol({ name, start, end, children }: XmlElement): MapSymbol {
    const range = { start: positionAt(starts, start), end: positionAt(starts, end) };
    return { name: name, detail: "", kind: "Field", range: range, nameRange: range, children: children.map(toSymbol) };
  }
  return readXml(text).map(toSymbol);
}

/** Puts the comments on the symbols, also when another extension reported those. */
export function addXmlComments(text: string, symbols: MapSymbol[]): void {
  const starts = lineStarts(text);
  const comments = new Map<number, string>();
  function collect({ start, comment, children }: XmlElement): void {
    comments.set(start, comment);
    children.forEach(collect);
  }
  readXml(text).forEach(collect);
  function add(symbol: MapSymbol): void {
    symbol.comment = comments.get(starts[symbol.range.start.line] + symbol.range.start.character) ?? "";
    symbol.children.forEach(add);
  }
  symbols.forEach(add);
}

/** An xs:documentation is about the element around its xs:annotation. */
function addDocumentation(open: XmlElement[], closed: XmlElement | undefined, text: string): void {
  const owner = open.at(-2);
  if (closed && owner?.name && localName(closed) === "documentation" && localName(open[open.length - 1]) === "annotation") {
    const inside = text.slice(closed.start, closed.end).replace(/^<[^>]*>|<\/[^<]*$/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>|<[^>]*>/g, "$1");
    owner.comment = join(owner.comment, plainText(decode(inside)));
  }
}

function localName({ name }: XmlElement): string {
  return name.slice(name.indexOf(":") + 1);
}

/** Empty for XML that is commented out, and for lines without words. */
function commentText(comment: string): string {
  return /<[\w\/!?]/.test(comment) ? "" : plainText(comment);
}

/** Without the indentation that all lines share. */
function plainText(text: string): string {
  const [first, ...rest] = text.split(/\r\n|\r|\n/);
  const indent = Math.min(...rest.filter(hasWords).map(function indentOf(line) { return line.search(/\S/); }), 1000);
  const lines = [first.trim(), ...rest.map(function dedent(line) { return line.slice(indent).trimEnd(); })];
  return hasWords(text) ? lines.join("\n").replace(/^\n+|\n+$/g, "") : "";
}

function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

function join(before: string, text: string): string {
  return before && text ? before + "\n" + text : before + text;
}

function hasBreak(text: string): boolean {
  return /[\r\n]/.test(text);
}

/** An empty line, or anything other than space, between a comment and what is below it. */
function isApart(between: string): boolean {
  return between.trim() !== "" || (between.match(/\r\n|\r|\n/g)?.length ?? 0) > 1;
}

function decode(text: string): string {
  return text.replace(/&(\w+);/g, function character(entity: string, name: string) { return ENTITIES.get(name) ?? entity; });
}
