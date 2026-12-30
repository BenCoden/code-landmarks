// Reads #region lines from C#. The C# extension doesn't report them.
import { Region } from "./mapModel";
import { readTokens } from "./csharpTokens";
import { PositionReader } from "./positionReader";

const START = /^\s*#\s*region\b\s*(.*?)\s*$/;
const END = /^\s*#\s*endregion\b/;

export function readCSharpRegions(text: string): Region[] {
  const positions = new PositionReader(text);
  const regions: Region[] = [];
  const open: Region[] = [];
  // Comments and strings are read too, so a #region inside one is skipped.
  for (const match of readTokens(text)) {
    const token = match[0];
    const start = START.exec(token);
    if (start) {
      const position = positions.at(match.index + token.indexOf("#"));
      const region = { name: start[1] || "Unnamed region", range: { start: position, end: position } };
      regions.push(region);
      open.push(region);
    } else if (END.test(token)) {
      const region = open.pop();
      if (region) {
        region.range.end = positions.at(match.index + token.length);
      }
    }
  }
  // Without an #endregion, the region goes on to the end of the file.
  for (const region of open) {
    region.range.end = positions.at(text.length);
  }
  return regions;
}
