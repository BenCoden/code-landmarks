// Reads the attributes of XML elements, which the XML extension doesn't report. No VS Code API calls, so it can be unit tested.
import { Attribute, MapSymbol } from "./mapModel";

const LANGUAGES = new Set(["xml", "xsl"]);
const TAG_NAME = /<[^\s<>\/?!"'=]+/y;
// A value without its closing quote ends at the next tag, so XML that is still being typed can be read.
const ATTRIBUTE = /\s*([^\s<>\/"'=]+)(?:\s*=\s*("[^"<]*"?|'[^'<]*'?|[^\s<>\/"']+)?)?/y;
/** Shown first, because they tell elements with the same name apart. */
const FIRST = ["name", "id", "key"];
/** Longer than a row can show. */
const MAX_LENGTH = 300;

/** Adds the attributes to the symbols of an XML file. Does nothing for other languages. */
export function addAttributes(language: string, text: string, symbols: MapSymbol[]): void {
  if (LANGUAGES.has(language)) {
    addTo(symbols, text, lineStarts(text));
  }
}

function addTo(symbols: MapSymbol[], text: string, starts: number[]): void {
  for (const symbol of symbols) {
    const { line, character } = symbol.range.start;
    symbol.attributes = readAttributes(text, starts[line] + character);
    addTo(symbol.children, text, starts);
  }
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    starts.push(match.index + match[0].length);
  }
  return starts;
}

/** The attributes of the start tag at a place in the text, in file order. */
export function readAttributes(text: string, offset: number): Attribute[] {
  const attributes: Attribute[] = [];
  TAG_NAME.lastIndex = offset;
  if (!TAG_NAME.test(text)) {
    return attributes;
  }
  ATTRIBUTE.lastIndex = TAG_NAME.lastIndex;
  for (let match = ATTRIBUTE.exec(text); match; match = ATTRIBUTE.exec(text)) {
    const value = match[2]?.replace(/\s+/g, " ").trim();
    attributes.push({ name: match[1], text: value ? match[1] + "=" + value : match[1] });
  }
  return attributes;
}

/** The attributes on one line, with those that identify the element first. */
export function summarize(attributes: Attribute[]): string {
  const summary = [...attributes].sort(compareImportance).map(textOf).join(" ");
  return summary.length > MAX_LENGTH ? summary.slice(0, MAX_LENGTH) + "\u2026" : summary;
}

export function textOf(attribute: Attribute): string {
  return attribute.text;
}

function compareImportance(a: Attribute, b: Attribute): number {
  return rank(a) - rank(b);
}

/** Ignores case and prefix, so x:Name in XAML counts as a name. */
function rank(attribute: Attribute): number {
  const name = attribute.name.slice(attribute.name.indexOf(":") + 1).toLowerCase();
  const index = FIRST.indexOf(name);
  return index === -1 ? FIRST.length : index;
}
