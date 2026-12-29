// Matches colors and notes to members in the code. No VS Code API calls, so it can be unit tested.
import { shiftPosition, TextChange } from "./anchor";
import { comparePositions, MapNode, Position } from "./mapModel";

export interface MemberMark {
  id: string;
  /** The matching member in the open file. Undefined when it can't be found. */
  node?: MapNode;
  /** Where the member's name is now. Used to recognize it after a rename. */
  nameAt?: Position;
  /** True when other members had the same name. Then only the place tells which one it is, not the id. */
  repeats?: boolean;
}

/** Links marks to members, and follows members renamed since the last call. Returns true when an id changed. */
export function matchMembers(marks: MemberMark[], nodes: MapNode[]): boolean {
  const byId = new Map<string, MapNode>();
  const byPosition = new Map<string, MapNode>();
  index(nodes, byId, byPosition);
  const counts = countNames(byId.keys());
  // The id each member had before. Marks that shared a member stay together when it is renamed.
  const taken = new Map<string, string>();
  let renamed = false;
  // Among members with the same name, such as XML elements, the number in the id shifts when one is added or removed.
  for (const mark of marks) {
    const node = mark.nameAt && byPosition.get(positionKey(mark.nameAt));
    mark.node = node && withoutNumbers(node.id) === withoutNumbers(mark.id) ? node : undefined;
    if (mark.node) {
      taken.set(mark.node.id, mark.id);
      renamed ||= mark.id !== mark.node.id;
      mark.id = mark.node.id;
    }
  }
  for (const mark of marks) {
    if (!mark.node && !mark.repeats && (taken.get(mark.id) ?? mark.id) === mark.id) {
      mark.node = byId.get(mark.id);
      if (mark.node) {
        taken.set(mark.id, mark.id);
      }
    }
  }
  for (const mark of marks) {
    if (!mark.node && mark.nameAt) {
      const candidate = byPosition.get(positionKey(mark.nameAt));
      if (candidate && (taken.get(candidate.id) ?? mark.id) === mark.id) {
        taken.set(candidate.id, mark.id);
        mark.id = candidate.id;
        mark.node = candidate;
        renamed = true;
      }
    }
    if (mark.node) {
      mark.nameAt = mark.node.symbol.nameRange.start;
      mark.repeats = (counts.get(withoutNumbers(mark.id)) ?? 0) > 1;
    }
  }
  return renamed;
}

export function shiftMember(mark: MemberMark, change: TextChange): void {
  if (!mark.nameAt) {
    return;
  }
  const isDeleted = change.text === "" && change.range.end.line > change.range.start.line && comparePositions(mark.nameAt, change.range.start) === 0;
  if (isDeleted) {
    mark.nameAt = undefined;
    return;
  }
  // An edit that starts exactly at the name is a rename, so the name stays where it is.
  if (comparePositions(mark.nameAt, change.range.start) <= 0) {
    return;
  }
  const removed = comparePositions(mark.nameAt, change.range.end) < 0;
  mark.nameAt = removed ? undefined : shiftPosition(mark.nameAt, change);
}

function index(nodes: MapNode[], byId: Map<string, MapNode>, byPosition: Map<string, MapNode>): void {
  for (const node of nodes) {
    byId.set(node.id, node);
    byPosition.set(positionKey(node.symbol.nameRange.start), node);
    index(node.children, byId, byPosition);
  }
}

function countNames(ids: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const name = withoutNumbers(id);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function withoutNumbers(id: string): string {
  return id.replace(/#\d+(?=\/|$)/g, "");
}

function positionKey(position: Position): string {
  return position.line + ":" + position.character;
}
