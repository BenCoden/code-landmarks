import * as vscode from "vscode";
import { readCommentMarks } from "./commentMarks";
import { toRange } from "./documents";
import { findPlaces, LINK_LANGUAGES, Place, placesOf, readLinks, readTarget, suggestionsOf, Target, unfinishedLink } from "./linkModel";
import { readSymbols } from "./symbols";

const OPEN = "codeNotesMap.openLink";
const MAX_FILES = 50;
const MAX_SUGGESTED_FILES = 2000;

/** A place a link can go to: a file, or a member or heading in it. */
interface Found {
  uri: vscode.Uri;
  place?: Place;
}

/** Links in comments, such as [[OrderService.cs#Total]]. They only go to the open file and to files in the workspace. */
export class CodeLinks implements vscode.DocumentLinkProvider, vscode.CompletionItemProvider, vscode.Disposable {
  private readonly subscriptions = [
    vscode.languages.registerDocumentLinkProvider(LINK_LANGUAGES, this),
    vscode.languages.registerCompletionItemProvider(LINK_LANGUAGES, this, "[", "#"),
    vscode.commands.registerCommand(OPEN, this.open, this)
  ];

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  async provideDocumentLinks(document: vscode.TextDocument): Promise<vscode.DocumentLink[]> {
    const links = isOn(document) ? readLinks(document.languageId, document.getText()) : [];
    if (links.length === 0) {
      return [];
    }
    const symbols = await readSymbols(document.uri);
    const places = placesOf(symbols, headingsOf(document));
    const known = new Map<string, boolean>();
    const shown: vscode.DocumentLink[] = [];
    for (const { target, range } of links) {
      let isKnown = known.get(target);
      if (isKnown === undefined) {
        isKnown = await this.canOpen(readTarget(target), places, symbols.length > 0);
        known.set(target, isKnown);
      }
      if (isKnown) {
        const link = new vscode.DocumentLink(toRange(range), commandUri(document.uri, target));
        link.tooltip = "Go to " + target;
        shown.push(link);
      }
    }
    return shown;
  }

  /** Doesn't look inside other files, because that would open them all. */
  private async canOpen(targets: Target[], places: Place[], hasSymbols: boolean): Promise<boolean> {
    for (const target of targets) {
      const isFound = target.file
        ? (await findFiles(target.file, 1)).length > 0
        // VS Code doesn't ask again when the language extension has started, so until then it can be a link.
        : findPlaces(places, target).length > 0 || (!hasSymbols && target.member !== undefined);
      if (isFound) {
        return true;
      }
    }
    return false;
  }

  async open(from: string, target: string): Promise<void> {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(from));
    let found: Found[] = [];
    for (const option of readTarget(target)) {
      found = await findIn(option.file ? await findFiles(option.file, MAX_FILES) : [document.uri], option);
      if (found.length > 0) {
        break;
      }
    }
    if (found.length === 0) {
      void vscode.window.showInformationMessage(`Nothing was found for "${target}".`);
      return;
    }
    const picked = found.length === 1 ? found[0] : await pick(found, target);
    if (picked) {
      const range = picked.place && toRange(picked.place.range);
      await vscode.window.showTextDocument(picked.uri, { selection: range && new vscode.Range(range.start, range.start) });
    }
  }

  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.CompletionItem[]> {
    const typed = isOn(document) ? unfinishedLink(document.getText(), document.offsetAt(position)) : undefined;
    if (typed === undefined) {
      return [];
    }
    // The editor can have added the closing brackets already.
    const closing = /^\]{0,2}/.exec(document.lineAt(position.line).text.slice(position.character))?.[0].length ?? 0;
    const range = new vscode.Range(position.translate(0, -typed.length), position.translate(0, closing));
    function toItem(name: string, kind: vscode.CompletionItemKind, detail: string): vscode.CompletionItem {
      const item = new vscode.CompletionItem(name, kind);
      // Files last, because there can be many.
      item.sortText = (kind === vscode.CompletionItemKind.File ? "1" : "0") + name;
      item.detail = detail;
      item.insertText = name + "]]";
      item.filterText = name;
      item.range = range;
      return item;
    }
    const hash = typed.indexOf("#");
    if (hash > 0) {
      const [{ file } = { file: undefined }] = readTarget(typed.slice(0, hash + 1));
      const [uri] = file ? await findFiles(file, 1) : [];
      return uri ? [...suggestionsOf(await placesIn(uri), "").keys()].map(function toFull(name) {
        return toItem(typed.slice(0, hash + 1) + name, vscode.CompletionItemKind.Reference, file ?? "");
      }) : [];
    }
    const items = [...suggestionsOf(await placesIn(document.uri))].map(function toLocal([name, { isHeading }]) {
      return toItem(name, vscode.CompletionItemKind.Reference, isHeading ? "Heading" : "In this file");
    });
    for (const uri of await vscode.workspace.findFiles("**/*.cs", undefined, MAX_SUGGESTED_FILES)) {
      items.push(toItem(uri.path.slice(uri.path.lastIndexOf("/") + 1), vscode.CompletionItemKind.File, vscode.workspace.asRelativePath(uri)));
    }
    return items;
  }
}

function isOn(document: vscode.TextDocument): boolean {
  return vscode.workspace.getConfiguration("codeNotesMap", document).get<boolean>("commentLinks", true);
}

/** Only finds files in the workspace. */
async function findFiles(file: string, max: number): Promise<vscode.Uri[]> {
  return vscode.workspace.findFiles("**/" + file, undefined, max);
}

async function findIn(files: vscode.Uri[], target: Target): Promise<Found[]> {
  if (target.member === undefined && target.heading === undefined) {
    return files.map(function toFound(uri) { return { uri: uri }; });
  }
  const found: Found[] = [];
  for (const uri of files) {
    for (const place of findPlaces(await placesIn(uri), target)) {
      found.push({ uri: uri, place: place });
    }
  }
  return found;
}

async function placesIn(uri: vscode.Uri): Promise<Place[]> {
  const document = await vscode.workspace.openTextDocument(uri);
  return placesOf(await readSymbols(uri), headingsOf(document));
}

function headingsOf(document: vscode.TextDocument): ReturnType<typeof readCommentMarks>["headings"] {
  return readCommentMarks(document.languageId, document.getText()).headings;
}

async function pick(found: Found[], target: string): Promise<Found | undefined> {
  const items = found.map(function toItem({ uri, place }) {
    const path = vscode.workspace.asRelativePath(uri);
    return { label: place?.name ?? path, description: place ? `${path}, line ${place.range.start.line + 1}` : "", found: { uri: uri, place: place } };
  });
  return (await vscode.window.showQuickPick(items, { title: target, placeHolder: "Choose where to go" }))?.found;
}

function commandUri(from: vscode.Uri, target: string): vscode.Uri {
  return vscode.Uri.parse(`command:${OPEN}?${encodeURIComponent(JSON.stringify([from.toString(), target]))}`);
}
