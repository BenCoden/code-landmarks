// Finds the lines that differ between two versions of a file. No VS Code API calls, so it can be unit tested.

/** Lines of the old version that were replaced by lines of the new one. Either count can be 0. */
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

/** Past this many changed lines, everything between the first and last change counts as one change. */
const MAX_CHANGES = 2000;

export function diffLines(before: string[], after: string[]): Hunk[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start++;
  }
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  if (start === oldEnd && start === newEnd) {
    return [];
  }
  const hunks = shortestEdit(before.slice(start, oldEnd), after.slice(start, newEnd))
    ?? [{ oldStart: 0, oldCount: oldEnd - start, newStart: 0, newCount: newEnd - start }];
  for (const hunk of hunks) {
    hunk.oldStart += start;
    hunk.newStart += start;
  }
  return slideDown(hunks, before, after);
}

/** Myers' algorithm: the fewest added and removed lines that turn one list into the other. */
function shortestEdit(before: string[], after: string[]): Hunk[] | undefined {
  const limit = Math.min(before.length + after.length, MAX_CHANGES);
  // The furthest old line reached on each diagonal (old line minus new line), after each number of changes.
  const steps: Int32Array[] = [];
  const furthest = new Int32Array(2 * limit + 3);
  const middle = limit + 1;
  for (let changes = 0; changes <= limit; changes++) {
    steps.push(furthest.slice(middle - changes - 1, middle + changes + 2));
    for (let diagonal = -changes; diagonal <= changes; diagonal += 2) {
      let x = isAddition(furthest, middle, diagonal, changes) ? furthest[middle + diagonal + 1] : furthest[middle + diagonal - 1] + 1;
      while (x < before.length && x - diagonal < after.length && before[x] === after[x - diagonal]) {
        x++;
      }
      furthest[middle + diagonal] = x;
      if (x >= before.length && x - diagonal >= after.length) {
        return trace(steps, before.length, after.length);
      }
    }
  }
  return undefined;
}

function isAddition(furthest: Int32Array, middle: number, diagonal: number, changes: number): boolean {
  return diagonal === -changes || (diagonal !== changes && furthest[middle + diagonal - 1] < furthest[middle + diagonal + 1]);
}

/** Walks back from the end, and joins changes that touch. */
function trace(steps: Int32Array[], oldCount: number, newCount: number): Hunk[] {
  const hunks: Hunk[] = [];
  let x = oldCount;
  let y = newCount;
  for (let changes = steps.length - 1; changes > 0; changes--) {
    const furthest = steps[changes];
    const middle = changes + 1;
    const diagonal = x - y;
    const added = isAddition(furthest, middle, diagonal, changes);
    const previous = added ? diagonal + 1 : diagonal - 1;
    x = furthest[middle + previous];
    y = x - previous;
    const next = hunks[0];
    if (next && next.oldStart === x + (added ? 0 : 1) && next.newStart === y + (added ? 1 : 0)) {
      next.oldStart = x;
      next.newStart = y;
      next.oldCount += added ? 0 : 1;
      next.newCount += added ? 1 : 0;
    } else {
      hunks.unshift({ oldStart: x, oldCount: added ? 0 : 1, newStart: y, newCount: added ? 1 : 0 });
    }
  }
  return hunks;
}

/**
 * Added or removed lines next to equal ones can be shown in more than one place, such as either of two closing braces.
 * Always choosing the last place keeps a change the same when other parts of the file change.
 */
function slideDown(hunks: Hunk[], before: string[], after: string[]): Hunk[] {
  const result: Hunk[] = [];
  for (let i = hunks.length - 1; i >= 0; i--) {
    const hunk = hunks[i];
    const next = result[0];
    const lines = hunk.oldCount === 0 ? after : before;
    const isOneSided = hunk.oldCount === 0 || hunk.newCount === 0;
    let start = hunk.oldCount === 0 ? hunk.newStart : hunk.oldStart;
    const count = hunk.oldCount + hunk.newCount;
    while (isOneSided && start + count < lines.length && lines[start] === lines[start + count]
      && !(next && hunk.oldStart + hunk.oldCount === next.oldStart)) {
      start++;
      hunk.oldStart++;
      hunk.newStart++;
    }
    if (next && hunk.oldStart + hunk.oldCount === next.oldStart) {
      next.oldStart = hunk.oldStart;
      next.newStart = hunk.newStart;
      next.oldCount += hunk.oldCount;
      next.newCount += hunk.newCount;
    } else {
      result.unshift(hunk);
    }
  }
  return result;
}
