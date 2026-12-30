// Which changed files are reviewed or hidden. No VS Code API calls, so it can be unit tested.
import { FileDiff, LineMarks, ReviewedLines } from "./lineMarks";

/** What is reviewed in a file. */
export interface Review {
  /** Fingerprint of the content the marks belong to. */
  content: string;
  /** Versions the whole difference with is reviewed. A review covers only the difference that was shown. */
  bases: string[];
  /** Missing for files without lines to compare, such as images, and for reviews saved before 0.10. */
  marks?: LineMarks;
}

/** Paths are relative to the repository. */
export interface ReviewState {
  reviewed: Record<string, Review>;
  /** Files, and folders ending with a slash. */
  hidden: string[];
}

export function emptyReview(): ReviewState {
  return { reviewed: {}, hidden: [] };
}

/** The reviews of files changed long ago are dropped, so the saved state can't grow forever. */
const MAX_FILES = 2000;

function keep(state: ReviewState, path: string, review: Review): void {
  // Puts the file last, so the first ones are the oldest.
  delete state.reviewed[path];
  state.reviewed[path] = review;
  for (const oldest of Object.keys(state.reviewed).slice(0, -MAX_FILES)) {
    delete state.reviewed[oldest];
  }
}

/** Marks a file that can't be compared by line. */
export function addReview(state: ReviewState, path: string, content: string, base: string): void {
  const known = state.reviewed[path];
  const bases = known?.content === content ? known.bases : [];
  keep(state, path, { content: content, bases: bases.includes(base) ? bases : [...bases, base] });
}

export function removeReview(state: ReviewState, path: string): void {
  delete state.reviewed[path];
}

export function isReviewed(review: Review | undefined, content: string | undefined, base: string | undefined): boolean {
  return review !== undefined && review.content === content && base !== undefined && review.bases.includes(base);
}

/** The reviewed lines of a file, moved to the version in the difference. */
export function linesFor(review: Review | undefined, diff: FileDiff): ReviewedLines {
  const lines = ReviewedLines.read(review?.marks);
  lines.moveTo(diff.after);
  if (isReviewed(review, diff.content, diff.base)) {
    // Reviews saved before 0.10 have no lines.
    for (const block of diff.blocks) {
      lines.setBlock(block, diff, true);
    }
  }
  return lines;
}

/** Saves the reviewed lines of a file. Returns whether the whole difference is reviewed. */
export function saveLines(state: ReviewState, path: string, diff: FileDiff, lines: ReviewedLines, unmarked = false): boolean {
  if (lines.isEmpty()) {
    removeReview(state, path);
    return false;
  }
  const isWhole = diff.blocks.every(function isDone(block) { return lines.isReviewed(block, diff); });
  const known = state.reviewed[path];
  // A line that is no longer reviewed can be part of the other comparison too.
  const bases = !unmarked && known?.content === diff.content ? known.bases : [];
  const others = bases.filter(function isOther(base) { return base !== diff.base; });
  keep(state, path, { content: diff.content, bases: isWhole ? [...others, diff.base] : others, marks: lines.save() });
  return isWhole;
}

export function hide(state: ReviewState, path: string): void {
  if (!isHidden(state, path)) {
    // A hidden folder covers what is in it.
    state.hidden = [...state.hidden.filter(function isOutside(entry) { return !covers(path, entry); }), path].sort();
  }
}

export function unhide(state: ReviewState, entries: string[]): void {
  state.hidden = state.hidden.filter(function isKept(entry) { return !entries.includes(entry); });
}

export function isHidden(state: ReviewState, path: string): boolean {
  return state.hidden.some(function hides(entry) { return covers(entry, path); });
}

function covers(entry: string, path: string): boolean {
  return entry === path || (entry.endsWith("/") && path.startsWith(entry));
}

/** Whether the list leaves out deleted files, or shows nothing else. */
export type DeletedFiles = "shown" | "hidden" | "only";

interface FilteredFile {
  isDeleted: boolean;
  reviewed: boolean;
}

/** What the filter for deleted files leaves out, to put behind the progress. Says why when nothing is left to show. */
export function describeFilter(filter: DeletedFiles, files: FilteredFile[], onlyUnreviewed: boolean): string {
  const deleted = files.filter(function isGone(file) { return file.isDeleted; });
  const others = files.filter(function isLeft(file) { return !file.isDeleted; });
  function isEmpty(list: FilteredFile[]): boolean {
    return onlyUnreviewed && list.every(function isDone(file) { return file.reviewed; });
  }
  if (filter === "only" && files.length > 0) {
    return deleted.length === 0 ? ". No files are deleted." : isEmpty(deleted) ? ". All deleted files are reviewed." : ", only deleted files shown";
  }
  if (filter === "hidden" && deleted.length > 0) {
    const count = deleted.length === 1 ? ", 1 deleted file not shown" : `, ${deleted.length} deleted files not shown`;
    return count + (others.length === 0 ? ". Nothing else changed." : isEmpty(others) ? ". All other files are reviewed." : "");
  }
  return "";
}

/** The line above the files, such as "4 of 12 reviewed, 3 hidden". */
export function progress(reviewed: number, shown: number, hidden: number): string {
  if (shown === 0) {
    return hidden === 1 ? "The only changed file is hidden." : `All ${hidden} changed files are hidden.`;
  }
  return `${reviewed} of ${shown} reviewed` + (hidden > 0 ? `, ${hidden} hidden` : "");
}
