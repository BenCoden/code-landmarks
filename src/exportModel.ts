// The file for export and import. No VS Code API calls, so it can be unit tested.
import { Anchor } from "./anchor";
import type { ColorName } from "./colors";
import type { StoredMarks, StoredMember, StoredHighlight } from "./markStore";
import type { Note } from "./noteModel";

const FORMAT = "code-notes-map";
const VERSION = 1;
const PLACES = ["member", "line", "file", "project"];

/** A note with a path instead of a URI, so it works on another machine. */
export interface SharedNote extends Omit<Note, "uri"> {
  path?: string;
}

/** Paths are relative to the repository and use forward slashes. */
export interface Shared {
  notes: SharedNote[];
  marks: Record<string, StoredMarks>;
  /** Colors of files and folders. Missing in exports from before 0.14. */
  files: Record<string, ColorName>;
}

export function writeShared(shared: Shared): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, ...shared }, undefined, 2) + "\n";
}

/** Throws an error with a message for the user when the text is not an export. Leaves out entries that are not complete. */
export function readShared(text: string, isColor: (value: unknown) => boolean): Shared {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (!isRecord(data) || data.format !== FORMAT) {
    throw new Error("This file is not an export from Code Notes & Map.");
  }
  if (data.version !== VERSION) {
    throw new Error("This file is from a newer version of Code Notes & Map. Update the extension first.");
  }
  const marks: Record<string, StoredMarks> = {};
  for (const [path, value] of Object.entries(isRecord(data.marks) ? data.marks : {})) {
    if (isInsidePath(path) && isRecord(value)) {
      marks[path] = {
        members: listOf(value.members).filter(function isMember(item): item is StoredMember {
          return isRecord(item) && typeof item.id === "string" && isColor(item.color) && (item.anchor === undefined || isAnchor(item.anchor));
        }),
        highlights: listOf(value.highlights).filter(function isHighlight(item): item is StoredHighlight {
          return isRecord(item) && isColor(item.color) && isAnchor(item.anchor);
        })
      };
    }
  }
  const files: Record<string, ColorName> = {};
  for (const [path, color] of Object.entries(isRecord(data.files) ? data.files : {})) {
    if (isInsidePath(path) && isColor(color)) {
      files[path] = color as ColorName;
    }
  }
  return {
    notes: listOf(data.notes).filter(function isNote(item): item is SharedNote {
      return isRecord(item) && typeof item.id === "string" && typeof item.text === "string" && isColor(item.color)
        && PLACES.includes(String(item.place)) && hasPlace(item);
    }),
    marks: marks,
    files: files
  };
}

function hasPlace(note: Record<string, unknown>): boolean {
  if (note.place === "project") {
    return true;
  }
  const hasFile = typeof note.path === "string" && isInsidePath(note.path);
  return hasFile && (note.place === "file" || isAnchor(note.anchor)) && (note.place !== "member" || typeof note.memberId === "string");
}

/** A path that stays inside the repository. */
function isInsidePath(path: string): boolean {
  return path !== "" && !/^\/|\\|^[a-z]:/i.test(path) && !path.split("/").includes("..");
}

function isAnchor(value: unknown): value is Anchor {
  return isRecord(value) && isRecord(value.range) && isPosition(value.range.start) && isPosition(value.range.end)
    && Array.isArray(value.lines) && value.lines.length > 0 && value.lines.every(isText) && isText(value.before) && isText(value.after);
}

function isPosition(value: unknown): boolean {
  return isRecord(value) && Number.isInteger(value.line) && Number.isInteger(value.character) && Number(value.line) >= 0 && Number(value.character) >= 0;
}

function isText(value: unknown): boolean {
  return typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** What an import does to a list: new items are added, and items that differ replace what is there when allowed. */
export interface Merge<T> {
  items: T[];
  added: number;
  /** Items that are here and in the file, but not the same. */
  different: number;
}

export function merge<T>(here: T[], incoming: T[], keyOf: (item: T) => string, contentOf: (item: T) => string, replace: boolean): Merge<T> {
  const items = [...here];
  const places = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    places.set(keyOf(item), index);
  }
  let added = 0;
  let different = 0;
  for (const item of incoming) {
    const place = places.get(keyOf(item));
    if (place === undefined) {
      places.set(keyOf(item), items.length);
      items.push(item);
      added++;
    } else if (contentOf(items[place]) !== contentOf(item)) {
      different++;
      if (replace) {
        items[place] = item;
      }
    }
  }
  return { items: items, added: added, different: different };
}

export function noteKey(note: { id: string }): string {
  return note.id;
}

export function noteContent(note: { text: string; color: string }): string {
  return note.color + "\n" + note.text;
}

/** Among members with the same name, the number in the id can be different on each machine. */
export function memberKey(member: StoredMember): string {
  return member.repeats && member.anchor ? JSON.stringify([member.anchor.lines, member.anchor.before, member.anchor.after]) : member.id;
}

/** The code itself, because its line can be different on each machine. */
export function highlightKey(highlight: StoredHighlight): string {
  const { range, lines, before, after } = highlight.anchor;
  return JSON.stringify([range.start.character, range.end.character, lines, before, after]);
}

export function colorOf(mark: { color: string }): string {
  return mark.color;
}
