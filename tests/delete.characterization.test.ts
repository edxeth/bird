// Characterization of the delete command's per-post steps (design/state-machines.json, machine post-deletion):
// each way a chosen post is looked up, in a dry run and in a real run where X accepts or refuses. It pins the
// behavior from before the move to an explicit machine (implicit-to-explicit, make-explicit step 1).
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerDeleteCommand } from '../src/commands/delete.js';
import { TWEET_NOT_FOUND_ERROR } from '../src/lib/twitter-client-tweet-detail.js';
import type { GraphqlTweetResult, TweetData } from '../src/lib/twitter-client-types.js';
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

function post(id: string, over: Partial<TweetData> = {}, raw: GraphqlTweetResult = {}): TweetData {
  return {
    id,
    text: `post ${id}`,
    author: { username: ME.username, name: ME.name },
    authorId: ME.id,
    createdAt: 'Mon Jan 15 12:00:00 +0000 2024',
    _raw: { rest_id: id, legacy: {}, ...raw },
    ...over,
  };
}
const other = (id: string) => post(id, { authorId: '200', author: { username: 'other', name: 'Other' } });
const repostOf = (id: string, source: GraphqlTweetResult) =>
  post(id, {}, { legacy: { retweeted_status_result: { result: source } } });

const LOOKUPS: Record<string, { success: true; tweet: TweetData } | { success: false; error: string }> = {
  '1': { success: true, tweet: post('1') },
  '2': { success: true, tweet: repostOf('2', { rest_id: '900' }) },
  '3': { success: true, tweet: other('3') },
  '4': { success: true, tweet: repostOf('4', {}) },
  '5': { success: false, error: TWEET_NOT_FOUND_ERROR },
  '6': { success: false, error: 'HTTP 500' },
  '7': { success: true, tweet: post('7', { createdAt: 'Sat Jan 15 12:00:00 +0000 2022' }) },
};

let stdout: string[];
let calls: string[];

async function run(args: string[], x: { accepts: boolean }, timeline?: TweetData[] | null) {
  stdout = [];
  calls = [];
  vi.spyOn(TwitterClient.prototype, 'getTweet').mockImplementation(async (id: string) => LOOKUPS[id] as never);
  vi.spyOn(TwitterClient.prototype, 'getUserTweetsPaged').mockResolvedValue(
    timeline === null ? { success: false, error: 'HTTP 500' } : { success: true, tweets: timeline ?? [] },
  );
  const answer = x.accepts ? { success: true } : { success: false, error: 'refused' };
  vi.spyOn(TwitterClient.prototype, 'deleteTweet').mockImplementation(async (id: string) => {
    calls.push(`delete ${id}`);
    return answer;
  });
  vi.spyOn(TwitterClient.prototype, 'unretweet').mockImplementation(async (id: string) => {
    calls.push(`undo ${id}`);
    return answer;
  });
  const program = new Command();
  registerDeleteCommand(program, ctx);
  process.exitCode = undefined;
  let code: number;
  try {
    await program.parseAsync(['node', 'bird', 'delete', ...args, '--json', '--delay', '0']);
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    const match = EXIT_ERROR_REGEX.exec(error instanceof Error ? error.message : '');
    if (!match) {
      throw error;
    }
    code = Number(match[1]);
  }
  const report = JSON.parse(stdout.join('\n')) as {
    items: Array<{ id: string; status: string; action?: string }>;
    error?: string;
  };
  return {
    code,
    calls,
    error: report.error !== undefined,
    items: report.items.map((item) => `${item.id} ${item.status}${item.action ? ` ${item.action}` : ''}`),
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    stdout.push(args.join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({ success: true, user: ME });
});

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const NAMED = ['1', '2', '3', '4', '5', '6', '7', '--after', '2023-01-01'];
const LOOKED_UP = [
  '1 planned delete',
  '2 planned undo-repost',
  '3 failed',
  '4 failed',
  '5 skipped',
  '6 failed',
  '7 skipped',
];

describe('post-deletion characterization', () => {
  it('dry run: every look-up outcome, nothing sent', async () => {
    expect(await run(NAMED, { accepts: true })).toEqual({ code: 1, calls: [], error: false, items: LOOKED_UP });
  });

  it('real run, X accepts: listed posts become done', async () => {
    expect(await run([...NAMED, '--yes'], { accepts: true })).toEqual({
      code: 1,
      calls: ['undo 900', 'delete 1'], // Q2: reposts are undone before posts are deleted
      error: false,
      items: ['1 done delete', '2 done undo-repost', ...LOOKED_UP.slice(2)],
    });
  });

  it('real run, X refuses: listed posts become failed', async () => {
    expect(await run([...NAMED, '--yes'], { accepts: false })).toEqual({
      code: 1,
      calls: ['undo 900', 'delete 1'], // Q2: reposts are undone before posts are deleted
      error: false,
      items: ['1 failed delete', '2 failed undo-repost', ...LOOKED_UP.slice(2)],
    });
  });

  it('timeline: duplicates dropped, other accounts skipped, own posts listed then done', async () => {
    const timeline = [post('1'), other('8'), post('9')];
    expect(await run(['1', '--timeline'], { accepts: true }, timeline)).toEqual({
      code: 0,
      calls: [],
      error: false,
      items: ['1 planned delete', '8 skipped', '9 planned delete'],
    });
    expect(await run(['1', '--timeline', '--yes'], { accepts: true }, timeline)).toEqual({
      code: 0,
      calls: ['delete 1', 'delete 9'],
      error: false,
      items: ['1 done delete', '8 skipped', '9 done delete'],
    });
  });

  it('real run whose timeline cannot be read: nothing sent, listed posts stay listed', async () => {
    expect(await run(['1', '--timeline', '--yes'], { accepts: true }, null)).toEqual({
      code: 1,
      calls: [],
      error: true,
      items: ['1 planned delete'],
    });
  });
});
