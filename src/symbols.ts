import * as vscode from "vscode";
import { MapSymbol, splitName } from "./mapModel";

/** Asks the installed language extension for the symbols in a document. */
export async function readSymbols(uri: vscode.Uri): Promise<MapSymbol[]> {
  const found = await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[] | undefined>(
    "vscode.executeDocumentSymbolProvider",
    uri
  );
  return (found ?? []).map(toMapSymbol);
}

function toMapSymbol(symbol: vscode.DocumentSymbol | vscode.SymbolInformation): MapSymbol {
  const kind = vscode.SymbolKind[symbol.kind];
  if ("location" in symbol && !("selectionRange" in symbol)) {
    const range = symbol.location.range;
    return { ...splitName(symbol.name, ""), kind: kind, range: range, nameRange: range, children: [] };
  }
  const nested = symbol as vscode.DocumentSymbol;
  return {
    ...splitName(nested.name, nested.detail),
    kind: kind,
    range: nested.range,
    nameRange: nested.selectionRange,
    children: nested.children.map(toMapSymbol)
  };
}
