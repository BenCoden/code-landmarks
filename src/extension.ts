import * as vscode from "vscode";
import { MapNode, SortOrder } from "./mapModel";
import { labelColors, MapView } from "./mapView";
import { Marks } from "./marks";
import { MarkStore } from "./markStore";
import { SymbolSource } from "./symbolSource";

let map: MapView;
let marks: Marks;

export function activate(context: vscode.ExtensionContext): { map: MapView; marks: Marks } {
  const memory = vscode.workspace.workspaceFolders ? context.workspaceState : context.globalState;
  const source = new SymbolSource();
  marks = new Marks(new MarkStore(memory), source);
  map = new MapView(source, marks);
  context.subscriptions.push(
    source,
    marks,
    map,
    vscode.window.registerFileDecorationProvider(labelColors),
    vscode.commands.registerCommand("codeNotesMap.colorMember", colorMember),
    vscode.commands.registerCommand("codeNotesMap.colorMemberAtCursor", marks.colorMemberAtCursor, marks),
    vscode.commands.registerCommand("codeNotesMap.highlight", marks.highlight, marks),
    vscode.commands.registerCommand("codeNotesMap.clearFile", marks.clearFile, marks),
    vscode.commands.registerCommand("codeNotesMap.goTo", map.goTo, map),
    vscode.commands.registerCommand("codeNotesMap.refresh", map.refresh, map),
    vscode.commands.registerCommand("codeNotesMap.filter", showFilter),
    vscode.commands.registerCommand("codeNotesMap.clearFilter", clearFilter),
    vscode.commands.registerCommand("codeNotesMap.sortByPosition", sortByPosition),
    vscode.commands.registerCommand("codeNotesMap.sortByName", sortByName),
    vscode.commands.registerCommand("codeNotesMap.sortByKind", sortByKind)
  );
  return { map: map, marks: marks };
}

async function colorMember(node: MapNode, color?: unknown): Promise<void> {
  const document = map.currentDocument();
  if (document) {
    await marks.askMemberColor(document, node, color);
  }
}

function showFilter(): void {
  const before = map.currentFilter();
  const input = vscode.window.createInputBox();
  input.title = "Filter Map";
  input.placeholder = "Part of a name";
  input.value = before;
  let accepted = false;
  function onAccept(): void {
    accepted = true;
    input.hide();
  }
  function onHide(): void {
    if (!accepted) {
      map.setFilter(before);
    }
    input.dispose();
  }
  input.onDidChangeValue(map.setFilter, map);
  input.onDidAccept(onAccept);
  input.onDidHide(onHide);
  input.show();
}

function clearFilter(): void {
  map.setFilter("");
}

function sortByPosition(): Thenable<void> { return setSort("position"); }
function sortByName(): Thenable<void> { return setSort("name"); }
function sortByKind(): Thenable<void> { return setSort("kind"); }

function setSort(order: SortOrder): Thenable<void> {
  return vscode.workspace.getConfiguration("codeNotesMap").update("sortBy", order, vscode.ConfigurationTarget.Global);
}
