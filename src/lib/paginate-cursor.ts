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

export async function paginateCursor<T>(opts: {
  cursor?: string;
  maxPages?: number;
  pageDelayMs?: number;
  sleep: (ms: number) => Promise<void>;
  getKey: (item: T) => string;
  fetchPage: (cursor?: string) => Promise<CursorPage<T>>;
}): Promise<CursorPaginationResult<T>> {
  const { maxPages, pageDelayMs = 1000 } = opts;
  const seen = new Set<string>();
  const items: T[] = [];
  let cursor: string | undefined = opts.cursor;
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

    for (const item of page.items) {
      const key = opts.getKey(item);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      items.push(item);
    }

    const pageCursor = page.cursor;
    if (!pageCursor || pageCursor === cursor) {
      return { success: true, items, nextCursor: undefined };
    }

    if (maxPages !== undefined && pagesFetched >= maxPages) {
      return { success: true, items, nextCursor: pageCursor };
    }

    cursor = pageCursor;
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
