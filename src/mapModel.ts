// The code map as plain data. No VS Code API calls, so it can be unit tested.

export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface Attribute {
  name: string;
  /** The whole attribute, such as name="Width". */
  text: string;
}

export interface MapSymbol {
  name: string;
  /** What follows the name, such as "(Order) : decimal". */
  detail: string;
  /** Name of the VS Code symbol kind, such as "Method", or "Region". */
  kind: string;
  range: Range;
  nameRange: Range;
  /** XML only. Not part of the id of a node, so colors and notes stay when an attribute changes. */
  attributes?: Attribute[];
  /** What the comments in the code say it is. Not part of the id either. */
  comment?: string;
  children: MapSymbol[];
}

/** A #region, or a heading in a comment. */
export interface Region {
  name: string;
  /** For a region, from the line that starts it to the end of the line that closes it. */
  range: Range;
}

export interface MapNode {
  id: string;
  symbol: MapSymbol;
  parent: MapNode | undefined;
  children: MapNode[];
}

export type SortOrder = "position" | "name" | "kind";

export const REGION = "Region";
export const HEADING = "Heading";

/** Kinds that hold members. */
export const CONTAINER_KINDS = new Set(["Module", "Namespace", "Package", "Class", "Interface", "Struct", "Enum", "Object"]);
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

/** Regions and headings don't change the id of a member, so its color and notes stay with it. */
export function buildMap(symbols: MapSymbol[], order: SortOrder, filter: string, regions: Region[] = [], headings: Region[] = []): MapNode[] {
  const members = toNodes(symbols, undefined);
  addHeadings(members, headings);
  const nodes = groupByRegion(members, undefined, regions);
  return arrange(nodes, order, filter.trim().toLowerCase());
}

function toNodes(symbols: MapSymbol[], parent: MapNode | undefined): MapNode[] {
  const used = new Map<string, number>();
  const nodes: MapNode[] = [];
  const inPosition = [...symbols].sort(compareSymbols);
  for (const symbol of inPosition) {
    if (parent && CODE_KINDS.has(parent.symbol.kind) && LOCAL_KINDS.has(symbol.kind)) {
      continue;
    }
    const node = createNode(symbol, parent, used);
    node.children = toNodes(symbol.children, node);
    nodes.push(node);
  }
  return nodes;
}

function createNode(symbol: MapSymbol, parent: MapNode | undefined, used: Map<string, number>): MapNode {
  // Some languages report overloads without their parameters, so number repeats in file order.
  const key = symbol.kind + ":" + symbol.name + symbol.detail;
  const count = used.get(key) ?? 0;
  used.set(key, count + 1);
  return { id: (parent ? parent.id + "/" : "") + key + "#" + count, symbol: symbol, parent: parent, children: [] };
}

/** A heading is a row in the innermost member around it. */
function addHeadings(nodes: MapNode[], headings: Region[]): void {
  const used = new Map<string, number>();
  const owners = headings.map(function ownerOf(heading) { return findNodeAt(nodes, heading.range.start); });
  headings.forEach(function add({ name, range }, index) {
    const owner = owners[index];
    const siblings = owner?.children ?? nodes;
    const node = createNode({ name: name, detail: "", kind: HEADING, range: range, nameRange: range, children: [] }, owner, used);
    const next = siblings.findIndex(function isAfter(sibling) { return comparePositions(sibling.symbol.range.start, range.start) > 0; });
    siblings.splice(next === -1 ? siblings.length : next, 0, node);
  });
}

/** Puts the members of a type, or the top of a file, under the regions around them. */
function groupByRegion(nodes: MapNode[], parent: MapNode | undefined, regions: Region[]): MapNode[] {
  if (regions.length === 0) {
    return nodes;
  }
  const inside = new Map<MapNode, Region[]>();
  const rows = [...nodes];
  const used = new Map<string, number>();
  for (const region of regions) {
    const owner = nodes.find(function isAround(node) { return contains(node.symbol.range, region.range.start); });
    if (owner) {
      inside.set(owner, [...inside.get(owner) ?? [], region]);
    } else {
      const symbol = { name: region.name, detail: "", kind: REGION, range: region.range, nameRange: region.range, children: [] };
      rows.push(createNode(symbol, parent, used));
    }
  }
  for (const [owner, regionsInside] of inside) {
    // The map doesn't show what is inside a method, so it doesn't show its regions either.
    if (CONTAINER_KINDS.has(owner.symbol.kind)) {
      owner.children = groupByRegion(owner.children, owner, regionsInside);
    }
  }
  rows.sort(compareNamePositions);
  const top: MapNode[] = [];
  const open: MapNode[] = [];
  for (const row of rows) {
    while (open.length > 0 && comparePositions(open[open.length - 1].symbol.range.end, row.symbol.nameRange.start) < 0) {
      open.pop();
    }
    const region = open.at(-1);
    row.parent = region ?? parent;
    (region?.children ?? top).push(row);
    if (row.symbol.kind === REGION) {
      open.push(row);
    }
  }
  return top;
}

function arrange(nodes: MapNode[], order: SortOrder, filter: string): MapNode[] {
  const shown: MapNode[] = [];
  for (const node of nodes) {
    const isMatch = matches(node.symbol, filter);
    node.children = arrange(node.children, order, isMatch ? "" : filter);
    if (isMatch || node.children.length > 0) {
      shown.push(node);
    }
  }
  if (order === "name") {
    shown.sort(compareName);
  } else if (order === "kind") {
    shown.sort(compareKind);
  }
  return shown;
}

function matches(symbol: MapSymbol, filter: string): boolean {
  function includesFilter(text: string): boolean { return text.toLowerCase().includes(filter); }
  return includesFilter(symbol.name) || (symbol.attributes ?? []).some(function hasFilter(attribute) { return includesFilter(attribute.text); });
}

function compareSymbols(a: MapSymbol, b: MapSymbol): number {
  return comparePositions(a.range.start, b.range.start);
}

function compareNamePositions(a: MapNode, b: MapNode): number {
  return comparePositions(a.symbol.nameRange.start, b.symbol.nameRange.start);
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
    const isAround = contains(node.symbol.range, position);
    // A member can go on after the region it starts in.
    const found = isAround || node.symbol.kind === REGION ? findNodeAt(node.children, position) : undefined;
    if (found || isAround) {
      return found ?? node;
    }
  }
  return undefined;
}

function contains(range: Range, position: Position): boolean {
  return comparePositions(range.start, position) <= 0 && comparePositions(position, range.end) <= 0;
}

export function comparePositions(a: Position, b: Position): number {
  return a.line - b.line || a.character - b.character;
}
