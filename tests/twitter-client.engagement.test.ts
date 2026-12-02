import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runtimeQueryIds } from '../src/lib/runtime-query-ids.js';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

// Review F13: the runtime query-ID store reads its cache path from BIRD_QUERY_IDS_CACHE when its module loads. Point
// it at a file that does not exist before the imports run, so a developer's cached IDs cannot change the requests.
const isolatedQueryIdCache = vi.hoisted(async () => {
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { randomUUID } = await import('node:crypto');
  const previous = process.env.BIRD_QUERY_IDS_CACHE;
  const cachePath = join(tmpdir(), `bird-engagement-test-${randomUUID()}`, 'query-ids-cache.json');
  process.env.BIRD_QUERY_IDS_CACHE = cachePath;
  return { cachePath, previous };
});

afterAll(async () => {
  const { previous } = await isolatedQueryIdCache;
  if (previous === undefined) {
    delete process.env.BIRD_QUERY_IDS_CACHE;
  } else {
    process.env.BIRD_QUERY_IDS_CACHE = previous;
  }
});

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('TwitterClient engagement', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  describe('like', () => {
    it('successfully likes a tweet', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { favorite_tweet: 'Done' } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.like('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(options.method).toBe('POST');
      expect(String(url)).toContain('/FavoriteTweet');
      const body = JSON.parse(options.body);
      expect(body.variables.tweet_id).toBe('1234567890');
    });

    it('returns error on HTTP failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
        text: async () => 'Forbidden',
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.like('1234567890');

      expect(result.success).toBe(false);
      expect(result.error).toContain('HTTP 403');
    });

    it('returns error on GraphQL errors', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: 'You have already favorited this Tweet.' }],
        }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.like('1234567890');

      expect(result.success).toBe(false);
      expect(result.error).toContain('already favorited');
    });

    it('retries on 404 with refreshed query IDs', async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'Not found' }).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { favorite_tweet: 'Done' } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.like('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('unlike', () => {
    it('successfully unlikes a tweet', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { unfavorite_tweet: 'Done' } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.unlike('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(options.method).toBe('POST');
      expect(String(url)).toContain('/UnfavoriteTweet');
    });
  });

  describe('retweet', () => {
    it('successfully retweets a tweet', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { create_retweet: { retweet_results: { result: {} } } } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.retweet('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(options.method).toBe('POST');
      expect(String(url)).toContain('/CreateRetweet');
    });
  });

  describe('unretweet', () => {
    it('successfully unretweets a tweet', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { unretweet: { source_tweet_results: {} } } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.unretweet('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(options.method).toBe('POST');
      expect(String(url)).toContain('/DeleteRetweet');
      const body = JSON.parse(options.body);
      expect(body.variables.tweet_id).toBe('1234567890');
      expect(body.variables.source_tweet_id).toBe('1234567890');
    });
  });

  describe('bookmark', () => {
    // X retired CreateBookmark (404 since 2026-12); the web app now sends BookmarkAdd with { tweetId }.
    // Without a cached ID, the baked-in fallback ID is used.
    it('successfully bookmarks a tweet', async () => {
      expect(runtimeQueryIds.cachePath).toBe((await isolatedQueryIdCache).cachePath);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { tweet_bookmark_put: 'Done' } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.bookmark('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(options.method).toBe('POST');
      expect(String(url)).toContain('/9559L3Eb62SZndMSVHIeNw/BookmarkAdd');
      expect(JSON.parse(String(options.body)).variables).toEqual({ tweetId: '1234567890' });
    });
  });

  describe('deleteTweet', () => {
    it('sends DeleteTweet with only the tweet ID', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { delete_tweet: { tweet_results: {} } } }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.deleteTweet('1234567890');

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(options.method).toBe('POST');
      expect(String(url)).toContain('/DeleteTweet');
      const body = JSON.parse(options.body);
      expect(body.variables).toEqual({ tweet_id: '1234567890' });
    });

    it('returns error on GraphQL errors', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ errors: [{ message: 'Rate limit exceeded' }] }),
      });

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.deleteTweet('1234567890');

      expect(result).toEqual({ success: false, error: 'Rate limit exceeded' });
    });
  });

  describe('error handling', () => {
    it('catches network errors', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'));

      const client = new TwitterClient({ cookies: validCookies });
      const result = await client.like('1234567890');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Network error');
    });
  });
});
