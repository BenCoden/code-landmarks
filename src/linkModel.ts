// Finds [[links]] in comments, and the places they are about. No VS Code API calls, so it can be unit tested.
import { readTokens } from "./csharpTokens";
import { MapSymbol, Range, Region } from "./mapModel";
import { PositionReader } from "./positionReader";

export interface CodeLink {
  /** What is between the brackets, such as OrderService.cs#Total */
  target: string;
  range: Range;
}

/** A link to a file, a name, or both. */
export interface Target {
  /** The end of a path in the workspace. */
  file?: string;
  /** A member, such as Total or OrderService.Total */
  member?: string;
  heading?: string;
}

export interface Place {
  /** As it can be written in a link. */
  name: string;
  isHeading: boolean;
  range: Range;
}

const LINK = /\[\[([^[\]\r\n]+)\]\]/g;
const UNFINISHED = /\[\[([^[\]\r\n]*)$/;

/** One reader for each language, by VS Code language id. */
const READERS = new Map<string, (text: string) => CodeLink[]>([
  ["csharp", readCSharpLinks]
]);

export const LINK_LANGUAGES = [...READERS.keys()];

export function readLinks(language: string, text: string): CodeLink[] {
  return READERS.get(language)?.(text) ?? [];
}

function readCSharpLinks(text: string): CodeLink[] {
  const positions = new PositionReader(text);
  const links: CodeLink[] = [];
  for (const comment of readTokens(text)) {
    if (!isComment(comment[0])) {
      continue;
    }
    for (const match of comment[0].matchAll(LINK)) {
      const start = comment.index + match.index;
      links.push({ target: match[1].trim(), range: { start: positions.at(start), end: positions.at(start + match[0].length) } });
    }
  }
  return links;
}

/** What is typed after [[ in a comment, up to this place in the text. Undefined anywhere else. */
export function unfinishedLink(text: string, offset: number): string | undefined {
  const typed = UNFINISHED.exec(text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset))?.[1];
  if (typed === undefined) {
    return undefined;
  }
  for (const token of readTokens(text)) {
    if (token.index < offset && offset <= token.index + token[0].length) {
      return isComment(token[0]) ? typed : undefined;
    }
  }
  return undefined;
}

function isComment(token: string): boolean {
  return token.startsWith("//") || token.startsWith("/*");
}

/** The ways to read a link, the most likely one first. */
export function readTarget(target: string): Target[] {
  const hash = target.indexOf("#");
  const file = (hash === -1 ? target : target.slice(0, hash)).trim().replaceAll("\\", "/");
  const name = hash === -1 ? "" : target.slice(hash + 1).trim();
  if (hash === 0) {
    return name ? [{ heading: name }] : [];
  }
  const inFile = isFilePath(file) ? [{ file: file }] : [];
  if (hash === -1) {
    return [{ member: target.trim() }, ...inFile];
  }
  return inFile.map(function withName(part) { return name ? { ...part, member: name, heading: name } : part; });
}

/** Only the end of a path in the workspace: no address, no full path, no folder above, and no search pattern. */
function isFilePath(path: string): boolean {
  return /^[^:*?{}<>|"]+\.[^:*?{}<>|"/]+$/.test(path) && path.split("/").every(function isName(part) { return !/^\.{0,2}$/.test(part); });
}

/** The members and headings of a file, in file order. */
export function placesOf(symbols: MapSymbol[], headings: Region[]): Place[] {
  const places: Place[] = headings.map(function toPlace({ name, range }) { return { name: name, isHeading: true, range: range }; });
  function add(parent: string, { name, nameRange, children }: MapSymbol): void {
    const full = (parent ? parent + "." : "") + name;
    places.push({ name: full, isHeading: false, range: nameRange });
    children.forEach(add.bind(null, full));
  }
  symbols.forEach(add.bind(null, ""));
  return places.sort(function compare(a, b) { return a.range.start.line - b.range.start.line; });
}

export function findPlaces(places: Place[], { member, heading }: Target): Place[] {
  return places.filter(function matches({ name, isHeading }) {
    return isHeading
      ? heading !== undefined && name.toLowerCase() === heading.toLowerCase()
      : member !== undefined && ("." + withoutTypes(name)).endsWith("." + withoutTypes(member));
  });
}

/** Without type parameters, so List<T> can be written as List. */
function withoutTypes(name: string): string {
  return name.replace(/<.*?>+/g, "").replace(/\(.*$/, "");
}

/** Every place as it can be suggested: a member by its own name, or with its type when others have the same name. */
export function suggestionsOf(places: Place[], prefix = "#"): Map<string, Place> {
  const names = new Map<string, Place>();
  for (const place of places) {
    const parts = withoutTypes(place.name).split(".");
    // Overloads have the same name, whatever is in front of it.
    const least = findPlaces(places, { member: place.name }).length;
    let count = 1;
    while (count < parts.length && findPlaces(places, { member: parts.slice(-count).join(".") }).length > least) {
      count++;
    }
    const name = place.isHeading ? prefix + place.name : parts.slice(-count).join(".");
    if (!names.has(name) && !/[[\]]/.test(name)) {
      names.set(name, place);
    }
  }
  return names;
}
