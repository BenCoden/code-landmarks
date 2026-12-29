import * as vscode from "vscode";
import { SortOrder } from "./mapModel";
import { MapView } from "./mapView";

let map: MapView;

export function activate(context: vscode.ExtensionContext): { map: MapView } {
  map = new MapView();
  context.subscriptions.push(
    map,
    vscode.commands.registerCommand("codeNotesMap.goTo", map.goTo, map),
    vscode.commands.registerCommand("codeNotesMap.refresh", map.refresh, map),
    vscode.commands.registerCommand("codeNotesMap.filter", showFilter),
    vscode.commands.registerCommand("codeNotesMap.clearFilter", clearFilter),
    vscode.commands.registerCommand("codeNotesMap.sortByPosition", sortByPosition),
    vscode.commands.registerCommand("codeNotesMap.sortByName", sortByName),
    vscode.commands.registerCommand("codeNotesMap.sortByKind", sortByKind)
  );
  return { map: map };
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
