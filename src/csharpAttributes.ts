// Finds the attributes in C#, such as [HttpGet("orders")]. No VS Code dependency, so it can be unit tested.
import { plainCode, REGION_MARK } from "./csharpTokens";
import { Range } from "./mapModel";
import { PositionReader } from "./positionReader";

/** What an attribute can come after. Anything else in front of a [ makes it an index, such as items[0]. */
const BEFORE = "{};(,=" + REGION_MARK;
const TARGET = /(?:assembly|module|field|event|method|param|property|return|type|typevar)\s*:(?!:)\s*/y;
const NAME = /[\p{L}_@][\p{L}\p{N}_]*(?:\s*(?:\.|::)\s*[\p{L}_@][\p{L}\p{N}_]*)*/uy;
const SPACE = /\s*/y;
/** The start of what an attribute is about. Not a pattern, such as [first] or [first, second]. */
const MEMBER = /(?!(?:when|and|or|is|as|switch|with)\b)[\p{L}_@(~[]/uy;

export function readCSharpAttributes(text: string): Range[] {
  const code = plainCode(text);
  const positions = new PositionReader(text);
  const ranges: Range[] = [];
  let canStart = true;
  for (let i = 0; i < code.length; i++) {
    const character = code[i];
    if (/\s/.test(character)) {
      continue;
    }
    const end = canStart && character === "[" ? endOfAttribute(text, code, i) : undefined;
    if (end !== undefined) {
      ranges.push({ start: positions.at(i), end: positions.at(end) });
      i = end - 1;
    } else {
      canStart = BEFORE.includes(character);
    }
  }
  return ranges;
}

/** Undefined when the brackets hold something else, such as a list or the key of a dictionary. */
function endOfAttribute(text: string, code: string, start: number): number | undefined {
  let i = skip(SPACE, code, start + 1);
  const first = skip(TARGET, code, i);
  const hasTarget = first > i;
  i = first;
  for (;;) {
    const name = i;
    i = skip(NAME, code, i);
    if (i === name || /["'$]|@["$]/.test(text.slice(name, name + 2))) {
      return undefined;
    }
    i = skip(SPACE, code, i);
    if (code[i] === "<") {
      i = skip(SPACE, code, closing(code, i, "<", ">"));
    }
    if (code[i] === "(") {
      i = skip(SPACE, code, closing(code, i, "(", ")"));
    }
    if (code[i] === ",") {
      i = skip(SPACE, code, i + 1);
    } else if (code[i] !== "]") {
      return undefined;
    }
    if (code[i] === "]") {
      const end = i + 1;
      return hasTarget || skip(MEMBER, code, skip(SPACE, code, end)) > skip(SPACE, code, end) ? end : undefined;
    }
  }
}

function closing(code: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    if (code[i] === open) {
      depth++;
    } else if (code[i] === close && --depth === 0) {
      return i + 1;
    }
  }
  return code.length;
}

/** The end of the pattern when it is at this place, or else the place itself. */
function skip(pattern: RegExp, code: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(code) ? pattern.lastIndex : at;
}
