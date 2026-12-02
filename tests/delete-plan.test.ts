import { describe, expect, it } from 'vitest';
import { parseDateFlag, planDeleteItem } from '../src/lib/delete-plan.js';
import type { GraphqlTweetResult, TweetData } from '../src/lib/twitter-client-types.js';
import { parseTweetsFromInstructions } from '../src/lib/twitter-client-utils.js';

const ACCOUNT_ID = '100';

function makeTweet(overrides: Partial<TweetData> = {}, raw: GraphqlTweetResult = {}): TweetData {
  return {
    id: '1',
    text: 'hello',
    author: { username: 'me', name: 'Me' },
    authorId: ACCOUNT_ID,
    createdAt: 'Mon Jan 15 12:00:00 +0000 2024',
    _raw: { rest_id: overrides.id ?? '1', legacy: {}, ...raw },
    ...overrides,
  };
}

describe('parseDateFlag', () => {
  it('returns undefined when the flag is absent', () => {
    expect(parseDateFlag(undefined, '--before')).toEqual({ ok: true, value: undefined });
  });

  it('parses a calendar date as UTC midnight', () => {
    expect(parseDateFlag('2024-01-15', '--before')).toEqual({ ok: true, value: Date.UTC(2024, 0, 15) });
  });

  it('parses an ISO 8601 date-time with an explicit zone', () => {
    expect(parseDateFlag('2024-01-15T10:30:00Z', '--after')).toEqual({
      ok: true,
      value: Date.UTC(2024, 0, 15, 10, 30),
    });
    expect(parseDateFlag('2024-01-15T10:30:00+02:00', '--after')).toEqual({
      ok: true,
      value: Date.UTC(2024, 0, 15, 8, 30),
    });
  });

  it.each([
    ['2024-02-30', 'impossible day'],
    ['2024-13-01', 'impossible month'],
    ['2024-01-15T10:30:00', 'date-time without a zone'],
    ['15/01/2024', 'non-ISO format'],
    ['yesterday', 'free text'],
    ['', 'empty value'],
  ])('rejects %s (%s) and names the flag and value', (raw) => {
    const result = parseDateFlag(raw, '--before');
    const error = result.ok ? undefined : result.error;
    expect(error).toContain('--before');
    expect(error).toContain(JSON.stringify(raw));
  });
});

describe('planDeleteItem', () => {
  it('plans a delete for an own post', () => {
    const item = planDeleteItem(makeTweet(), { accountId: ACCOUNT_ID, filters: {}, explicit: true });
    expect(item).toEqual({
      id: '1',
      status: 'planned',
      action: 'delete',
      createdAt: 'Mon Jan 15 12:00:00 +0000 2024',
      text: 'hello',
    });
  });

  it('plans an undo-repost with the original post ID for an own repost', () => {
    const tweet = makeTweet(
      { id: '2', text: 'RT @other: hi' },
      { legacy: { retweeted_status_result: { result: { rest_id: '999' } } } },
    );
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: false });
    expect(item).toMatchObject({ id: '2', status: 'planned', action: 'undo-repost', sourceId: '999' });
  });

  it('reads the original post ID through a visibility wrapper', () => {
    const tweet = makeTweet(
      { id: '2' },
      { legacy: { retweeted_status_result: { result: { tweet: { rest_id: '888' } } } } },
    );
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: false });
    expect(item).toMatchObject({ action: 'undo-repost', sourceId: '888' });
  });

  // Review F7: _raw keeps the TweetWithVisibilityResults wrapper, so the repost check must look inside it; an
  // undo-repost must never become a delete of the repost.
  it('plans an undo-repost for a repost whose _raw is a visibility wrapper', () => {
    const inner = { rest_id: '2', legacy: { retweeted_status_result: { result: { rest_id: '777' } } } };
    const tweet = makeTweet({ id: '2' });
    tweet._raw = { __typename: 'TweetWithVisibilityResults', limitedActionResults: {}, tweet: inner };
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: true });
    expect(item).toMatchObject({ status: 'planned', action: 'undo-repost', sourceId: '777' });
  });

  // Review F7, end to end: a wrapped repost parsed from a timeline keeps the wrapper in _raw and is still undone.
  it('plans an undo-repost for a wrapped repost parsed from a timeline, whose _raw keeps the wrapper', () => {
    const wrapped = {
      __typename: 'TweetWithVisibilityResults',
      limitedActionResults: { limited_actions: [{ action: 'Reply' }] },
      tweet: {
        rest_id: '2',
        legacy: {
          full_text: 'RT @other: hi',
          created_at: 'Mon Jan 15 12:00:00 +0000 2024',
          retweeted_status_result: { result: { rest_id: '777' } },
        },
        core: { user_results: { result: { rest_id: ACCOUNT_ID, legacy: { screen_name: 'me', name: 'Me' } } } },
      },
    };
    const [tweet] = parseTweetsFromInstructions(
      [{ entries: [{ content: { itemContent: { tweet_results: { result: wrapped as GraphqlTweetResult } } } }] }],
      { quoteDepth: 0, includeRaw: true },
    );
    expect(tweet?._raw).toEqual(wrapped);
    const item = planDeleteItem(tweet as TweetData, { accountId: ACCOUNT_ID, filters: {}, explicit: false });
    expect(item).toMatchObject({ id: '2', status: 'planned', action: 'undo-repost', sourceId: '777' });
  });

  it('fails a repost whose original post ID is missing', () => {
    const tweet = makeTweet({ id: '2' }, { legacy: { retweeted_status_result: {} } });
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: false });
    expect(item.status).toBe('failed');
    expect(item.action).toBeUndefined();
    expect(item.reason).toContain('original post ID');
  });

  it('fails an explicitly requested post by another account', () => {
    const tweet = makeTweet({ authorId: '200', author: { username: 'other', name: 'Other' } });
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: true });
    expect(item.status).toBe('failed');
    expect(item.action).toBeUndefined();
    expect(item.reason).toContain('@other');
  });

  it('skips a timeline post by another account', () => {
    const tweet = makeTweet({ authorId: '200', author: { username: 'other', name: 'Other' } });
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: false });
    expect(item.status).toBe('skipped');
    expect(item.action).toBeUndefined();
  });

  it('treats a post without an author ID as not owned', () => {
    const tweet = makeTweet({ authorId: undefined });
    const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: {}, explicit: true });
    expect(item.status).toBe('failed');
  });

  describe('date filters', () => {
    const created = Date.UTC(2024, 0, 15, 12);
    const plan = (filters: { beforeMs?: number; afterMs?: number }, createdAt?: string) =>
      planDeleteItem(makeTweet({ createdAt }), { accountId: ACCOUNT_ID, filters, explicit: false });
    const createdAt = 'Mon Jan 15 12:00:00 +0000 2024';

    it('keeps a post created strictly before --before', () => {
      expect(plan({ beforeMs: created + 1 }, createdAt).status).toBe('planned');
    });

    it('skips a post created at or after --before', () => {
      expect(plan({ beforeMs: created }, createdAt)).toMatchObject({ status: 'skipped' });
      expect(plan({ beforeMs: created }, createdAt).reason).toContain('--before');
    });

    it('keeps a post created strictly after --after', () => {
      expect(plan({ afterMs: created - 1 }, createdAt).status).toBe('planned');
    });

    it('skips a post created at or before --after', () => {
      expect(plan({ afterMs: created }, createdAt)).toMatchObject({ status: 'skipped' });
      expect(plan({ afterMs: created }, createdAt).reason).toContain('--after');
    });

    it('keeps a post inside a --after/--before window', () => {
      expect(plan({ afterMs: created - 1, beforeMs: created + 1 }, createdAt).status).toBe('planned');
    });

    it('skips a post with an unknown creation date when a filter is set', () => {
      expect(plan({ beforeMs: created }, undefined)).toMatchObject({ status: 'skipped' });
      expect(plan({ beforeMs: created }, 'not a date').status).toBe('skipped');
    });

    it('ignores an unknown creation date when no filter is set', () => {
      expect(plan({}, undefined).status).toBe('planned');
    });

    it('applies ownership before date filters for explicit IDs', () => {
      const tweet = makeTweet({ authorId: '200', createdAt });
      const item = planDeleteItem(tweet, { accountId: ACCOUNT_ID, filters: { beforeMs: created }, explicit: true });
      expect(item.status).toBe('failed');
    });
  });
});
