// The parts of C# code that are not code itself. Used to skip them, or to read them.

const TOKENS = new RegExp([
  /^[ \t]*#[^\r\n]*/,                                                             // #region, #if, ...
  /\/\/[^\r\n]*/,                                                                 // comment
  /\/\*[\s\S]*?(?:\*\/|$(?![\s\S]))/,                                             // block comment
  /\$*("{3,})[\s\S]*?\1"*/,                                                       // """raw"""
  /(?:@\$?|\$@)"[^"]*(?:""[^"]*)*"/,                                              // @"verbatim"
  /\$"(?:\\.|\{\{|\{(?:"(?:\\.|[^"\\\r\n])*"|[^{}"\r\n])*\}|[^"\\\r\n{])*"/,      // $"{interpolated}"
  /"(?:\\.|[^"\\\r\n])*"/,                                                        // "string"
  /'(?:\\.|[^'\\\r\n])+'/                                                         // 'c'
].map(function source(token) { return token.source; }).join("|"), "gm");

/** The comments, strings, and lines that start with #, in file order. */
export function readTokens(text: string): IterableIterator<RegExpMatchArray & { index: number }> {
  return text.matchAll(TOKENS) as IterableIterator<RegExpMatchArray & { index: number }>;
}

/** Stands for a #region or #endregion line in the text of `plainCode`. */
export const REGION_MARK = "\0";

const REGION_LINE = /^\s*#\s*(?:end)?region\b/;

/** The text with comments as spaces and strings as letters, so brackets and semicolons in them don't count. */
export function plainCode(text: string): string {
  let code = "";
  let end = 0;
  for (const match of readTokens(text)) {
    code += text.slice(end, match.index) + plainToken(match[0]);
    end = match.index + match[0].length;
  }
  return code + text.slice(end);
}

function plainToken(token: string): string {
  if (REGION_LINE.test(token)) {
    return REGION_MARK + " ".repeat(token.length - 1);
  }
  const isText = !/^(?:\/\/|\/\*|\s*#)/.test(token);
  return token.replace(/[^\r\n]/g, isText ? "x" : " ");
}
