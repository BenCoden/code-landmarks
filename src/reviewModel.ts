// Which changed files are reviewed or hidden. No VS Code API calls, so it can be unit tested.

/** A version of a file that was reviewed. */
export interface Review {
  /** Fingerprint of the content. */
  content: string;
  /** Versions it was compared with. A review covers only the difference that was shown. */
  bases: string[];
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

export function addReview(state: ReviewState, path: string, content: string, base: string): void {
  const known = state.reviewed[path];
  const bases = known?.content === content ? known.bases : [];
  state.reviewed[path] = { content: content, bases: bases.includes(base) ? bases : [...bases, base] };
}

export function removeReview(state: ReviewState, path: string): void {
  delete state.reviewed[path];
}

export function isReviewed(review: Review, content: string | undefined, base: string | undefined): boolean {
  return review.content === content && base !== undefined && review.bases.includes(base);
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

/** The line above the files, such as "4 of 12 reviewed, 3 hidden". */
export function progress(reviewed: number, shown: number, hidden: number): string {
  if (shown === 0) {
    return hidden === 1 ? "The only changed file is hidden." : `All ${hidden} changed files are hidden.`;
  }
  return `${reviewed} of ${shown} reviewed` + (hidden > 0 ? `, ${hidden} hidden` : "");
}
