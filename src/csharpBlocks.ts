// Finds what a closing brace in C# belongs to. No VS Code dependency, so it can be unit tested.
import { plainCode, REGION_MARK } from "./csharpTokens";
import { lineStarts } from "./positionReader";

export interface BlockEnd {
  /** The line of the closing brace, and where that line ends. */
  line: number;
  character: number;
  /** Such as "class Orders", "Submit", or "if (order is null)". */
  label: string;
}

const MAX_LENGTH = 60;

const MODIFIERS = /^(?:(?:public|private|protected|internal|static|abstract|sealed|partial|readonly|ref|unsafe|file|new|async|override|virtual|extern|required)\s+)+/;
// These read a header of which the text between brackets is left out, so Submit(int id) is Submit().
const TYPE = /^(?:class|struct|interface|enum|namespace|record(?: struct| class)?) [^\s(:]+/;
const STATEMENT = /^(?:(?:else )?if ?\(\)|(?:await )?(?:using|foreach) ?\(\)|(?:for|while|switch|lock|fixed) ?\(\)|catch(?: ?\(\))?(?: when ?\(\))?|else|do|try|finally|checked|unchecked|unsafe|(?:case\b|default ?:).*:)$/;
const ACCESSOR = /^(?:get|set|init|add|remove)$/;
/** A lambda, a list of values, a pattern, or a switch or with expression. */
const VALUE = /=(?!=)|\b(?:is|and|or|not|switch|with|return|throw|yield|await|delegate)\b/;
const METHOD = /(operator ?[^\s(]+|[~\p{L}_@][\p{L}\p{N}_.@]*(?:<[^()]*>)?) ?\(\)$/u;
const PROPERTY = / (?:[\p{L}_@][\p{L}\p{N}_.<>,@]*\.)?(this|[\p{L}_@][\p{L}\p{N}_]*)(?: ?\[\])?$/u;

/** The ends of blocks with more lines than this between their braces. */
export function readCSharpBlockEnds(text: string, moreThan: number): BlockEnd[] {
  const code = plainCode(text);
  const starts = lineStarts(text);
  const ends = new Map<number, BlockEnd>();
  const open: Array<{ index: number; line: number }> = [];
  let line = 0;
  for (const { index, 0: brace } of code.matchAll(/[{}]/g)) {
    while (line + 1 < starts.length && starts[line + 1] <= index) {
      line++;
    }
    if (brace === "{") {
      open.push({ index: index, line: line });
      continue;
    }
    const start = open.pop();
    if (!start || line - start.line - 1 <= moreThan) {
      continue;
    }
    const lineEnd = starts[line] + text.slice(starts[line], starts[line + 1]).trimEnd().length;
    // Code after the brace says enough, and so does a comment.
    const label = /^[)\];,\s]*$/.test(text.slice(index + 1, lineEnd)) ? labelOf(text, code, start.index) : undefined;
    if (label) {
      ends.set(line, { line: line, character: lineEnd - starts[line], label: label });
    }
  }
  return [...ends.values()];
}

function labelOf(text: string, code: string, brace: number): string | undefined {
  const start = headerStart(code, brace);
  let full = "";
  let short = "";
  let depth = 0;
  for (let i = start; i < brace; i++) {
    const character = code[i];
    // Comments are spaces in the code, but strings are read from the text.
    full += /\s/.test(character) ? " " : text[i];
    depth -= ")]".includes(character) ? 1 : 0;
    short += depth === 0 ? character : "";
    depth += "([".includes(character) ? 1 : 0;
  }
  short = tidy(short).replace(/^(?:\[\] ?)+/, "").replace(/,\s+/g, ",");
  if (STATEMENT.test(short)) {
    return shorten(tidy(full));
  }
  const isCreated = /^new [^ ]+$/.test(short);
  const member = short.replace(MODIFIERS, "").replace(/ where .*$/, "").replace(/\) ?: ?(?:base|this) ?\(\)$/, ")");
  const type = TYPE.exec(member);
  if (type || ACCESSOR.test(member)) {
    return shorten(type ? type[0] : member);
  }
  if (isCreated || VALUE.test(member)) {
    return undefined;
  }
  const name = METHOD.exec(member) ?? PROPERTY.exec(member);
  return name ? shorten(name[1]) : undefined;
}

/** Goes back from the brace to the end of what is before its member or statement. */
function headerStart(code: string, brace: number): number {
  let depth = 0;
  for (let i = brace - 1; i >= 0; i--) {
    const character = code[i];
    if (")]".includes(character)) {
      depth++;
    } else if ("([".includes(character)) {
      if (depth === 0) {
        return i + 1;
      }
      depth--;
    } else if (depth === 0 && (";{}" + REGION_MARK).includes(character)) {
      return i + 1;
    }
  }
  return 0;
}

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function shorten(text: string): string {
  return text.length > MAX_LENGTH ? text.slice(0, MAX_LENGTH - 1).trimEnd() + "\u2026" : text;
}
