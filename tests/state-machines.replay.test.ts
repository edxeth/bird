// Replays of leads from design/state-machines.json (implicit-to-explicit). Each test asserts what the owner decided
// (questions Q1 to Q6, answered 2026-12-02); each failed on the code the lead was found in.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerDeleteCommand } from '../src/commands/delete.js';
import { createRuntimeQueryIdStore, runtimeQueryIds } from '../src/lib/runtime-query-ids.js';
import { TWEET_NOT_FOUND_ERROR } from '../src/lib/twitter-client-tweet-detail.js';
import type { TweetData } from '../src/lib/twitter-client-types.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

const identity = (text: string): string => text;
const ME = { id: '100', username: 'me', name: 'Me' };
const EXIT_ERROR_REGEX = /^exit (\d+)$/;

const ctx = {
  resolveTimeoutFromOptions: () => undefined,
  resolveCredentialsFromOptions: async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
    warnings: [],
  }),
  p: () => '',
  colors: { command: identity, muted: identity, section: identity },
} as unknown as CliContext;

function ownPost(id: string): TweetData {
  return {
    id,
    text: `post ${id}`,
    author: { username: ME.username, name: ME.name },
    authorId: ME.id,
    createdAt: 'Mon Jan 15 12:00:00 +0000 2024',
    _raw: { rest_id: id, legacy: {} },
  };
}

function ownRepost(id: string, sourceId: string): TweetData {
  const post = ownPost(id);
  return { ...post, _raw: { rest_id: id, legacy: { retweeted_status_result: { result: { rest_id: sourceId } } } } };
}

let stdout: string[];
let stderr: string[];
let deleteTweet: ReturnType<typeof vi.spyOn>;
let getTweet: ReturnType<typeof vi.spyOn>;
let getUserTweetsPaged: ReturnType<typeof vi.spyOn>;

async function run(...args: string[]): Promise<number> {
  const program = new Command();
  registerDeleteCommand(program, ctx);
  process.exitCode = undefined;
  try {
    await program.parseAsync(['node', 'bird', 'delete', ...args]);
    return Number(process.exitCode ?? 0);
  } catch (error) {
    const match = EXIT_ERROR_REGEX.exec(error instanceof Error ? error.message : '');
    if (!match) {
      throw error;
    }
    return Number(match[1]);
  }
}

beforeEach(() => {
  stdout = [];
  stderr = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    stdout.push(args.join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    stderr.push(args.join(' '));
  });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({ success: true, user: ME });
  getTweet = vi
    .spyOn(TwitterClient.prototype, 'getTweet')
    .mockResolvedValue({ success: false, error: TWEET_NOT_FOUND_ERROR });
  getUserTweetsPaged = vi.spyOn(TwitterClient.prototype, 'getUserTweetsPaged');
  deleteTweet = vi.spyOn(TwitterClient.prototype, 'deleteTweet').mockResolvedValue({ success: true });
});

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

describe('post-deletion', () => {
  // Lead post-deletion/L-dry-run-list-drifts, Q1 answered: the real run takes the dry run's IDs, and --yes with
  // --timeline warns that it chooses the posts again.
  it("L-dry-run-list-drifts: a real run given the dry run's IDs deletes no post that the dry run did not list", async () => {
    // The dry run reads the newest entry of the timeline: post 1. Its JSON report holds the IDs to pass on.
    getUserTweetsPaged.mockResolvedValueOnce({ success: true, tweets: [ownPost('1')] });
    expect(await run('--timeline', '-n', '1', '--delay', '0', '--json')).toBe(0);
    const report = JSON.parse(stdout.join('\n')) as { items: Array<{ id: string; status: string }> };
    const listed = report.items.filter((item) => item.status === 'planned').map((item) => item.id);
    expect(listed).toEqual(['1']);

    // The user posts again (post 2), then confirms the list they checked by passing its IDs.
    getUserTweetsPaged.mockResolvedValue({ success: true, tweets: [ownPost('2'), ownPost('1')] });
    vi.spyOn(TwitterClient.prototype, 'getTweet').mockImplementation(async (id: string) => ({
      success: true,
      tweet: ownPost(id),
    }));
    expect(await run(...listed, '--delay', '0', '--yes')).toBe(0);

    // The loss: a post the user never saw in the dry run's list is deleted for good.
    const deleted = deleteTweet.mock.calls.map(([id]) => id);
    expect(deleted).toEqual(['1']);
    expect(getUserTweetsPaged).toHaveBeenCalledTimes(1);

    // A real run that chooses from the timeline again says so before it deletes anything.
    stderr = [];
    expect(await run('--timeline', '-n', '1', '--delay', '0', '--yes')).toBe(0);
    expect(stderr.some((line) => line.includes('--yes with --timeline'))).toBe(true);
  });

  // Lead post-deletion/L-own-post-and-its-repost, Q2 answered: a run undoes reposts before it deletes posts, so a
  // repost of a post that the same run deletes is undone while its original still exists.
  it('L-own-post-and-its-repost: a real run undoes the repost before it deletes the reposted post', async () => {
    const unretweet = vi.spyOn(TwitterClient.prototype, 'unretweet').mockResolvedValue({ success: true });
    vi.spyOn(TwitterClient.prototype, 'getTweet').mockImplementation(async (id: string) => ({
      success: true,
      tweet: id === '2' ? ownRepost('2', '1') : ownPost(id),
    }));

    // The post comes first in the list, its repost second.
    expect(await run('1', '2', '--delay', '0', '--yes')).toBe(0);

    expect(unretweet).toHaveBeenCalledWith('1');
    expect(deleteTweet).toHaveBeenCalledWith('1');
    expect(unretweet.mock.invocationCallOrder[0]).toBeLessThan(deleteTweet.mock.invocationCallOrder[0]);
  });

  // Owner decision 2026-12-02 (Q2 follow-up): when undoing a repost fails, the run does not delete that repost's
  // original post; it marks it skipped with the reason and still deletes the other posts.
  it('a failed undo of a repost keeps its original post and deletes the others', async () => {
    const unretweet = vi
      .spyOn(TwitterClient.prototype, 'unretweet')
      .mockResolvedValue({ success: false, error: 'HTTP 503' });
    vi.spyOn(TwitterClient.prototype, 'getTweet').mockImplementation(async (id: string) => ({
      success: true,
      tweet: id === '2' ? ownRepost('2', '1') : ownPost(id),
    }));

    const code = await run('1', '2', '3', '--delay', '0', '--yes', '--json');

    expect(unretweet).toHaveBeenCalledWith('1');
    expect(deleteTweet.mock.calls.map(([id]) => id)).toEqual(['3']);
    const report = JSON.parse(stdout.join('\n')) as { items: Array<{ id: string; status: string; reason?: string }> };
    expect(report.items).toEqual([
      expect.objectContaining({ id: '1', status: 'skipped', reason: expect.stringContaining('2') }),
      expect.objectContaining({ id: '2', status: 'failed', reason: 'HTTP 503' }),
      expect.objectContaining({ id: '3', status: 'done' }),
    ]);
    expect(code).toBe(1);
  });

  // Review F1: the dry run's IDs are what the real run may delete. A look-up whose answer names another post fails
  // that item before anything is planned or sent, for IDs given as arguments and through --stdin.
  describe('a look-up answered with another post', () => {
    const originalFetch = global.fetch;
    afterEach(() => {
      global.fetch = originalFetch;
    });

    it.each([
      ['as an argument', false],
      ['through --stdin', true],
    ])('deletes nothing when the ID is given %s', async (_label, viaStdin) => {
      getTweet.mockRestore();
      vi.spyOn(runtimeQueryIds, 'getQueryId').mockResolvedValue(null);
      // X answers the request for post 1 with the user's own post 2 (real response mapper, fake HTTP).
      const post2 = {
        rest_id: '2',
        legacy: { full_text: 'another own post', created_at: 'Mon Jan 15 12:00:00 +0000 2024' },
        core: { user_results: { result: { rest_id: ME.id, legacy: { screen_name: ME.username, name: ME.name } } } },
      };
      global.fetch = vi.fn<() => Promise<Response>>(async () =>
        Response.json({ data: { tweetResult: { result: post2 } } }),
      ) as unknown as typeof fetch;
      if (viaStdin) {
        vi.spyOn(process, 'stdin', 'get').mockReturnValue(Readable.from(['1\n']) as unknown as typeof process.stdin);
      }

      const code = await run(...(viaStdin ? ['--stdin'] : ['1']), '--delay', '0', '--yes', '--json');

      expect(deleteTweet).not.toHaveBeenCalled();
      const report = JSON.parse(stdout.join('\n')) as { items: Array<{ id: string; status: string; reason?: string }> };
      expect(report.items).toEqual([{ id: '1', status: 'failed', reason: expect.stringContaining('post 2') }]);
      expect(code).toBe(1);
    });
  });
});

describe('follow-relationship', () => {
  const FOLLOW_CODE = '8h9JVdV8dlSyqyRDJEPCsA'; // the follow operation's code (twitter-client-constants.ts:26)
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  // Lead follow-relationship/L-unfollow-sends-follow-code (question Q3): an unfollow never sends the follow code.
  it('L-unfollow-sends-follow-code: an unfollow whose usual routes fail never sends the follow operation', async () => {
    vi.spyOn(runtimeQueryIds, 'getQueryId').mockResolvedValue(null);
    vi.spyOn(runtimeQueryIds, 'getVerifiedQueryId').mockResolvedValue(null);
    const bodies: string[] = [];
    global.fetch = vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      bodies.push(`${String(url)} ${typeof init?.body === 'string' ? init.body : ''}`);
      if (String(url).includes('/1.1/friendships/')) {
        return new Response('rate limited', { status: 503 });
      }
      if (String(url).includes(FOLLOW_CODE)) {
        return Response.json({ data: { user: { result: { rest_id: '42', legacy: { screen_name: 'someone' } } } } });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const client = new TwitterClient({ cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: null, source: null } });
    const result = await client.unfollow('42');

    // The loss: the user asked to stop following, and the program sent the request that follows.
    expect(bodies.filter((body) => body.includes(FOLLOW_CODE))).toEqual([]);
    // Q3: when no unfollow route works, the unfollow fails.
    expect(result.success).toBe(false);
  });

  // Review F2: a code saved for the unfollow operation that is the follow code is never sent as an unfollow, even
  // when discovery verified it.
  it('an unfollow refuses a saved unfollow code that is the follow code', async () => {
    const savedUnfollow = async (name: string) => (name === 'DestroyFriendship' ? FOLLOW_CODE : null);
    vi.spyOn(runtimeQueryIds, 'getQueryId').mockImplementation(savedUnfollow);
    vi.spyOn(runtimeQueryIds, 'getVerifiedQueryId').mockImplementation(savedUnfollow);
    const urls: string[] = [];
    global.fetch = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
      urls.push(String(url));
      if (String(url).includes(FOLLOW_CODE)) {
        return Response.json({ data: { user: { result: { rest_id: '42' } } } });
      }
      return new Response('unavailable', { status: 503 });
    }) as unknown as typeof fetch;

    const client = new TwitterClient({ cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: null, source: null } });
    const result = await client.unfollow('42');

    expect(urls.filter((url) => url.includes(FOLLOW_CODE))).toEqual([]);
    expect(result.success).toBe(false);
  });

  // Closure review F6 (repro unfollow-error-success.ts): error 160 means "already following"; for an unfollow it is not
  // a success, so the unfollow tries its other routes and fails when none works.
  it('an unfollow answered with error 160 is not reported as done', async () => {
    vi.spyOn(runtimeQueryIds, 'getVerifiedQueryId').mockResolvedValue(null);
    const urls: string[] = [];
    global.fetch = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
      urls.push(String(url));
      return Response.json(
        { errors: [{ code: 160, message: 'You are already following this user.' }] },
        { status: 403 },
      );
    }) as unknown as typeof fetch;

    const client = new TwitterClient({ cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: null, source: null } });
    const result = await client.unfollow('42');

    expect(result.success).toBe(false);
    expect(urls).toContain('https://api.twitter.com/1.1/friendships/destroy.json');
    expect(urls.some((url) => url.includes('/DestroyFriendship'))).toBe(true);
  });

  // Review F2: discovery pairs a code with the operation in its own object, not with a neighbour's name.
  it('bundle discovery does not give the unfollow operation the follow code of the next object', async () => {
    const cachePath = path.join(os.tmpdir(), `bird-replay-${randomUUID()}`, 'query-ids.json');
    const page = '<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>';
    const bundle = `var m=[{operationName:"DestroyFriendship"},{queryId:"${FOLLOW_CODE}",operationName:"CreateFriendship"}];`;
    const fetchImpl = (async (url: string | URL) =>
      new Response(String(url).startsWith('https://x.com/') ? page : bundle, { status: 200 })) as typeof fetch;
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl });

    await store.refreshWithOutcome(['DestroyFriendship', 'CreateFriendship'], { force: true });

    expect(await store.getQueryId('DestroyFriendship')).toBeNull();
    expect(await store.getQueryId('CreateFriendship')).toBe(FOLLOW_CODE);
  });

  // Closure review F2: only an unfollow code whose pairing with the unfollow operation was found by the strict
  // extractor is sent; codes from older caches or loose pairings are not, and they cannot veto a proven code either.
  describe('operation-code provenance', () => {
    const ROTATED_FOLLOW = 'ROTATED_FOLLOW_CODE';
    const BUILT_IN_UNFOLLOW = 'ppXWuagMNXgvzx6WoXBW0Q'; // twitter-client-constants.ts:27, query-ids.json
    const PAGE = '<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>';
    const tempCache = () => path.join(os.tmpdir(), `bird-replay-${randomUUID()}`, 'query-ids.json');
    const serving = (bundle: string) =>
      (async (url: string | URL) =>
        new Response(String(url).startsWith('https://x.com/') ? PAGE : bundle, { status: 200 })) as typeof fetch;

    // The client reads codes through the shared store; point every store method at a store on a temporary file.
    function useStore(store: ReturnType<typeof createRuntimeQueryIdStore>): void {
      for (const [key, value] of Object.entries(store)) {
        if (typeof value === 'function') {
          vi.spyOn(runtimeQueryIds, key as 'getQueryId').mockImplementation(value as typeof store.getQueryId);
        }
      }
    }

    // A file as bird 0.9.0 wrote it: no per-code times and no list of verified operations.
    async function writeOldCache(cachePath: string, ids: Record<string, string>): Promise<void> {
      await mkdir(path.dirname(cachePath), { recursive: true });
      await writeFile(
        cachePath,
        JSON.stringify({
          fetchedAt: new Date().toISOString(),
          ttlMs: 86_400_000,
          ids,
          discovery: { pages: [], bundles: [] },
        }),
      );
    }

    // The fake X: only `succeedsFor` answers a GraphQL request with success; REST routes are unavailable.
    function fakeX(succeedsFor: string): string[] {
      const urls: string[] = [];
      global.fetch = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
        urls.push(String(url));
        return String(url).includes(succeedsFor)
          ? Response.json({ data: { user: { result: { rest_id: '42' } } } })
          : new Response('unavailable', { status: 503 });
      }) as unknown as typeof fetch;
      return urls;
    }

    const unfollow = () =>
      new TwitterClient({ cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: null, source: null } }).unfollow(
        '42',
      );
    const follow = () =>
      new TwitterClient({ cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: null, source: null } }).follow('42');

    // Repro new-extractor-follow.ts: two separate string literals are not one operation object.
    it('discovery does not pair names and codes across string literals and statements', async () => {
      const store = createRuntimeQueryIdStore({
        cachePath: tempCache(),
        fetchImpl: serving(`const a="operationName:'DestroyFriendship'";const b="queryId:'${ROTATED_FOLLOW}'";`),
      });
      const outcome = await store.refreshWithOutcome(['DestroyFriendship'], { force: true });
      expect(outcome._tag).toBe('NothingFound');
      expect(await store.getQueryId('DestroyFriendship')).toBeNull();
    });

    // Repro old-cache-follow.ts: an older bird saved a follow code as the unfollow code.
    it('an unfollow does not send an unfollow code that an older cache holds', async () => {
      const cachePath = tempCache();
      await writeOldCache(cachePath, { DestroyFriendship: ROTATED_FOLLOW });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX(ROTATED_FOLLOW);

      const result = await unfollow();

      expect(urls.filter((url) => url.includes(ROTATED_FOLLOW))).toEqual([]);
      expect(result.success).toBe(false);
    });

    // Repro unfollow-false-refusal.ts: an older cache's follow code that is the built-in unfollow code does not
    // keep the unfollow from sending it.
    it('an unproven cached follow code does not veto the built-in unfollow code', async () => {
      const cachePath = tempCache();
      await writeOldCache(cachePath, { CreateFriendship: BUILT_IN_UNFOLLOW });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX(BUILT_IN_UNFOLLOW);

      const result = await unfollow();

      expect(urls.some((url) => url.includes(`${BUILT_IN_UNFOLLOW}/DestroyFriendship`))).toBe(true);
      expect(result.success).toBe(true);
    });

    // The other direction of the provenance rule: a code the strict extractor paired is used.
    it('an unfollow sends a cached unfollow code that discovery paired in one object', async () => {
      const cachePath = tempCache();
      const store = createRuntimeQueryIdStore({
        cachePath,
        fetchImpl: serving(
          'var m=[{queryId:"FRESH_UNFOLLOW",operationName:"DestroyFriendship",operationType:"mutation"}];',
        ),
      });
      await store.refreshWithOutcome(['DestroyFriendship'], { force: true });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX('FRESH_UNFOLLOW');

      const result = await unfollow();

      expect(urls).toContain('https://x.com/i/api/graphql/FRESH_UNFOLLOW/DestroyFriendship');
      expect(result.success).toBe(true);
    });

    // Owner decision 2026-12-02: a follow sends only proven follow codes, like an unfollow. An older bird saved an
    // unfollow code as the follow code; the follow does not send it.
    it('a follow does not send a follow code that an older cache holds', async () => {
      const ROTATED_UNFOLLOW = 'ROTATED_UNFOLLOW_CODE';
      const cachePath = tempCache();
      await writeOldCache(cachePath, { CreateFriendship: ROTATED_UNFOLLOW });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX(ROTATED_UNFOLLOW);

      const result = await follow();

      expect(urls.filter((url) => url.includes(ROTATED_UNFOLLOW))).toEqual([]);
      expect(result.success).toBe(false);
    });

    // Owner decision 2026-12-02: an older cache's unfollow code that is the built-in follow code does not keep the
    // follow from sending it.
    it('an unproven cached unfollow code does not veto the built-in follow code', async () => {
      const cachePath = tempCache();
      await writeOldCache(cachePath, { DestroyFriendship: FOLLOW_CODE });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX(FOLLOW_CODE);

      const result = await follow();

      expect(urls.some((url) => url.includes(`${FOLLOW_CODE}/CreateFriendship`))).toBe(true);
      expect(result.success).toBe(true);
    });

    // Owner decision 2026-12-02: a verified cached follow code that is the built-in unfollow code is never sent as a
    // follow; a built-in unfollow code vetoes it.
    it('a follow refuses a verified cached follow code that is the built-in unfollow code', async () => {
      const cachePath = tempCache();
      const store = createRuntimeQueryIdStore({
        cachePath,
        fetchImpl: serving(`var m=[{queryId:"${BUILT_IN_UNFOLLOW}",operationName:"CreateFriendship"}];`),
      });
      await store.refreshWithOutcome(['CreateFriendship'], { force: true });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX(BUILT_IN_UNFOLLOW);

      const result = await follow();

      expect(urls.filter((url) => url.includes(BUILT_IN_UNFOLLOW))).toEqual([]);
      expect(result.success).toBe(false);
    });

    // The other direction for the follow: a code the strict extractor paired with the follow operation is used.
    it('a follow sends a cached follow code that discovery paired in one object', async () => {
      const cachePath = tempCache();
      const store = createRuntimeQueryIdStore({
        cachePath,
        fetchImpl: serving(
          'var m=[{queryId:"FRESH_FOLLOW",operationName:"CreateFriendship",operationType:"mutation"}];',
        ),
      });
      await store.refreshWithOutcome(['CreateFriendship'], { force: true });
      useStore(createRuntimeQueryIdStore({ cachePath }));
      const urls = fakeX('FRESH_FOLLOW');

      const result = await follow();

      expect(urls).toContain('https://x.com/i/api/graphql/FRESH_FOLLOW/CreateFriendship');
      expect(result.success).toBe(true);
    });
  });
});

describe('query-id-cache', () => {
  // Lead query-id-cache/L-partial-refresh-drops-codes (question Q5): a refresh of some operations keeps the saved
  // codes of the others.
  it('L-partial-refresh-drops-codes: refreshing some operations keeps the saved codes of the others', async () => {
    const cachePath = path.join(os.tmpdir(), `bird-replay-${randomUUID()}`, 'query-ids.json');
    const page = '<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>';
    const bundle = [
      'e.exports={queryId:"AAA",operationName:"CreateTweet"}',
      'e.exports={queryId:"HHH",operationName:"HomeTimeline"}',
    ].join('\n');
    const fetchImpl = (async (url: string | URL) =>
      new Response(String(url).startsWith('https://x.com/') ? page : bundle, { status: 200 })) as typeof fetch;

    // A request that met a 404 refreshed every operation: both codes are saved.
    const first = createRuntimeQueryIdStore({ cachePath, fetchImpl });
    await first.refresh(['CreateTweet', 'HomeTimeline'], { force: true });
    expect(await first.getQueryId('HomeTimeline')).toBe('HHH');

    // A later run of "bird query-ids --fresh" refreshes its own short list, which lacks the home timeline.
    const second = createRuntimeQueryIdStore({ cachePath, fetchImpl });
    await second.refresh(['CreateTweet'], { force: true });

    // The loss: the saved code for the home timeline is gone, so the next run falls back to the built-in code.
    const third = createRuntimeQueryIdStore({ cachePath, fetchImpl });
    expect(await third.getQueryId('HomeTimeline')).toBe('HHH');
  });

  const PAGE = '<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>';
  const serving = (bundle: string) =>
    (async (url: string | URL) =>
      new Response(String(url).startsWith('https://x.com/') ? PAGE : bundle, { status: 200 })) as typeof fetch;
  const OLD_SNAPSHOT = {
    fetchedAt: '2000-01-01T00:00:00.000Z',
    ttlMs: 86_400_000,
    ids: { Old: 'OLD' },
    discovery: { pages: [], bundles: [] },
  };

  // Review F4: two bird processes (two stores on one file) refresh at once; the later write keeps what the earlier
  // one saved for an operation the later one was not asked for.
  it('a refresh that finishes after another one keeps the codes the other one saved', async () => {
    const cachePath = path.join(os.tmpdir(), `bird-replay-${randomUUID()}`, 'query-ids.json');
    await mkdir(path.dirname(cachePath), { recursive: true });
    await writeFile(cachePath, JSON.stringify(OLD_SNAPSHOT));
    let release = () => undefined as void;
    let entered = () => undefined as void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowStarted = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const fast = createRuntimeQueryIdStore({
      cachePath,
      fetchImpl: serving('e.exports={queryId:"AAA",operationName:"CreateTweet"}'),
    });
    const fetchSlow = serving('e.exports={queryId:"BBB",operationName:"HomeTimeline"}');
    let blocked = false;
    const slow = createRuntimeQueryIdStore({
      cachePath,
      fetchImpl: (async (url: string | URL) => {
        if (!blocked) {
          blocked = true;
          entered();
          await gate;
        }
        return fetchSlow(url);
      }) as typeof fetch,
    });

    // The slow process loads the old file and starts discovery; the fast one refreshes and writes meanwhile.
    const slowRun = slow.refreshWithOutcome(['HomeTimeline'], { force: true });
    await slowStarted;
    await fast.refreshWithOutcome(['CreateTweet'], { force: true });
    release();
    await slowRun;

    const saved = JSON.parse(await readFile(cachePath, 'utf8')) as { ids: Record<string, string> };
    expect(saved.ids).toEqual({ Old: 'OLD', CreateTweet: 'AAA', HomeTimeline: 'BBB' });
  });

  // Review F5: a code kept from an old save keeps its age, so a partial refresh does not make it count as fresh.
  it('a partial refresh leaves a kept old code old', async () => {
    const cachePath = path.join(os.tmpdir(), `bird-replay-${randomUUID()}`, 'query-ids.json');
    await mkdir(path.dirname(cachePath), { recursive: true });
    await writeFile(cachePath, JSON.stringify({ ...OLD_SNAPSHOT, ids: { HomeTimeline: 'OLD' } }));
    let fetches = 0;
    const fetchImpl = serving('e.exports={queryId:"NEW",operationName:"CreateTweet"}');
    const store = createRuntimeQueryIdStore({
      cachePath,
      fetchImpl: (async (url: string | URL) => {
        fetches += 1;
        return fetchImpl(url);
      }) as typeof fetch,
    });

    const refreshed = await store.refreshWithOutcome(['CreateTweet'], { force: true });
    expect(refreshed.info?.isFresh).toBe(false);

    // An unforced refresh for the old code fetches again instead of answering StillFresh.
    const before = fetches;
    const outcome = await store.refreshWithOutcome(['HomeTimeline']);
    expect(outcome._tag).not.toBe('StillFresh');
    expect(fetches).toBeGreaterThan(before);
  });
  // Closure review F9 (repro fetch-age.ts): a code is dated from before discovery started, not from when the cache
  // is written, so a discovery that waited 48 hours on a bundle does not save a two-day-old code as fresh.
  it('a code found by a discovery that was suspended is dated from the start of that discovery', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const start = Date.parse('2026-01-01T00:00:00.000Z');
      vi.setSystemTime(start);
      const twoBundles =
        '<script src="https://abs.twimg.com/responsive-web/client-web/a.js"></script>' +
        '<script src="https://abs.twimg.com/responsive-web/client-web/b.js"></script>';
      let fetches = 0;
      const fetchImpl = (async (url: string | URL) => {
        fetches += 1;
        const target = String(url);
        if (target.startsWith('https://x.com/')) {
          return new Response(twoBundles);
        }
        if (target.endsWith('/a.js')) {
          return new Response('e.exports={queryId:"OLD",operationName:"CreateTweet"}');
        }
        // The laptop sleeps for two days while the second bundle loads.
        vi.setSystemTime(start + 48 * 60 * 60 * 1000);
        return new Response('no requested operation');
      }) as typeof fetch;
      const store = createRuntimeQueryIdStore({
        cachePath: path.join(os.tmpdir(), `bird-replay-${randomUUID()}`, 'query-ids.json'),
        fetchImpl,
      });

      const outcome = await store.refreshWithOutcome(['CreateTweet'], { force: true });

      expect(outcome.info?.snapshot.fetchedAtByOperation?.CreateTweet).toBe('2026-01-01T00:00:00.000Z');
      expect(outcome.info?.isFresh).toBe(false);
      const before = fetches;
      expect((await store.refreshWithOutcome(['CreateTweet']))._tag).not.toBe('StillFresh');
      expect(fetches).toBeGreaterThan(before);
    } finally {
      vi.useRealTimers();
    }
  });

  // Closure review F10 (repro symlink-cache.ts): a cache path that is a symlink stays one; writes reach its target,
  // and a process that uses the target directly shares the same file.
  describe('a cache path that is a symlink', () => {
    async function linkedCache(targetExists: boolean): Promise<{ target: string; alias: string }> {
      const dir = path.join(os.tmpdir(), `bird-replay-${randomUUID()}`);
      await mkdir(path.join(dir, 'real'), { recursive: true });
      const target = path.join(dir, 'real', 'query-ids.json');
      const alias = path.join(dir, 'link.json');
      if (targetExists) {
        await writeFile(target, JSON.stringify(OLD_SNAPSHOT));
      }
      await symlink(target, alias);
      return { target, alias };
    }
    const savedIds = async (file: string) =>
      (JSON.parse(await readFile(file, 'utf8')) as { ids: Record<string, string> }).ids;

    it('writes through the link to its target, and a writer of the target keeps what the alias writer saved', async () => {
      const { target, alias } = await linkedCache(true);

      await createRuntimeQueryIdStore({
        cachePath: alias,
        fetchImpl: serving('e.exports={queryId:"NEW",operationName:"CreateTweet"}'),
      }).refreshWithOutcome(['CreateTweet'], { force: true });
      await createRuntimeQueryIdStore({
        cachePath: target,
        fetchImpl: serving('e.exports={queryId:"HHH",operationName:"HomeTimeline"}'),
      }).refreshWithOutcome(['HomeTimeline'], { force: true });

      expect((await lstat(alias)).isSymbolicLink()).toBe(true);
      expect(await savedIds(target)).toEqual({ Old: 'OLD', CreateTweet: 'NEW', HomeTimeline: 'HHH' });
    });

    it('creates the target of a link whose target does not exist yet', async () => {
      const { target, alias } = await linkedCache(false);

      await createRuntimeQueryIdStore({
        cachePath: alias,
        fetchImpl: serving('e.exports={queryId:"NEW",operationName:"CreateTweet"}'),
      }).refreshWithOutcome(['CreateTweet'], { force: true });

      expect((await lstat(alias)).isSymbolicLink()).toBe(true);
      expect(await savedIds(target)).toEqual({ CreateTweet: 'NEW' });
    });
  });
});
