import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

// Property: however X splits the results into pages and however a caller splits a read into limit-bounded calls
// that resume from nextCursor, every call returns at most its limit and the union of the returned IDs equals every
// ID the server holds (nothing is lost; repeats are allowed). When a call reports a cut page it cannot resume past
// (no cursor, or its own starting cursor), the caller reruns with a doubled limit, as the CLI hint tells users to.
// Oracle: the union of the IDs on the fake server's pages (pages may be empty or overlap).

const originalFetch = global.fetch;
beforeEach(() => {
  // Likes need the current user's ID; the fake server serves only the timelines.
  vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
    success: true,
    user: { id: '1', username: 'alpha', name: 'Alpha' },
  });
});
afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

type Kind = 'timeline' | 'search' | 'people' | 'bookmarks' | 'bookmark-folder' | 'list';

const tweetResult = (id: string) => ({
  rest_id: id,
  legacy: { full_text: `post ${id}`, created_at: '2024-01-15T12:00:00Z', conversation_id_str: id },
  core: { user_results: { result: { rest_id: '1', legacy: { screen_name: 'alpha', name: 'Alpha' } } } },
});

const itemEntry = (kind: Kind, id: string) =>
  kind === 'people'
    ? {
        entryId: `user-${id}`,
        content: {
          itemContent: {
            itemType: 'TimelineUser',
            user_results: { result: { __typename: 'User', rest_id: id, core: { screen_name: `u${id}`, name: id } } },
          },
        },
      }
    : { entryId: `tweet-${id}`, content: { itemContent: { tweet_results: { result: tweetResult(id) } } } };

/** Fake X GraphQL endpoint: page i is served for cursor `c<i>` (page 0 without a cursor). */
function installFakeServer(kind: Kind, pages: string[][]): void {
  global.fetch = (async (input: string | URL) => {
    const variables = JSON.parse(new URL(String(input)).searchParams.get('variables') ?? '{}') as { cursor?: string };
    const index = variables.cursor ? Number(variables.cursor.slice(1)) : 0;
    const entries: unknown[] = (pages[index] ?? []).map((id) => itemEntry(kind, id));
    if (index + 1 < pages.length) {
      entries.push({ entryId: 'cursor-bottom-0', content: { cursorType: 'Bottom', value: `c${index + 1}` } });
    }
    const timeline = { instructions: [{ type: 'TimelineAddEntries', entries }] };
    const dataByKind: Record<Kind, unknown> = {
      timeline: { user: { result: { timeline: { timeline } } } },
      search: { search_by_raw_query: { search_timeline: { timeline } } },
      people: { search_by_raw_query: { search_timeline: { timeline } } },
      bookmarks: { bookmark_timeline_v2: { timeline } },
      'bookmark-folder': { bookmark_collection_timeline: { timeline } },
      list: { list: { tweets_timeline: { timeline } } },
    };
    const data = dataByKind[kind];
    const body = JSON.stringify({ data });
    return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body } as Response;
  }) as typeof fetch;
}

type Call = (
  client: TwitterClient,
  limit: number,
  cursor: string | undefined,
  maxPages: number | undefined,
) => Promise<{ ids: string[]; nextCursor?: string; limitCutPage?: boolean; limited: boolean }>;

const outcome = (
  result: { tweets?: Array<{ id: string }>; nextCursor?: string; limitCutPage?: boolean },
  limited: boolean,
) => ({
  ids: (result.tweets ?? []).map((t) => t.id),
  nextCursor: result.nextCursor,
  limitCutPage: result.limitCutPage,
  limited,
});

const pagers: Record<string, { kind: Kind; call: Call }> = {
  getUserTweetsPaged: {
    kind: 'timeline',
    call: async (client, limit, cursor, maxPages) => {
      const result = await client.getUserTweetsPaged('1', limit, { cursor, maxPages, pageDelayMs: 0 });
      return outcome(result, true);
    },
  },
  searchUserTweets: {
    kind: 'search',
    call: async (client, limit, cursor, maxPages) => {
      const result = await client.searchUserTweets('alpha', limit, {
        since: '2024-01-01',
        cursor,
        maxPages,
        pageDelayMs: 0,
      });
      return outcome(result, true);
    },
  },
  // The count methods take a cursor too: the CLI's --cursor without --all reads up to -n through them.
  search: {
    kind: 'search',
    call: async (client, limit, cursor, maxPages) => {
      const result = await client.search('cats', limit, { cursor, maxPages });
      return outcome(result, true);
    },
  },
  searchUsers: {
    kind: 'people',
    call: async (client, limit, cursor, maxPages) => {
      const result = await client.searchUsers('cats', limit, { cursor, maxPages });
      if (!result.success) {
        throw new Error(result.error);
      }
      return outcome({ ...result, tweets: result.users }, true);
    },
  },
  getLikes: {
    kind: 'timeline',
    call: async (client, limit, cursor, maxPages) => outcome(await client.getLikes(limit, { cursor, maxPages }), true),
  },
  getBookmarks: {
    kind: 'bookmarks',
    call: async (client, limit, cursor, maxPages) =>
      outcome(await client.getBookmarks(limit, { cursor, maxPages }), true),
  },
  getBookmarkFolderTimeline: {
    kind: 'bookmark-folder',
    call: async (client, limit, cursor, maxPages) =>
      outcome(await client.getBookmarkFolderTimeline('9', limit, { cursor, maxPages }), true),
  },
  getListTimeline: {
    kind: 'list',
    call: async (client, limit, cursor, maxPages) =>
      outcome(await client.getListTimeline('9', limit, { cursor, maxPages }), true),
  },
  // The unbounded methods (--all) resume a read too; they ignore the limit.
  'getAllSearchResults (unbounded)': {
    kind: 'search',
    call: async (client, _limit, cursor, maxPages) =>
      outcome(await client.getAllSearchResults('cats', { cursor, maxPages }), false),
  },
  'getAllBookmarks (unbounded)': {
    kind: 'bookmarks',
    call: async (client, _limit, cursor, maxPages) =>
      outcome(await client.getAllBookmarks({ cursor, maxPages }), false),
  },
};

/**
 * Pages of 0–25 IDs drawn from a small pool, so pages can be empty, overlap, or hold only IDs of earlier pages
 * (X pages hold more or fewer posts than requested, and can repeat posts or hold none while the cursor advances).
 */
const pagesArb = fc.array(
  fc.uniqueArray(fc.integer({ min: 1, max: 40 }).map(String), { minLength: 0, maxLength: 25 }),
  { minLength: 1, maxLength: 8 },
);
const splitsArb = fc.array(
  fc.record({
    limit: fc.integer({ min: 1, max: 30 }),
    maxPages: fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined }),
  }),
  { minLength: 1, maxLength: 4 },
);

describe('pagination across limit and resume boundaries (property)', () => {
  it.each(Object.keys(pagers))('%s: resuming from nextCursor until it ends returns every ID', async (name) => {
    const { kind, call } = pagers[name];
    await fc.assert(
      fc.asyncProperty(pagesArb, splitsArb, async (pages, splits) => {
        installFakeServer(kind, pages);
        const client = new TwitterClient({ cookies: validCookies });
        const seen = new Set<string>();
        let cursor: string | undefined;
        let boost = 1;
        let finished = false;
        for (let step = 0; step < 80 && !finished; step += 1) {
          const split = splits[step % splits.length];
          const limit = split.limit * boost;
          const result = await call(client, limit, cursor, split.maxPages);
          // Exact -n: a limited call never returns more than its limit.
          expect(result.ids.length).toBeLessThanOrEqual(result.limited ? limit : Number.POSITIVE_INFINITY);
          for (const id of result.ids) {
            seen.add(id);
          }
          const stuck = result.limitCutPage === true && (!result.nextCursor || result.nextCursor === cursor);
          if (stuck) {
            boost *= 2; // "rerun with a larger -n", from the same start
          } else {
            boost = 1;
            finished = !result.nextCursor;
            cursor = result.nextCursor;
          }
        }
        expect(finished).toBe(true);
        const union = [...new Set(pages.flat())].sort((a, b) => Number(a) - Number(b));
        expect([...seen].sort((a, b) => Number(a) - Number(b))).toEqual(union);
      }),
      { numRuns: 40, seed: 20261201 },
    );
  });
});
