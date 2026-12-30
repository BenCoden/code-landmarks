import { Position } from "./mapModel";

/** Turns places in a text into positions. Ask for them in file order. */
export class PositionReader {
  private line = 0;
  private lineStart = 0;

  constructor(private readonly text: string) {}

  at(offset: number): Position {
    for (let next = this.nextLine(); next !== undefined && next <= offset; next = this.nextLine()) {
      this.line++;
      this.lineStart = next;
    }
    return { line: this.line, character: offset - this.lineStart };
  }

  private nextLine(): number | undefined {
    const end = this.text.indexOf("\n", this.lineStart);
    return end === -1 ? undefined : end + 1;
  }
}

/** Where each line starts. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    starts.push(match.index + match[0].length);
  }
  return starts;
}
