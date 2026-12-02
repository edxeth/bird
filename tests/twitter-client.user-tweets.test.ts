import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { userTweetsDateRangeError } from '../src/lib/twitter-client-user-tweets.js';
import { validCookies } from './twitter-client-fixtures.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('TwitterClient getUserTweets', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  const makeTweetResult = (id: string, text: string, username = 'testuser') => ({
    rest_id: id,
    legacy: {
      full_text: text,
      created_at: '2024-01-01T00:00:00Z',
      reply_count: 1,
      retweet_count: 2,
      favorite_count: 3,
      conversation_id_str: id,
    },
    core: {
      user_results: {
        result: {
          rest_id: '12345',
          legacy: {
            screen_name: username,
            name: 'Test User',
          },
        },
      },
    },
  });

  const makeTimelineResponse = (tweets: ReturnType<typeof makeTweetResult>[], cursor?: string) => ({
    data: {
      user: {
        result: {
          timeline: {
            timeline: {
              instructions: [
                {
                  type: 'TimelineAddEntries',
                  entries: [
                    ...tweets.map((t) => ({
                      entryId: `tweet-${t.rest_id}`,
                      content: {
                        entryType: 'TimelineTimelineItem',
                        itemContent: {
                          tweet_results: {
                            result: t,
                          },
                        },
                      },
                    })),
                    ...(cursor
                      ? [
                          {
                            entryId: 'cursor-bottom-123',
                            content: {
                              entryType: 'TimelineTimelineCursor',
                              cursorType: 'Bottom',
                              value: cursor,
                            },
                          },
                        ]
                      : []),
                  ],
                },
              ],
            },
          },
        },
      },
    },
  });

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it('fetches and parses user tweets', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () =>
        makeTimelineResponse([makeTweetResult('1', 'First tweet'), makeTweetResult('2', 'Second tweet')]),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweets('12345', 10);

    expect(result.success).toBe(true);
    expect(result.tweets?.length).toBe(2);
    expect(result.tweets?.[0].id).toBe('1');
    expect(result.tweets?.[0].text).toBe('First tweet');
    expect(result.tweets?.[1].id).toBe('2');
    expect(result.tweets?.[1].text).toBe('Second tweet');
  });

  it('respects count parameter', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () =>
        makeTimelineResponse([
          makeTweetResult('1', 'First'),
          makeTweetResult('2', 'Second'),
          makeTweetResult('3', 'Third'),
        ]),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweets('12345', 2);

    expect(result.success).toBe(true);
    expect(result.tweets?.length).toBe(2);
  });

  it('returns empty array for user with no tweets', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => makeTimelineResponse([]),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweets('12345', 10);

    expect(result.success).toBe(true);
    expect(result.tweets).toEqual([]);
  });

  it('extracts cursor for pagination', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => makeTimelineResponse([makeTweetResult('1', 'Tweet')], 'next-cursor-abc'),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 20, { maxPages: 1 });

    expect(result.success).toBe(true);
    expect(result.nextCursor).toBe('next-cursor-abc');
  });

  it('handles API errors gracefully', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => 'Internal Server Error',
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweets('12345', 10);

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 500');
  });
});

describe('TwitterClient getUserTweetsPaged', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  const makeTweetResult = (id: string, text: string) => ({
    rest_id: id,
    legacy: {
      full_text: text,
      created_at: '2024-01-01T00:00:00Z',
      reply_count: 0,
      retweet_count: 0,
      favorite_count: 0,
      conversation_id_str: id,
    },
    core: {
      user_results: {
        result: {
          rest_id: '12345',
          legacy: {
            screen_name: 'testuser',
            name: 'Test User',
          },
        },
      },
    },
  });

  const makeTimelineResponse = (tweets: ReturnType<typeof makeTweetResult>[], cursor?: string) => ({
    data: {
      user: {
        result: {
          timeline: {
            timeline: {
              instructions: [
                {
                  type: 'TimelineAddEntries',
                  entries: [
                    ...tweets.map((t) => ({
                      entryId: `tweet-${t.rest_id}`,
                      content: {
                        entryType: 'TimelineTimelineItem',
                        itemContent: {
                          tweet_results: {
                            result: t,
                          },
                        },
                      },
                    })),
                    ...(cursor
                      ? [
                          {
                            entryId: 'cursor-bottom-123',
                            content: {
                              entryType: 'TimelineTimelineCursor',
                              cursorType: 'Bottom',
                              value: cursor,
                            },
                          },
                        ]
                      : []),
                  ],
                },
              ],
            },
          },
        },
      },
    },
  });

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it('requests only the remaining count', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () =>
        makeTimelineResponse(
          [makeTweetResult('1', 'Tweet 1'), makeTweetResult('2', 'Tweet 2'), makeTweetResult('3', 'Tweet 3')],
          'cursor-2',
        ),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 5, { pageDelayMs: 0 });

    expect(result.success).toBe(true);

    const [url] = mockFetch.mock.calls[0];
    const variablesRaw = new URL(url).searchParams.get('variables');
    expect(variablesRaw).not.toBeNull();
    const variables = JSON.parse(String(variablesRaw)) as { count?: number };
    expect(variables.count).toBe(5);
  });

  // The per-run safety cap was raised from 10 to 100 pages (about 2000 posts) so a run can read further back.
  it('enforces a hard 100 page cap by default', async () => {
    for (let page = 1; page <= 101; page += 1) {
      const startId = (page - 1) * 20 + 1;
      const tweets = Array.from({ length: 20 }, (_v, index) => {
        const id = String(startId + index);
        return makeTweetResult(id, `Tweet ${id}`);
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse(tweets, `cursor-${page + 1}`),
      });
    }

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 9999, { pageDelayMs: 0 });

    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(100);
    expect(result.tweets?.length).toBe(2000);
    expect(result.nextCursor).toBe('cursor-101');
  });

  it('reads 2000 posts over 100 pages with the polite delay between every page', async () => {
    for (let page = 1; page <= 100; page += 1) {
      const tweets = Array.from({ length: 20 }, (_v, index) => {
        const id = String((page - 1) * 20 + index + 1);
        return makeTweetResult(id, `Tweet ${id}`);
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse(tweets, `cursor-${page + 1}`),
      });
    }
    const sleepSpy = vi
      .spyOn(TwitterClient.prototype as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep')
      .mockResolvedValue(undefined);

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 2000, { pageDelayMs: 1000 });

    expect(result.tweets?.length).toBe(2000);
    expect(mockFetch).toHaveBeenCalledTimes(100);
    expect(sleepSpy).toHaveBeenCalledTimes(99);
    expect(sleepSpy).toHaveBeenCalledWith(1000);
  });

  it('returns error for invalid limit', async () => {
    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 0);

    expect(result.success).toBe(false);
    expect(result.error).toContain('Invalid limit');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // F6: NaN or fractional numbers used to slip past the page cap and the limit; they are rejected before any request.
  it.each([
    ['limit 1.5', 1.5, undefined, 'Invalid limit: 1.5'],
    ['limit NaN', Number.NaN, undefined, 'Invalid limit: NaN'],
    ['maxPages NaN', 20, Number.NaN, 'Invalid maxPages: NaN'],
    ['maxPages -2', 20, -2, 'Invalid maxPages: -2'],
  ])('rejects %s without a request', async (_name, limit, maxPages, message) => {
    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', limit, { maxPages, pageDelayMs: 0 });

    expect(result.success).toBe(false);
    expect(result.error).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // F2: a page of only already-read posts is not the end while the cursor advances.
  it('reads on past a duplicate-only page while the cursor advances', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('1', 'a')], 'c2'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('1', 'a')], 'c3'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('2', 'b')]),
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 50, { pageDelayMs: 0 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2']);
    expect(result.nextCursor).toBeUndefined();
  });

  it('fetches multiple pages with cursor', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('1', 'Page 1 Tweet')], 'cursor-page-2'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('2', 'Page 2 Tweet')], 'cursor-page-3'),
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 40, {
      maxPages: 2,
      pageDelayMs: 0, // No delay for tests
    });

    expect(result.success).toBe(true);
    expect(result.tweets?.length).toBe(2);
    expect(result.tweets?.[0].id).toBe('1');
    expect(result.tweets?.[1].id).toBe('2');
    expect(result.nextCursor).toBe('cursor-page-3');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('respects maxPages limit', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('1', 'Tweet 1')], 'cursor-2'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('2', 'Tweet 2')], 'cursor-3'),
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 40, {
      maxPages: 2,
      pageDelayMs: 0,
    });

    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.nextCursor).toBe('cursor-3'); // Has more but stopped at maxPages
  });

  it('stops when no more cursor is returned', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('1', 'Tweet 1')], 'cursor-2'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('2', 'Tweet 2')]), // No cursor = end
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 100, {
      maxPages: 5,
      pageDelayMs: 0,
    });

    expect(result.success).toBe(true);
    expect(result.tweets?.length).toBe(2);
    expect(result.nextCursor).toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('deduplicates tweets across pages', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeTimelineResponse([makeTweetResult('1', 'Tweet 1')], 'cursor-2'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () =>
          makeTimelineResponse([
            makeTweetResult('1', 'Tweet 1'), // Duplicate
            makeTweetResult('2', 'Tweet 2'),
          ]),
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 40, {
      maxPages: 2,
      pageDelayMs: 0,
    });

    expect(result.success).toBe(true);
    expect(result.tweets?.length).toBe(2); // Not 3
    expect(result.tweets?.map((t) => t.id)).toEqual(['1', '2']);
  });

  it('resumes from provided cursor', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => makeTimelineResponse([makeTweetResult('5', 'Resumed Tweet')]),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getUserTweetsPaged('12345', 20, {
      maxPages: 1,
      cursor: 'resume-cursor-xyz',
      pageDelayMs: 0,
    });

    expect(result.success).toBe(true);
    expect(result.tweets?.[0].id).toBe('5');

    // Verify cursor was passed in the request
    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('resume-cursor-xyz');
  });
  describe('wholePages', () => {
    const pageOfFive = () =>
      makeTimelineResponse(
        ['1', '2', '3', '4', '5'].map((id) => makeTweetResult(id, `Tweet ${id}`)),
        'cursor-after-5',
      );

    it('keeps every tweet of the last page, so nextCursor skips no tweet', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 3, { wholePages: true, pageDelayMs: 0 });

      expect(result.success).toBe(true);
      expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3', '4', '5']);
      expect(result.nextCursor).toBe('cursor-after-5');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('still cuts the last page at the limit by default', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 3, { pageDelayMs: 0 });

      expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3']);
    });

    // F1: a cut first page of a run from the start has no cursor to re-read it; only a larger limit reaches 4 and 5.
    it('returns no cursor and flags the cut when the first page of a run without a cursor is cut', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 3, { pageDelayMs: 0 });

      expect(result).toMatchObject({ success: true, nextCursor: undefined, limitCutPage: true });
    });

    // F1: a cut later page is re-read from the cursor that fetched it, so resuming repeats posts but skips none.
    it('returns the cursor that fetched a cut later page', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => makeTimelineResponse([makeTweetResult('0', 'Tweet 0')], 'cursor-page-2'),
        })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 3, { pageDelayMs: 0, maxPages: 5 });

      expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['0', '1', '2']);
      expect(result).toMatchObject({ nextCursor: 'cursor-page-2', limitCutPage: true });
    });

    // F1: when the run's first page was fetched from --cursor and is cut, that same cursor is returned.
    it('returns the starting cursor when the first page of a resumed run is cut', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 3, { pageDelayMs: 0, cursor: 'start-cursor' });

      expect(result).toMatchObject({ nextCursor: 'start-cursor', limitCutPage: true });
    });

    // F1: a page that ends exactly at the limit is not cut, so its own next cursor is returned.
    it('returns the page cursor when the limit ends exactly at the page end', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 5, { pageDelayMs: 0 });

      expect(result.nextCursor).toBe('cursor-after-5');
      expect(result.limitCutPage).toBeUndefined();
    });

    it('fetches further pages while fewer tweets than the limit were read, within ceil(limit / 20) pages', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => pageOfFive() }).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () =>
          makeTimelineResponse(
            ['6', '7', '8'].map((id) => makeTweetResult(id, `Tweet ${id}`)),
            'cursor-after-8',
          ),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.getUserTweetsPaged('12345', 25, { wholePages: true, pageDelayMs: 0 });

      expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
      expect(result.nextCursor).toBe('cursor-after-8');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });
});

// Date jump for user-tweets: X search "from:handle since:... until:..." reaches posts the profile timeline does not.
describe('TwitterClient searchUserTweets', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  const makeSearchTweet = (id: string) => ({
    rest_id: id,
    legacy: {
      full_text: `Post ${id}`,
      created_at: 'Mon Jan 15 12:00:00 +0000 2024',
      reply_count: 0,
      retweet_count: 0,
      favorite_count: 0,
      conversation_id_str: id,
    },
    core: { user_results: { result: { rest_id: '12345', legacy: { screen_name: 'alpha', name: 'Alpha' } } } },
  });

  const makeSearchResponse = (ids: string[], cursor?: string) => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        search_by_raw_query: {
          search_timeline: {
            timeline: {
              instructions: [
                {
                  type: 'TimelineAddEntries',
                  entries: [
                    ...ids.map((id) => ({
                      entryId: `tweet-${id}`,
                      content: { itemContent: { tweet_results: { result: makeSearchTweet(id) } } },
                    })),
                    ...(cursor
                      ? [{ entryId: 'cursor-bottom-1', content: { cursorType: 'Bottom', value: cursor } }]
                      : []),
                  ],
                },
              ],
            },
          },
        },
      },
    }),
  });

  const rawQueryOf = (call: unknown[]) => {
    const variables = JSON.parse(String(new URL(String(call[0])).searchParams.get('variables'))) as {
      rawQuery?: string;
      cursor?: string;
    };
    return variables;
  };

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it('searches from:handle with since/until operators', async () => {
    mockFetch.mockResolvedValueOnce(makeSearchResponse(['1', '2']));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('@alpha', 20, { since: '2024-01-01', until: '2024-02-01' });

    expect(result.success).toBe(true);
    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2']);
    expect(rawQueryOf(mockFetch.mock.calls[0]).rawQuery).toBe('from:alpha since:2024-01-01 until:2024-02-01');
  });

  it('pages with the cursor and waits the delay between pages, stopping at the limit with the cursor of the cut page', async () => {
    mockFetch
      .mockResolvedValueOnce(makeSearchResponse(['1', '2'], 'c2'))
      .mockResolvedValueOnce(makeSearchResponse(['3', '4'], 'c3'));
    const sleepSpy = vi
      .spyOn(TwitterClient.prototype as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep')
      .mockResolvedValue(undefined);

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 3, { until: '2020-01-01', pageDelayMs: 700 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3']);
    expect(result.nextCursor).toBe('c2');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(rawQueryOf(mockFetch.mock.calls[0]).rawQuery).toBe('from:alpha until:2020-01-01');
    expect(rawQueryOf(mockFetch.mock.calls[1]).cursor).toBe('c2');
    expect(sleepSpy).toHaveBeenCalledTimes(1);
    expect(sleepSpy).toHaveBeenCalledWith(700);
  });

  // F1 regression: a limit inside a page used to return the cursor after that page, so resuming skipped post 4.
  it('loses no post when a run stops inside a page and the next run resumes from nextCursor', async () => {
    const pages: Record<string, ReturnType<typeof makeSearchResponse>> = {
      start: makeSearchResponse(['1', '2'], 'c2'),
      c2: makeSearchResponse(['3', '4', '5'], 'c3'),
      c3: makeSearchResponse(['6']),
    };
    mockFetch.mockImplementation(async (url: string) => pages[rawQueryOf([url]).cursor ?? 'start']);

    const client = new TwitterClient({ cookies: validCookies });
    const first = await client.searchUserTweets('alpha', 3, { since: '2024-01-01', pageDelayMs: 0 });
    const second = await client.searchUserTweets('alpha', 3, {
      since: '2024-01-01',
      cursor: first.nextCursor,
      pageDelayMs: 0,
    });

    expect(first.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3']);
    expect(first.nextCursor).toBe('c2');
    // Post 3 repeats; 4 and 5 are not skipped.
    expect(second.tweets?.map((tweet) => tweet.id)).toEqual(['3', '4', '5']);
  });

  // F1: no cursor can re-read the first page of a run from the start, so the result says a larger limit is needed.
  it('returns no cursor and flags the cut when the first search page is cut', async () => {
    mockFetch.mockResolvedValueOnce(makeSearchResponse(['1', '2', '3', '4'], 'page2'));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 3, { since: '2024-01-01', pageDelayMs: 0 });

    expect(result).toMatchObject({ success: true, nextCursor: undefined, limitCutPage: true });
    expect(result.tweets).toHaveLength(3);
  });

  it('stops at maxPages and returns the cursor to continue', async () => {
    mockFetch.mockResolvedValueOnce(makeSearchResponse(['1'], 'c2'));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 100, { since: '2024-01-01', maxPages: 1, pageDelayMs: 0 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1']);
    expect(result.nextCursor).toBe('c2');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('ends without a cursor when search has no more results', async () => {
    mockFetch.mockResolvedValueOnce(makeSearchResponse(['1'], 'c2')).mockResolvedValueOnce(makeSearchResponse([]));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 100, { since: '2024-01-01', pageDelayMs: 0 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1']);
    expect(result.nextCursor).toBeUndefined();
  });

  it('rejects a malformed date without a request, naming the bad value', async () => {
    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 20, { since: '2024-02-30' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('"2024-02-30"');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // F2 regression: a page of only already-read posts is not the end while the cursor advances.
  it('reads on past a duplicate-only page while the cursor advances', async () => {
    const pages: Record<string, ReturnType<typeof makeSearchResponse>> = {
      start: makeSearchResponse(['1'], 'C2'),
      C2: makeSearchResponse(['1'], 'C3'),
      C3: makeSearchResponse(['2']),
    };
    mockFetch.mockImplementation(async (url: string) => pages[rawQueryOf([url]).cursor ?? 'start']);

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 4, { since: '2024-01-01', pageDelayMs: 0 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2']);
    expect(result.nextCursor).toBeUndefined();
  });

  // F2: when the page budget ends on a page that added nothing, the advancing cursor is returned, never none.
  it('returns the advancing cursor when maxPages ends on a duplicate-only page', async () => {
    mockFetch
      .mockResolvedValueOnce(makeSearchResponse(['1'], 'C2'))
      .mockResolvedValueOnce(makeSearchResponse(['1'], 'C3'));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 4, { since: '2024-01-01', maxPages: 2, pageDelayMs: 0 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1']);
    expect(result.nextCursor).toBe('C3');
  });

  // F2: cycle protection stays: a cursor that comes back ends the run without a cursor and without refetching.
  it('stops without a cursor when the cursor cycles back to one already read', async () => {
    const pages: Record<string, ReturnType<typeof makeSearchResponse>> = {
      start: makeSearchResponse(['1'], 'A'),
      A: makeSearchResponse(['2'], 'B'),
      B: makeSearchResponse(['3'], 'A'),
    };
    mockFetch.mockImplementation(async (url: string) => pages[rawQueryOf([url]).cursor ?? 'start']);

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 10, { since: '2024-01-01', pageDelayMs: 0 });

    expect(result.tweets?.map((tweet) => tweet.id)).toEqual(['1', '2', '3']);
    expect(result.nextCursor).toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  // F6: a limit or page cap that is not a safe positive integer is rejected before any request, naming the value.
  it.each([
    ['limit 1.5', 1.5, undefined, 'Invalid limit: 1.5'],
    ['limit -1', -1, undefined, 'Invalid limit: -1'],
    ['limit Infinity', Number.POSITIVE_INFINITY, undefined, 'Invalid limit: Infinity'],
    ['maxPages NaN', 101, Number.NaN, 'Invalid maxPages: NaN'],
    ['maxPages 0.5', 10, 0.5, 'Invalid maxPages: 0.5'],
  ])('rejects %s without a request', async (_name, limit, maxPages, message) => {
    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', limit, { since: '2024-01-01', maxPages, pageDelayMs: 0 });

    expect(result.success).toBe(false);
    expect(result.error).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('passes a search HTTP error through', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.searchUserTweets('alpha', 20, { until: '2024-01-01' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 500');
  });
});

describe('userTweetsDateRangeError', () => {
  it('accepts YYYY-MM-DD calendar dates and an empty range', () => {
    expect(userTweetsDateRangeError({})).toBeNull();
    expect(userTweetsDateRangeError({ since: '2024-02-29', until: '2024-03-01' })).toBeNull();
  });

  // Found by the date property test: Date.UTC maps years 0-99 to 1900-1999, which rejected valid YYYY-MM-DD dates.
  it('accepts calendar dates in years 0000-0099', () => {
    expect(userTweetsDateRangeError({ since: '0050-01-01', until: '0099-12-31' })).toBeNull();
  });

  it('rejects other formats and impossible dates, naming flag and value', () => {
    expect(userTweetsDateRangeError({ since: '2024-1-5' }, { since: '--since', until: '--until' })).toBe(
      'Invalid --since "2024-1-5". Expected a date as YYYY-MM-DD (UTC).',
    );
    expect(userTweetsDateRangeError({ until: '2023-02-29' })).toContain('"2023-02-29"');
    expect(userTweetsDateRangeError({ until: '2024-01-01T00:00:00Z' })).toContain('"2024-01-01T00:00:00Z"');
  });

  it('rejects since on or after until, because until is exclusive', () => {
    expect(userTweetsDateRangeError({ since: '2024-01-01', until: '2024-01-01' })).toContain('before');
    expect(userTweetsDateRangeError({ since: '2024-02-01', until: '2024-01-01' })).toContain('before');
  });
});
