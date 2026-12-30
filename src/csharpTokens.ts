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
