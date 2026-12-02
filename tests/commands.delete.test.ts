import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerDeleteCommand } from '../src/commands/delete.js';
import { TWEET_NOT_FOUND_ERROR } from '../src/lib/twitter-client-tweet-detail.js';
import type { GraphqlTweetResult, TweetData } from '../src/lib/twitter-client-types.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

const identity = (text: string): string => text;
const LARGE_REPORT_FIXTURE = fileURLToPath(new URL('./fixtures/delete-large-report.ts', import.meta.url));
const EXIT_ERROR_REGEX = /^exit (\d+)$/;
const ME = { id: '100', username: 'me', name: 'Me' };

const ctx = {
  resolveTimeoutFromOptions: () => undefined,
  resolveCredentialsFromOptions: async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
    warnings: [],
  }),
  p: () => '',
  colors: { command: identity, muted: identity, section: identity },
} as unknown as CliContext;

function tweet(id: string, overrides: Partial<TweetData> = {}, raw: GraphqlTweetResult = {}): TweetData {
  return {
    id,
    text: `post ${id}`,
    author: { username: ME.username, name: ME.name },
    authorId: ME.id,
    createdAt: 'Mon Jan 15 12:00:00 +0000 2024',
    _raw: { rest_id: id, legacy: {}, ...raw },
    ...overrides,
  };
}

function repost(id: string, sourceId: string): TweetData {
  return tweet(
    id,
    { text: 'RT @other: hi' },
    { legacy: { retweeted_status_result: { result: { rest_id: sourceId } } } },
  );
}

function otherPost(id: string): TweetData {
  return tweet(id, { authorId: '200', author: { username: 'other', name: 'Other' } });
}

let stdout: string[];
let stderr: string[];
let getCurrentUser: ReturnType<typeof vi.spyOn>;
let getTweet: ReturnType<typeof vi.spyOn>;
let getUserTweetsPaged: ReturnType<typeof vi.spyOn>;
let deleteTweet: ReturnType<typeof vi.spyOn>;
let unretweet: ReturnType<typeof vi.spyOn>;

function useTweets(tweets: TweetData[]): void {
  const byId = new Map(tweets.map((t) => [t.id, t]));
  getTweet.mockImplementation(async (id: string) => {
    const found = byId.get(id);
    return found ? { success: true, tweet: found } : { success: false, error: TWEET_NOT_FOUND_ERROR };
  });
}

async function run(...args: string[]): Promise<number> {
  const program = new Command();
  // Subcommands inherit output settings at creation, so configure before registering.
  program.configureOutput({
    writeOut: (text) => {
      stdout.push(text);
    },
    writeErr: (text) => {
      stderr.push(text);
    },
  });
  registerDeleteCommand(program, activeCtx);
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

let activeCtx: CliContext;

beforeEach(() => {
  activeCtx = ctx;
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
  getCurrentUser = vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({ success: true, user: ME });
  getTweet = vi.spyOn(TwitterClient.prototype, 'getTweet');
  getUserTweetsPaged = vi.spyOn(TwitterClient.prototype, 'getUserTweetsPaged');
  deleteTweet = vi.spyOn(TwitterClient.prototype, 'deleteTweet').mockResolvedValue({ success: true });
  unretweet = vi.spyOn(TwitterClient.prototype, 'unretweet').mockResolvedValue({ success: true });
});

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

describe('delete command', () => {
  describe('dry run (no --yes)', () => {
    it('lists the planned actions and changes nothing', async () => {
      useTweets([tweet('1'), repost('2', '900')]);

      const code = await run('1', 'https://x.com/me/status/2');

      expect(code).toBe(0);
      expect(getTweet).toHaveBeenCalledWith('1', { includeRaw: true });
      expect(getTweet).toHaveBeenCalledWith('2', { includeRaw: true });
      expect(deleteTweet).not.toHaveBeenCalled();
      expect(unretweet).not.toHaveBeenCalled();
      const out = stdout.join('\n');
      expect(out).toContain('Would delete 1');
      expect(out).toContain('Would undo repost 2');
      expect(out).toContain('900');
      expect([...stdout, ...stderr].join('\n')).toContain('--yes');
    });

    it('exits 1 when a requested post belongs to another account', async () => {
      useTweets([otherPost('3')]);

      const code = await run('3');

      expect(code).toBe(1);
      expect(stderr.join('\n')).toContain('@other');
      expect(deleteTweet).not.toHaveBeenCalled();
    });
  });

  describe('with --yes', () => {
    it('deletes own posts and undoes own reposts via the original post ID', async () => {
      useTweets([tweet('1'), repost('2', '900')]);

      const code = await run('1', '2', '--yes', '--delay', '0');

      expect(code).toBe(0);
      expect(deleteTweet).toHaveBeenCalledTimes(1);
      expect(deleteTweet).toHaveBeenCalledWith('1');
      expect(unretweet).toHaveBeenCalledTimes(1);
      expect(unretweet).toHaveBeenCalledWith('900');
      const out = stdout.join('\n');
      expect(out).toContain('Deleted 1');
      expect(out).toContain('Undid repost 2');
    });

    it('never deletes a post by another account and exits 1', async () => {
      useTweets([tweet('1'), otherPost('3')]);

      const code = await run('1', '3', '--yes', '--delay', '0');

      expect(code).toBe(1);
      expect(deleteTweet).toHaveBeenCalledTimes(1);
      expect(deleteTweet).toHaveBeenCalledWith('1');
    });

    it('continues after a failed deletion and exits 1', async () => {
      useTweets([tweet('1'), tweet('2')]);
      deleteTweet.mockResolvedValueOnce({ success: false, error: 'HTTP 429: rate limited' });

      const code = await run('1', '2', '--yes', '--delay', '0');

      expect(code).toBe(1);
      expect(deleteTweet).toHaveBeenCalledTimes(2);
      expect(stderr.join('\n')).toContain('HTTP 429: rate limited');
      expect(stdout.join('\n')).toContain('Deleted 2');
    });

    it('reports a post it cannot read, still processes the others, and exits 1', async () => {
      useTweets([tweet('1')]);
      const readTweet = getTweet.getMockImplementation();
      getTweet.mockImplementation(async (id: string, options?: unknown) =>
        id === '500' ? { success: false, error: 'HTTP 500: upstream error' } : readTweet?.(id, options),
      );

      const code = await run('500', '1', '--yes', '--delay', '0');

      expect(code).toBe(1);
      expect(stderr.join('\n')).toContain('HTTP 500: upstream error');
      expect(deleteTweet).toHaveBeenCalledTimes(1);
      expect(deleteTweet).toHaveBeenCalledWith('1');
    });

    it('skips a requested post that X cannot find, so a rerun after deletions exits 0', async () => {
      useTweets([tweet('1')]);

      const code = await run('2', '1', '--yes', '--delay', '0', '--json');

      expect(code).toBe(0);
      expect(deleteTweet.mock.calls).toEqual([['1']]);
      const report = JSON.parse(stdout[0] ?? '');
      expect(report.items).toEqual([
        { id: '2', status: 'skipped', reason: expect.stringContaining('not found') },
        expect.objectContaining({ id: '1', status: 'done' }),
      ]);
    });

    it('waits --delay milliseconds between deletions', async () => {
      useTweets([tweet('1'), tweet('2')]);
      vi.useFakeTimers();
      try {
        const pending = run('1', '2', '--yes', '--delay', '5000');
        // Flush pending promises without moving the clock until the first deletion has run.
        for (let i = 0; i < 50 && deleteTweet.mock.calls.length === 0; i += 1) {
          await vi.advanceTimersByTimeAsync(0);
        }
        expect(deleteTweet).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(4999);
        expect(deleteTweet).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(await pending).toBe(0);
        expect(deleteTweet).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('--timeline', () => {
    it('reads the logged-in account timeline and applies date filters', async () => {
      getUserTweetsPaged.mockResolvedValue({
        success: true,
        tweets: [
          tweet('10', { createdAt: 'Wed Mar 06 12:00:00 +0000 2024' }),
          tweet('11', { createdAt: 'Mon Jan 15 12:00:00 +0000 2024' }),
          repost('12', '901'),
          tweet('13', { createdAt: 'Fri Dec 01 12:00:00 +0000 2023' }),
        ],
      });

      const code = await run(
        '--timeline',
        '-n',
        '50',
        '--after',
        '2024-01-01',
        '--before',
        '2024-02-01',
        '--yes',
        '--delay',
        '0',
      );

      expect(code).toBe(0);
      expect(getUserTweetsPaged).toHaveBeenCalledWith(ME.id, 50, { includeRaw: true, wholePages: true });
      expect(deleteTweet).toHaveBeenCalledTimes(1);
      expect(deleteTweet).toHaveBeenCalledWith('11');
      expect(unretweet).toHaveBeenCalledWith('901');
    });

    it('continues from --cursor', async () => {
      getUserTweetsPaged.mockResolvedValue({ success: true, tweets: [] });

      const code = await run('--timeline', '--cursor', 'CURSOR-1');

      expect(code).toBe(0);
      expect(getUserTweetsPaged).toHaveBeenCalledWith(ME.id, 20, {
        includeRaw: true,
        wholePages: true,
        cursor: 'CURSOR-1',
      });
    });

    it('prints the cursor for the next older entries in a dry run', async () => {
      getUserTweetsPaged.mockResolvedValue({ success: true, tweets: [tweet('1')], nextCursor: 'NEXT-1' });

      const code = await run('--timeline');

      expect(code).toBe(0);
      expect(stderr.join('\n')).toContain('--cursor "NEXT-1"');
    });

    it('reports the next cursor in JSON, also when no entry matched the filters', async () => {
      getUserTweetsPaged.mockResolvedValue({
        success: true,
        tweets: [tweet('1', { createdAt: 'Wed Mar 06 12:00:00 +0000 2024' })],
        nextCursor: 'NEXT-2',
      });

      const code = await run('--timeline', '--before', '2024-01-01', '--json');

      expect(code).toBe(0);
      const report = JSON.parse(stdout[0] ?? '');
      expect(report.nextCursor).toBe('NEXT-2');
      expect(report.items).toEqual([expect.objectContaining({ id: '1', status: 'skipped' })]);
    });

    it('omits nextCursor when the timeline has no older entries', async () => {
      getUserTweetsPaged.mockResolvedValue({ success: true, tweets: [tweet('1')] });

      const code = await run('--timeline', '--json');

      expect(code).toBe(0);
      expect(JSON.parse(stdout[0] ?? '')).not.toHaveProperty('nextCursor');
      expect(stderr.join('\n')).not.toContain('--cursor');
    });

    it('defaults to the 20 most recent timeline entries', async () => {
      getUserTweetsPaged.mockResolvedValue({ success: true, tweets: [] });

      const code = await run('--timeline');

      expect(code).toBe(0);
      expect(getUserTweetsPaged).toHaveBeenCalledWith(ME.id, 20, { includeRaw: true, wholePages: true });
    });

    it('does not process a post twice when it is both requested and on the timeline', async () => {
      useTweets([tweet('1')]);
      getUserTweetsPaged.mockResolvedValue({ success: true, tweets: [tweet('1'), tweet('2')] });

      const code = await run('1', '--timeline', '--yes', '--delay', '0');

      expect(code).toBe(0);
      expect(deleteTweet.mock.calls).toEqual([['1'], ['2']]);
    });

    it('exits 1 without deleting when the timeline cannot be read', async () => {
      useTweets([tweet('1')]);
      getUserTweetsPaged.mockResolvedValue({ success: false, error: 'HTTP 500' });

      const code = await run('1', '--timeline', '--yes');

      expect(code).toBe(1);
      expect(stderr.join('\n')).toContain('HTTP 500');
      expect(deleteTweet).not.toHaveBeenCalled();
    });

    it('still prints the JSON report when the timeline cannot be read', async () => {
      useTweets([tweet('1')]);
      getUserTweetsPaged.mockResolvedValue({ success: false, error: 'HTTP 500' });

      const code = await run('1', '--timeline', '--yes', '--json');

      expect(code).toBe(1);
      expect(deleteTweet).not.toHaveBeenCalled();
      expect(stdout).toHaveLength(1);
      const report = JSON.parse(stdout[0] ?? '');
      expect(report.dryRun).toBe(false);
      expect(report.error).toContain('HTTP 500');
      expect(report.items).toEqual([expect.objectContaining({ id: '1', status: 'planned', action: 'delete' })]);
    });
  });

  describe('--stdin', () => {
    it('reads IDs and URLs separated by any whitespace and merges them with arguments', async () => {
      useTweets([tweet('1'), tweet('2'), tweet('3')]);
      vi.spyOn(process, 'stdin', 'get').mockReturnValue(
        Readable.from(['2\n https://x.com/me/status/3\t', '\n\n1\n']) as unknown as typeof process.stdin,
      );

      const code = await run('1', '--stdin', '--yes', '--delay', '0');

      expect(code).toBe(0);
      expect(deleteTweet.mock.calls).toEqual([['1'], ['2'], ['3']]);
    });
  });

  describe('--json', () => {
    it('prints one JSON report with the account and every item', async () => {
      useTweets([tweet('1'), repost('2', '900'), otherPost('3')]);

      const code = await run('1', '2', '3', '--json');

      expect(code).toBe(1);
      expect(stdout).toHaveLength(1);
      const report = JSON.parse(stdout[0] ?? '');
      expect(report.dryRun).toBe(true);
      expect(report.account).toEqual({ id: ME.id, username: ME.username });
      expect(report.items).toEqual([
        expect.objectContaining({ id: '1', status: 'planned', action: 'delete' }),
        expect.objectContaining({ id: '2', status: 'planned', action: 'undo-repost', sourceId: '900' }),
        expect.objectContaining({ id: '3', status: 'failed' }),
      ]);
    });

    it('marks items done after --yes', async () => {
      useTweets([tweet('1')]);

      const code = await run('1', '--json', '--yes', '--delay', '0');

      expect(code).toBe(0);
      const report = JSON.parse(stdout[0] ?? '');
      expect(report.dryRun).toBe(false);
      expect(report.items).toEqual([expect.objectContaining({ id: '1', status: 'done', action: 'delete' })]);
    });
  });

  describe('process exit', () => {
    // A failing run must not cut off a large JSON report written to a pipe.
    it('writes the complete JSON report to a pipe before exiting 1', async () => {
      const itemCount = 200;
      const { code, output } = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', 'tsx', LARGE_REPORT_FIXTURE, String(itemCount), '5000'], {
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const chunks: Buffer[] = [];
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.on('error', reject);
        child.on('close', (exitCode) => resolve({ code: exitCode, output: Buffer.concat(chunks).toString('utf8') }));
      });

      expect(code).toBe(1);
      const report = JSON.parse(output);
      expect(report.items).toHaveLength(itemCount);
      expect(report.items.every((item: { status: string }) => item.status === 'failed')).toBe(true);
    }, 60_000);
  });

  describe('input validation', () => {
    it.each([
      [[], 'nothing to delete'],
      [['abc'], 'abc'],
      [['1', '--count', '5'], '--count'],
      [['--timeline', '--count', '0'], '--count'],
      [['--timeline', '--count', '201'], '200'],
      [['1', '--before', 'yesterday'], '--before'],
      [['1', '--after', 'tomorrow'], '--after'],
      [['1', '--after', '2024-02-01', '--before', '2024-01-01'], '--after'],
      [['1', '--after', '2024-01-01', '--before', '2024-01-01'], '--after'],
      [['1', '--delay', '-1'], '--delay'],
      [['1', '--delay', '1e6'], '--delay'],
      [['1', '--delay', '10ms'], '--delay'],
      [['--timeline', '-n', '1.9'], '--count'],
      [['--timeline', '-n', '5x'], '--count'],
      [['123oops'], '123oops'],
      [['https://notx.com/me/status/123'], 'notx.com'],
      [['https://x.com.evil.example/me/status/123'], 'evil'],
      [['https://x.com/me/status/123oops'], '123oops'],
      [['https://x.com/me/likes'], 'likes'],
      [['1', '--before'], '--before'],
      [['1', '--bogus'], '--bogus'],
      [['1', '--cursor', 'ABC'], '--cursor'],
      [['--timeline', '--cursor', ''], '--cursor'],
    ])('rejects %j with exit 2 before any request', async (args, message) => {
      const code = await run(...args);

      expect(code).toBe(2);
      expect(stderr.join('\n').toLowerCase()).toContain(message.toLowerCase());
      expect(getCurrentUser).not.toHaveBeenCalled();
      expect(deleteTweet).not.toHaveBeenCalled();
    });

    it.each([
      ['https://x.com/me/status/11', '11'],
      ['https://twitter.com/me/status/12?s=20', '12'],
      ['https://www.x.com/me/status/13/photo/1', '13'],
      ['https://mobile.twitter.com/me/status/14#reply', '14'],
      ['x.com/me/status/15', '15'],
      ['https://x.com/i/web/status/16', '16'],
      ['17', '17'],
    ])('accepts %s as post %s', async (input, id) => {
      useTweets([tweet(id)]);

      const code = await run(input);

      expect(code).toBe(0);
      expect(getTweet).toHaveBeenCalledWith(id, { includeRaw: true });
    });

    it('exits 0 for --help', async () => {
      const code = await run('--help');

      expect(code).toBe(0);
      const help = stdout.join('');
      expect(help).toContain('--timeline');
      // The help is the contract an agent reads: the cursor and every JSON field must be named.
      for (const term of ['--cursor', 'nextCursor', 'sourceId', 'reason', 'createdAt', 'error']) {
        expect(help).toContain(term);
      }
    });

    it('exits 1 before any request when credentials are missing, after printing credential warnings', async () => {
      activeCtx = {
        ...ctx,
        resolveCredentialsFromOptions: async () => ({
          cookies: { authToken: 'auth', ct0: undefined, cookieHeader: undefined },
          warnings: ['No ct0 cookie found'],
        }),
      } as unknown as CliContext;

      const code = await run('1', '--yes');

      expect(code).toBe(1);
      expect(stderr.join('\n')).toContain('No ct0 cookie found');
      expect(stderr.join('\n')).toContain('Missing required credentials');
      expect(getCurrentUser).not.toHaveBeenCalled();
      expect(deleteTweet).not.toHaveBeenCalled();
    });

    it('exits 1 without deleting when the logged-in account is unknown', async () => {
      getCurrentUser.mockResolvedValue({ success: false, error: 'HTTP 401' });

      const code = await run('1', '--yes');

      expect(code).toBe(1);
      expect(stderr.join('\n')).toContain('HTTP 401');
      expect(getTweet).not.toHaveBeenCalled();
      expect(deleteTweet).not.toHaveBeenCalled();
    });
  });
});
