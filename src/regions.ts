// Finds the regions a file is divided into. No VS Code API calls, so it can be unit tested.
import { readCSharpRegions } from "./csharpRegions";
import { Region } from "./mapModel";

/** One reader for each language, by VS Code language id. */
const READERS = new Map<string, (text: string) => Region[]>([
  ["csharp", readCSharpRegions]
]);

/** The regions in file order. Empty for languages without a reader. */
export function readRegions(language: string, text: string): Region[] {
  return READERS.get(language)?.(text) ?? [];
}
