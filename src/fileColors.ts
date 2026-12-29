import * as vscode from "vscode";
import { ColorName, colorLabel, isColorName, themeColor } from "./colors";

const KEY = "fileColors";

/** Milliseconds Git gets to register its own colors first. */
const GIT_DELAY = 1000;

/** Colors of files and folders, shown wherever VS Code shows their name: the Explorer, tabs, and Changes. */
export class FileColors implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.changed.event;

  private colors: Record<string, ColorName>;
  private readonly subscriptions: vscode.Disposable[] = [];
  private registration: vscode.Disposable;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly memory: vscode.Memento) {
    this.colors = { ...memory.get<Record<string, ColorName>>(KEY, {}) };
    this.registration = vscode.window.registerFileDecorationProvider(this);
    this.subscriptions.push(
      this.changed,
      vscode.workspace.onDidRenameFiles(this.onFilesRenamed, this),
      vscode.workspace.onDidChangeConfiguration(this.onConfigurationChanged, this)
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.registration.dispose();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  /**
   * On a changed file, VS Code uses the color of the extension that registered last. Git registers for each
   * repository it opens, so this registers again after it. The letter from Git stays.
   */
  showOverGit(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.registerAgain.bind(this), GIT_DELAY);
  }

  private registerAgain(): void {
    this.registration.dispose();
    this.registration = vscode.window.registerFileDecorationProvider(this);
  }

  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (event.affectsConfiguration("git")) {
      this.showOverGit();
    }
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const color = this.colors[uri.toString()];
    if (!isColorName(color)) {
      return undefined;
    }
    return new vscode.FileDecoration(undefined, colorLabel(color), themeColor(color));
  }

  /** The color of every file and folder that has one, by URI. */
  readAll(): Record<string, ColorName> {
    return { ...this.colors };
  }

  async writeAll(colors: Record<string, ColorName>): Promise<void> {
    const uris = new Set([...Object.keys(this.colors), ...Object.keys(colors)]);
    this.colors = { ...colors };
    await this.save([...uris].map(parse));
  }

  async set(uris: vscode.Uri[], color: ColorName | "none"): Promise<void> {
    for (const uri of uris) {
      if (color === "none") {
        delete this.colors[uri.toString()];
      } else {
        this.colors[uri.toString()] = color;
      }
    }
    await this.save(uris);
  }

  /** Moves the color of a renamed file or folder, and of everything in that folder. */
  private async onFilesRenamed(event: vscode.FileRenameEvent): Promise<void> {
    const moved: vscode.Uri[] = [];
    for (const { oldUri, newUri } of event.files) {
      const from = oldUri.toString();
      for (const path of Object.keys(this.colors)) {
        if (path === from || path.startsWith(from + "/")) {
          const to = newUri.toString() + path.slice(from.length);
          const color = this.colors[path];
          delete this.colors[path];
          this.colors[to] = color;
          moved.push(parse(path), parse(to));
        }
      }
    }
    if (moved.length > 0) {
      await this.save(moved);
    }
  }

  private async save(changed: vscode.Uri[]): Promise<void> {
    this.changed.fire(changed);
    await this.memory.update(KEY, this.colors);
  }
}

function parse(uri: string): vscode.Uri {
  return vscode.Uri.parse(uri);
}
