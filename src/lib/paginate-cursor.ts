export type CursorPage<T> =
  | {
      success: true;
      items: T[];
      cursor?: string;
    }
  | {
      success: false;
      error: string;
    };

export type CursorPaginationResult<T> =
  | {
      success: true;
      items: T[];
      nextCursor?: string;
    }
  | {
      success: false;
      error: string;
      items?: T[];
      nextCursor?: string;
    };

/**
 * The item limit of the getAll* methods: every item. A unique symbol that the package does not export, so no caller
 * input (such as the string 'unlimited' from JavaScript) can select an unbounded read through a count parameter.
 */
export const ALL_ITEMS: unique symbol = Symbol('all items');

/** How many items a run returns: at most a count, or every item (ALL_ITEMS, passed only by the getAll* methods). */
export type ItemLimit = number | typeof ALL_ITEMS;

/**
 * Error naming the bad value when `value` is not a safe positive integer (NaN, a fraction, zero or less, Infinity),
 * else undefined.
 */
export function positiveIntegerError(name: string, value: number): string | undefined {
  if (Number.isSafeInteger(value) && value > 0) {
    return undefined;
  }
  return `Invalid ${name}: ${String(value)}. Expected a positive integer.`;
}

/**
 * Parses a run's item limit and optional page cap before any request. Returns the numeric item limit
 * (Infinity for ALL_ITEMS), or an error naming the bad value. Any other non-number limit is invalid.
 */
export function parseRunLimits(
  limit: ItemLimit,
  maxPages: number | undefined,
  names: { limit: string; maxPages: string } = { limit: 'count', maxPages: 'maxPages' },
): { ok: true; limit: number } | { ok: false; error: string } {
  const limitError = limit === ALL_ITEMS ? undefined : positiveIntegerError(names.limit, limit);
  const error = limitError ?? (maxPages === undefined ? undefined : positiveIntegerError(names.maxPages, maxPages));
  if (error) {
    return { ok: false, error };
  }
  return { ok: true, limit: limit === ALL_ITEMS ? Number.POSITIVE_INFINITY : limit };
}

/**
 * Pages in a row that may add no new item before a run stops early and returns its (still advancing) cursor.
 * Bounds the requests a run spends on a server that keeps serving empty or duplicate-only pages.
 */
export const MAX_PAGES_WITHOUT_NEW_ITEMS = 3;

/** What a run does after a page: stop at the end, or read on from `cursor` (`stalled`: stop and return it). */
export type CursorStep =
  | { readonly done: true }
  | { readonly done: false; readonly cursor: string; readonly stalled: boolean };

/**
 * Tells the end of a cursor-paged read from a page that only added nothing. A page with no new items (empty,
 * duplicate-only or filtered out) is not the end while the server hands out a new cursor. The read ends when a page
 * has no cursor or repeats a cursor this run already fetched with (no progress, or a cycle).
 */
export function createCursorTrail(startCursor: string | undefined): {
  /** Records a page: its next cursor and how many new items it added. */
  advance(pageCursor: string | undefined, added: number): CursorStep;
} {
  const used = new Set<string>(startCursor ? [startCursor] : []);
  let pagesWithoutNewItems = 0;
  return {
    advance(pageCursor, added) {
      if (!pageCursor || used.has(pageCursor)) {
        return { done: true };
      }
      used.add(pageCursor);
      pagesWithoutNewItems = added > 0 ? 0 : pagesWithoutNewItems + 1;
      return { done: false, cursor: pageCursor, stalled: pagesWithoutNewItems >= MAX_PAGES_WITHOUT_NEW_ITEMS };
    },
  };
}

export async function paginateCursor<T>(opts: {
  cursor?: string;
  maxPages?: number;
  pageDelayMs?: number;
  sleep: (ms: number) => Promise<void>;
  getKey: (item: T) => string;
  fetchPage: (cursor?: string) => Promise<CursorPage<T>>;
}): Promise<CursorPaginationResult<T>> {
  const { maxPages, pageDelayMs = 1000 } = opts;
  const maxPagesError = maxPages === undefined ? undefined : positiveIntegerError('maxPages', maxPages);
  if (maxPagesError) {
    return { success: false, error: maxPagesError };
  }
  const seen = new Set<string>();
  const items: T[] = [];
  let cursor: string | undefined = opts.cursor;
  const trail = createCursorTrail(cursor);
  let pagesFetched = 0;

  while (true) {
    if (pagesFetched > 0 && pageDelayMs > 0) {
      await opts.sleep(pageDelayMs);
    }

    const page = await opts.fetchPage(cursor);
    if (!page.success) {
      if (items.length > 0) {
        return { success: false, error: page.error, items, nextCursor: cursor };
      }
      return page;
    }
    pagesFetched += 1;

    let added = 0;
    for (const item of page.items) {
      const key = opts.getKey(item);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      items.push(item);
      added += 1;
    }

    const step = trail.advance(page.cursor, added);
    if (step.done) {
      return { success: true, items, nextCursor: undefined };
    }

    if (step.stalled || (maxPages !== undefined && pagesFetched >= maxPages)) {
      return { success: true, items, nextCursor: step.cursor };
    }

    cursor = step.cursor;
  }
}

/**
 * Appends the items of a page that are not in `seen` to `items`, up to `limit` items in total.
 * `cut` is true when unseen items of the page were left out. A cursor marks a page boundary, so a caller that cuts a
 * page must resume from the cursor that fetched it (repeating its first items), not from the page's next cursor.
 */
export function takePageItems<T>(
  pageItems: readonly T[],
  items: T[],
  seen: Set<string>,
  limit: number,
  getKey: (item: T) => string,
): { added: number; cut: boolean } {
  let added = 0;
  for (const item of pageItems) {
    const key = getKey(item);
    if (seen.has(key)) {
      continue;
    }
    if (items.length >= limit) {
      return { added, cut: true };
    }
    seen.add(key);
    items.push(item);
    added += 1;
  }
  return { added, cut: false };
}
