import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

/** A file as a commit or the index has it. */
export interface GitEntry {
  mode: string;
  object: string;
}

const LOCK_TRIES = 5;
const LOCK_WAIT = 300;

/** Runs Git for what the API of the Git extension can't do. Paths are relative to the root. */
export class Git {
  constructor(private readonly program: string, private readonly root: string) {}

  /** The file in a commit. Undefined when it isn't in there. */
  async entryIn(commit: string | undefined, path: string): Promise<GitEntry | undefined> {
    if (!commit) {
      return undefined;
    }
    const [line] = splitNull(await this.run(["ls-tree", "--full-tree", "-z", commit, "--", path]));
    const [mode, , object] = line?.split("\t")[0].split(" ") ?? [];
    return line ? { mode: mode, object: object } : undefined;
  }

  /** The content as Git would write it to disk, with the right line endings and filters such as LFS. */
  contentIn(commit: string, path: string): Promise<Buffer> {
    return this.run(["cat-file", "--filters", commit + ":" + path]);
  }

  /** What is staged for these files. */
  async indexOf(paths: string[]): Promise<string[]> {
    return splitNull(await this.run(["--literal-pathspecs", "ls-files", "-s", "-z", "--", ...paths]));
  }

  /** Replaces what is staged for these files by entries from indexOf. */
  async setIndex(paths: string[], before: string[], after: string[]): Promise<void> {
    const removed = before.concat(after)[0]?.split(" ")[1].replace(/./g, "0");
    if (!removed) {
      return;
    }
    const lines = [...paths.map(function remove(path) { return `0 ${removed}\t${path}`; }), ...after];
    await this.change(["update-index", "-z", "--index-info"], lines.join("\0") + "\0");
  }

  /** Lets Git know a file without staging its content, so it isn't a new file. */
  async track(path: string): Promise<void> {
    await this.change(["--literal-pathspecs", "add", "-N", "-f", "--", path]);
  }

  /** Waits a moment when another Git command is working. */
  private async change(args: string[], input?: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.run(args, input);
        return;
      } catch (error) {
        if (attempt === LOCK_TRIES || !String(error).includes("index.lock")) {
          throw error;
        }
        await wait(LOCK_WAIT);
      }
    }
  }

  private run(args: string[], input = ""): Promise<Buffer> {
    const { program, root } = this;
    return new Promise(function start(resolve, reject) {
      const child = spawn(program, args, { cwd: root, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" }, windowsHide: true });
      const output: Buffer[] = [];
      let errors = "";
      child.stdout.on("data", function add(part: Buffer) { output.push(part); });
      child.stderr.on("data", function add(part: Buffer) { errors += part; });
      // Git can stop before it reads its input. The exit code says why.
      child.stdin.on("error", function ignore() { /* see close */ });
      child.on("error", reject);
      child.on("close", function done(code) {
        if (code === 0) {
          resolve(Buffer.concat(output));
        } else {
          reject(new Error(errors.trim() || "Git stopped with code " + code));
        }
      });
      child.stdin.end(input);
    });
  }
}

export function toIndexLine(entry: GitEntry, path: string): string {
  return `${entry.mode} ${entry.object} 0\t${path}`;
}

function splitNull(output: Buffer): string[] {
  return output.toString("utf8").split("\0").filter(Boolean);
}
