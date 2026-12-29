// The code map as plain data. No VS Code API calls, so it can be unit tested.

export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface MapSymbol {
  name: string;
  /** What follows the name, such as "(Order) : decimal". */
  detail: string;
  /** Name of the VS Code symbol kind, such as "Method". */
  kind: string;
  range: Range;
  nameRange: Range;
  children: MapSymbol[];
}

export interface MapNode {
  id: string;
  symbol: MapSymbol;
  parent: MapNode | undefined;
  children: MapNode[];
}

export type SortOrder = "position" | "name" | "kind";

const CODE_KINDS = new Set(["Method", "Function", "Constructor", "Operator", "Property", "Event"]);
const LOCAL_KINDS = new Set(["Variable", "Constant"]);

const KIND_ORDER = [
  "Module", "Namespace", "Package", "Interface", "Class", "Struct", "Enum", "EnumMember",
  "Constant", "Field", "Constructor", "Event", "Property", "Method", "Function", "Operator"
];

/** Splits "Total(Order) : decimal" into the name and the rest. The C# extension reports both as the name. */
export function splitName(fullName: string, detail: string): { name: string; detail: string } {
  const match = /^([^(]+?)(\(.*| : .*)$/.exec(fullName);
  if (match) {
    return { name: match[1], detail: match[2].trim() };
  }
  return { name: fullName, detail: detail === fullName ? "" : detail };
}

export function buildMap(symbols: MapSymbol[], order: SortOrder, filter: string): MapNode[] {
  return buildLevel(symbols, undefined, order, filter.trim().toLowerCase());
}

function buildLevel(
  symbols: MapSymbol[],
  parent: MapNode | undefined,
  order: SortOrder,
  filter: string
): MapNode[] {
  const used = new Map<string, number>();
  const nodes: MapNode[] = [];
  const inPosition = [...symbols].sort(comparePosition);
  for (const symbol of inPosition) {
    if (parent && CODE_KINDS.has(parent.symbol.kind) && LOCAL_KINDS.has(symbol.kind)) {
      continue;
    }
    // Some languages report overloads without their parameters, so number repeats in file order.
    const key = symbol.kind + ":" + symbol.name + symbol.detail;
    const count = used.get(key) ?? 0;
    used.set(key, count + 1);
    const node: MapNode = {
      id: (parent ? parent.id + "/" : "") + key + "#" + count,
      symbol: symbol,
      parent: parent,
      children: []
    };
    const nameMatches = symbol.name.toLowerCase().includes(filter);
    node.children = buildLevel(symbol.children, node, order, nameMatches ? "" : filter);
    if (nameMatches || node.children.length > 0) {
      nodes.push(node);
    }
  }
  if (order === "name") {
    nodes.sort(compareName);
  } else if (order === "kind") {
    nodes.sort(compareKind);
  }
  return nodes;
}

function comparePosition(a: MapSymbol, b: MapSymbol): number {
  return a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character;
}

function compareName(a: MapNode, b: MapNode): number {
  return a.symbol.name.localeCompare(b.symbol.name);
}

function compareKind(a: MapNode, b: MapNode): number {
  return kindRank(a) - kindRank(b);
}

function kindRank(node: MapNode): number {
  const rank = KIND_ORDER.indexOf(node.symbol.kind);
  return rank === -1 ? KIND_ORDER.length : rank;
}

/** The innermost node whose code contains the position. */
export function findNodeAt(nodes: MapNode[], position: Position): MapNode | undefined {
  for (const node of nodes) {
    if (contains(node.symbol.range, position)) {
      return findNodeAt(node.children, position) ?? node;
    }
  }
  return undefined;
}

function contains(range: Range, position: Position): boolean {
  return !isBefore(position, range.start) && !isBefore(range.end, position);
}

function isBefore(a: Position, b: Position): boolean {
  return a.line < b.line || (a.line === b.line && a.character < b.character);
}
