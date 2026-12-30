// Turns the XML of a C# documentation comment into text. Comments with mistakes in their XML keep their text.
import { DocPart, DocSection } from "./comments";

/** The tags that start a section, in the order they are shown. */
const LABELS = new Map([
  ["summary", ""],
  ["inheritdoc", ""],
  ["typeparam", "Type parameter"],
  ["param", "Parameter"],
  ["returns", "Returns"],
  ["value", "Value"],
  ["exception", "Throws"],
  ["remarks", "Remarks"],
  ["example", "Example"],
  ["seealso", "See also"]
]);
const ORDER = [...LABELS.keys()];
/** Tags of which only the text inside is shown. */
const IGNORED = new Set(["description", "b", "strong", "i", "em", "u", "a", "note", "include", "permission", "ul", "ol", "tt"]);

// A comment, CDATA, a tag, text, or a < that doesn't start any of these.
const PIECES = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+|</g;
const ATTRIBUTE = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES = new Map([["lt", "<"], ["gt", ">"], ["amp", "&"], ["quot", "\""], ["apos", "'"]]);

interface Section extends DocSection {
  tag: string;
}

export function readDoc(xml: string): DocSection[] {
  const sections: Section[] = [];
  let section = start("summary", "");
  let style: DocPart["style"] = "text";
  /** What an open link shows when there is no text in it. */
  let target = "";

  function start(tag: string, name: string): Section {
    const next = { tag: tag, label: LABELS.get(tag) ?? "", name: name, parts: [] };
    sections.push(next);
    return next;
  }

  function add(text: string, as: DocPart["style"] = style): void {
    const last = section.parts.at(-1);
    if (last?.style === as && as !== "break") {
      last.text += text;
    } else {
      section.parts.push({ style: as, text: text });
    }
    if (text.trim()) {
      target = "";
    }
  }

  for (const [piece, data, slash, name, attributeText, selfClosing] of xml.matchAll(PIECES)) {
    if (piece.startsWith("<!--")) {
      continue;
    }
    if (!name) {
      add(data ?? decode(piece));
      continue;
    }
    const tag = name.toLowerCase();
    const attributes = readAttributes(attributeText);
    const link = attributes.get("cref") ?? attributes.get("langword") ?? attributes.get("name") ?? attributes.get("href") ?? "";
    const isLoose = section.tag === "summary" && !section.parts.some(hasText);
    if (LABELS.has(tag) && (tag !== "seealso" || isLoose || section.tag === "seealso")) {
      style = "text";
      if (slash) {
        section = start("summary", "");
      } else if (tag === "inheritdoc") {
        section = start(tag, "");
        add(link ? "The comment is inherited from " : "The comment is inherited.");
        if (link) {
          add(link, "code");
        }
        section = start("summary", "");
      } else {
        section = start(tag, link);
        if (selfClosing) {
          section = start("summary", "");
        }
      }
      continue;
    }
    switch (tag) {
      case "see":
      case "seealso":
      case "paramref":
      case "typeparamref":
        if (slash ? target : selfClosing) {
          add(slash ? target : link, "code");
        }
        target = slash || selfClosing ? "" : link;
        break;
      case "c":
        style = slash || selfClosing ? "text" : "code";
        break;
      case "code":
        style = slash || selfClosing ? "text" : "block";
        break;
      case "para":
      case "p":
        add("", "break");
        add("", "break");
        break;
      case "br":
        add("", "break");
        break;
      case "item":
      case "li":
      case "listheader":
        if (!slash) {
          add("", "break");
          add("\u2022 ", "text");
        }
        break;
      case "list":
        add("", "break");
        break;
      case "term":
        if (slash) {
          add(": ", "text");
        }
        break;
      default:
        if (!IGNORED.has(tag)) {
          // Not a tag, but code that isn't escaped, such as List<int>.
          add(piece);
        }
    }
  }
  return sections.filter(isShown).sort(compareSections).map(function plain({ label, name, parts }) { return { label: label, name: name, parts: parts }; });
}

function hasText(part: DocPart): boolean {
  return part.text.trim() !== "";
}

function isShown(section: Section): boolean {
  return section.parts.some(hasText) || (section.name !== "" && (section.tag === "exception" || section.tag === "seealso"));
}

function compareSections(a: Section, b: Section): number {
  return ORDER.indexOf(a.tag) - ORDER.indexOf(b.tag);
}

function readAttributes(text: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name, double, single] of text.matchAll(ATTRIBUTE)) {
    const value = decode(double ?? single);
    // Such as T:System.Collections.Generic.List{T}.
    attributes.set(name.toLowerCase(), name.toLowerCase() === "cref" ? value.replace(/^[A-Z!]:/, "").replaceAll("{", "<").replaceAll("}", ">") : value);
  }
  return attributes;
}

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, function character(entity: string, decimal?: string, hex?: string, name?: string) {
    if (name) {
      return ENTITIES.get(name) ?? entity;
    }
    const code = decimal ? parseInt(decimal, 10) : parseInt(hex ?? "", 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}
