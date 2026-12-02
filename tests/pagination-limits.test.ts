import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../src/lib/twitter-client-types.js';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

// F6: every paged client method rejects a count or page cap that is not a safe positive integer (NaN, a fraction,
// zero or less, Infinity) with { success: false, error } naming the value, before any HTTP request.

const originalFetch = global.fetch;
let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn<typeof fetch>();
  global.fetch = mockFetch as unknown as typeof fetch;
});
afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

type Call = (client: TwitterClient) => Promise<Pick<SearchResult, 'success' | 'error'>>;

const calls: Array<[string, Call, string]> = [
  ['search count 1.5', (c) => c.search('cats', 1.5), 'Invalid count: 1.5'],
  ['search maxPages NaN', (c) => c.search('cats', 5, { maxPages: Number.NaN }), 'Invalid maxPages: NaN'],
  [
    'getAllSearchResults maxPages Infinity',
    (c) => c.getAllSearchResults('cats', { maxPages: Number.POSITIVE_INFINITY }),
    'Invalid maxPages: Infinity',
  ],
  ['searchUsers count -1', (c) => c.searchUsers('cats', -1), 'Invalid count: -1'],
  ['getAllSearchUsers maxPages 0', (c) => c.getAllSearchUsers('cats', { maxPages: 0 }), 'Invalid maxPages: 0'],
  ['getBookmarks count NaN', (c) => c.getBookmarks(Number.NaN), 'Invalid count: NaN'],
  ['getAllBookmarks maxPages 1.5', (c) => c.getAllBookmarks({ maxPages: 1.5 }), 'Invalid maxPages: 1.5'],
  [
    'getBookmarkFolderTimeline count Infinity',
    (c) => c.getBookmarkFolderTimeline('9', Number.POSITIVE_INFINITY),
    'Invalid count: Infinity',
  ],
  ['getLikes count 0', (c) => c.getLikes(0), 'Invalid count: 0'],
  ['getAllLikes maxPages -3', (c) => c.getAllLikes({ maxPages: -3 }), 'Invalid maxPages: -3'],
  ['getListTimeline count 2.5', (c) => c.getListTimeline('9', 2.5), 'Invalid count: 2.5'],
  ['getRepliesPaged maxPages NaN', (c) => c.getRepliesPaged('5', { maxPages: Number.NaN }), 'Invalid maxPages: NaN'],
  ['getThreadPaged maxPages 0.5', (c) => c.getThreadPaged('5', { maxPages: 0.5 }), 'Invalid maxPages: 0.5'],
];

// F6 (closure review): the string 'unlimited' is caller input like any other, not the internal "every item" limit of
// the getAll* methods. A JavaScript caller passing it as a count gets an error, not an unbounded read.
const NOT_A_NUMBER = 'unlimited' as unknown as number;
const stringLimitCalls: Array<[string, Call, string]> = [
  ['search', (c) => c.search('cats', NOT_A_NUMBER), 'Invalid count: unlimited'],
  ['searchUsers', (c) => c.searchUsers('cats', NOT_A_NUMBER), 'Invalid count: unlimited'],
  ['getBookmarks', (c) => c.getBookmarks(NOT_A_NUMBER), 'Invalid count: unlimited'],
  ['getBookmarkFolderTimeline', (c) => c.getBookmarkFolderTimeline('9', NOT_A_NUMBER), 'Invalid count: unlimited'],
  ['getLikes', (c) => c.getLikes(NOT_A_NUMBER), 'Invalid count: unlimited'],
  ['getListTimeline', (c) => c.getListTimeline('9', NOT_A_NUMBER), 'Invalid count: unlimited'],
  ['getUserTweetsPaged', (c) => c.getUserTweetsPaged('9', NOT_A_NUMBER), 'Invalid limit: unlimited'],
  ['searchUserTweets', (c) => c.searchUserTweets('alpha', NOT_A_NUMBER), 'Invalid limit: unlimited'],
];

describe('count methods reject the string "unlimited" before any request', () => {
  it.each(stringLimitCalls)('%s', async (_name, call, message) => {
    const result = await call(new TwitterClient({ cookies: validCookies }));

    expect(result.success).toBe(false);
    expect(result.error).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('paged client methods reject invalid numbers before any request', () => {
  it.each(calls)('%s', async (_name, call, message) => {
    const result = await call(new TwitterClient({ cookies: validCookies }));

    expect(result.success).toBe(false);
    expect(result.error).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
