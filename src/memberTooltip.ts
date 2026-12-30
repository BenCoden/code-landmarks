// The pop-up of a member on the map, as Markdown. No VS Code API calls, so it can be unit tested.
import { DocPart, DocSection, InlineComment, MemberComments } from "./comments";

const MAX_COMMENTS = 10;
const MAX_LINES = 10;
const RULE = "\n\n---\n\n";
const SPACE = "&nbsp;";

/** The texts of the member and its notes, and then what its comments say. */
export function memberTooltip(texts: string[], { sections, inline }: MemberComments): string {
  return [
    texts.map(escapeLines).join("\n\n"),
    sections.map(describeSection).join("\n\n"),
    describeInline(inline)
  ].filter(Boolean).join(RULE);
}

function describeSection({ label, name, parts }: DocSection): string {
  const title = [label, name && code(name)].filter(Boolean).join(" ");
  const text = describeParts(parts);
  if (!title) {
    return text;
  }
  // A code block needs lines of its own.
  return `**${label}**${name ? " " + code(name) : ""}${text ? (text.startsWith("`".repeat(3)) ? "\n\n" : ": ") + text : ""}`;
}

function describeParts(parts: DocPart[]): string {
  let result = "";
  for (const { style, text } of parts) {
    if (style === "break") {
      result = result && result.trimEnd() + (result.endsWith("\n") ? "\n\n" : "  \n");
    } else if (style === "block") {
      result = (result.trimEnd() + "\n\n" + codeBlock(text) + "\n\n").trimStart();
    } else if (style === "code") {
      result += code(text);
    } else {
      const words = escape(text.replace(/\s+/g, " "));
      result += result === "" || /\s$/.test(result) ? words.trimStart() : words;
    }
  }
  return result.trimEnd();
}

function describeInline(comments: InlineComment[]): string {
  const shown = comments.slice(0, MAX_COMMENTS).map(function describe({ line, lines }) {
    const text = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), "\u2026"] : lines;
    return `**Line ${line + 1}**: ` + escapeLines(text.join("\n"));
  });
  const more = comments.length - MAX_COMMENTS;
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join("  \n");
}

/** Keeps the lines and their indentation. */
function escapeLines(text: string): string {
  return text.split(/\r\n|\r|\n/).map(function escapeLine(line) {
    const words = line.trimStart();
    return SPACE.repeat(line.length - words.length) + (escape(words.trimEnd()) || SPACE);
  }).join("  \n");
}

/** As text only. With every sign written as a number, nothing becomes a link, an image, or HTML. */
function escape(text: string): string {
  return text.replace(/[!-/:-@[-`{-~]/g, function toNumber(sign) { return `&#${sign.charCodeAt(0)};`; });
}

function code(text: string): string {
  const words = text.replace(/\s+/g, " ").trim();
  if (!words) {
    return "";
  }
  const fence = "`".repeat(longestRun(words) + 1);
  return words.includes("`") ? `${fence} ${words} ${fence}` : fence + words + fence;
}

function codeBlock(text: string): string {
  const lines = text.replace(/^\s*\n|\s+$/g, "").split(/\r\n|\r|\n/);
  const indent = Math.min(...lines.filter(Boolean).map(function indentOf(line) { return line.length - line.trimStart().length; }), 100);
  const fence = "`".repeat(Math.max(3, longestRun(text) + 1));
  return [fence + "csharp", ...lines.map(function dedent(line) { return line.slice(indent); }), fence].join("\n");
}

function longestRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map(function lengthOf(run) { return run.length; }));
}
