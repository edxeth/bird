import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerUserTweetsCommand } from '../src/commands/user-tweets.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

const printTweetsResult = vi.fn<CliContext['printTweetsResult']>();
const ctx = {
  resolveTimeoutFromOptions: () => undefined,
  resolveQuoteDepthFromOptions: () => undefined,
  resolveCredentialsFromOptions: async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
    warnings: [],
  }),
  p: () => '',
  printTweetsResult,
} as unknown as CliContext;

afterEach(() => {
  vi.restoreAllMocks();
  printTweetsResult.mockReset();
});

function setup() {
  const program = new Command();
  registerUserTweetsCommand(program, ctx);
  const lookup = vi
    .spyOn(TwitterClient.prototype, 'getUserIdByUsername')
    .mockResolvedValue({ success: true, userId: '42', username: 'alpha', name: 'Alpha' });
  const timeline = vi
    .spyOn(TwitterClient.prototype, 'getUserTweetsPaged')
    .mockResolvedValue({ success: true, tweets: [] });
  const search = vi.spyOn(TwitterClient.prototype, 'searchUserTweets').mockResolvedValue({ success: true, tweets: [] });
  const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const run = (...args: string[]) => program.parseAsync(['node', 'bird', 'user-tweets', ...args]);
  return { lookup, timeline, search, exit, error, run };
}

describe('user-tweets command', () => {
  it('keeps the default: one page of 20 posts from the profile timeline', async () => {
    const { timeline, search, run } = setup();
    await run('@alpha');

    expect(timeline).toHaveBeenCalledWith('42', 20, {
      includeRaw: false,
      maxPages: undefined,
      cursor: undefined,
      pageDelayMs: 1000,
    });
    expect(search).not.toHaveBeenCalled();
  });

  // Longer profile history: up to 2000 posts (100 pages) per run instead of 200 (10 pages).
  it('accepts -n 2000 and --max-pages 100', async () => {
    const { timeline, run } = setup();
    await run('alpha', '-n', '2000', '--max-pages', '100');

    expect(timeline).toHaveBeenCalledWith('42', 2000, expect.objectContaining({ maxPages: 100, pageDelayMs: 1000 }));
  });

  it('rejects -n above 2000 and --max-pages above 100', async () => {
    const { timeline, error, run } = setup();
    await expect(run('alpha', '-n', '2001')).rejects.toThrow('exit 2');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Max 2000'));
    await expect(run('alpha', '--max-pages', '101')).rejects.toThrow('exit 2');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('max: 100'));
    expect(timeline).not.toHaveBeenCalled();
  });

  // Date jump: --since/--until read posts via X search from:handle since:/until:.
  it('uses X search with --since and --until and passes paging options', async () => {
    const { timeline, search, run } = setup();
    await run('@alpha', '--since', '2019-01-01', '--until', '2019-06-01', '-n', '500', '--delay', '1500');

    expect(search).toHaveBeenCalledWith('alpha', 500, {
      includeRaw: false,
      maxPages: undefined,
      cursor: undefined,
      pageDelayMs: 1500,
      since: '2019-01-01',
      until: '2019-06-01',
    });
    expect(timeline).not.toHaveBeenCalled();
  });

  it('uses X search with only --until', async () => {
    const { search, run } = setup();
    await run('alpha', '--until', '2015-01-01');

    expect(search).toHaveBeenCalledWith(
      'alpha',
      20,
      expect.objectContaining({ until: '2015-01-01', since: undefined }),
    );
  });

  it('rejects a malformed --since naming the bad value, before any request', async () => {
    const { lookup, search, error, run } = setup();
    await expect(run('alpha', '--since', '01/02/2024')).rejects.toThrow('exit 2');

    expect(error).toHaveBeenCalledWith(expect.stringContaining('Invalid --since "01/02/2024"'));
    expect(lookup).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('rejects --since that is not before --until', async () => {
    const { search, error, run } = setup();
    await expect(run('alpha', '--since', '2024-03-01', '--until', '2024-01-01')).rejects.toThrow('exit 2');

    expect(error).toHaveBeenCalledWith(expect.stringContaining('must be before --until'));
    expect(search).not.toHaveBeenCalled();
  });

  // UserTweets stops paging long before old posts (reported ~860-3200 posts); point to the search fallback.
  it('suggests --until with the day after the oldest post when the timeline ends before -n', async () => {
    const { timeline, error, run } = setup();
    timeline.mockResolvedValue({
      success: true,
      tweets: [
        { id: '2', text: 'b', author: { username: 'alpha', name: 'A' }, createdAt: 'Tue Mar 05 10:00:00 +0000 2024' },
        { id: '1', text: 'a', author: { username: 'alpha', name: 'A' }, createdAt: 'Sun Mar 03 23:30:00 +0000 2024' },
      ],
    });
    await run('alpha', '-n', '500');

    expect(error).toHaveBeenCalledWith(expect.stringContaining('--until 2024-03-04'));
  });

  it('gives no --until hint when the timeline filled -n', async () => {
    const { timeline, error, run } = setup();
    timeline.mockResolvedValue({
      success: true,
      tweets: [
        { id: '1', text: 'a', author: { username: 'alpha', name: 'A' }, createdAt: 'Sun Mar 03 23:30:00 +0000 2024' },
      ],
    });
    await run('alpha', '-n', '1');

    expect(error).not.toHaveBeenCalledWith(expect.stringContaining('--until'));
  });

  // Review round 2 F18: the profile name in the progress line on stderr is written by the account holder; terminal
  // control characters are removed, for the profile timeline and for the date-range search.
  it.each([
    [[], 'Fetching tweets from AB[31m (@alpha)...'],
    [['--since', '2024-01-01'], 'Searching posts from AB[31m (@alpha) (since 2024-01-01)...'],
  ])('strips terminal control characters from the profile name on stderr (%o)', async (extra, line) => {
    const { lookup, error, run } = setup();
    lookup.mockResolvedValue({ success: true, userId: '42', username: 'alpha', name: 'A\rB\u001b[31m' });
    await run('alpha', ...extra);
    const printed = error.mock.calls.map((call) => call.join(' '));
    expect(printed).toContain(line);
  });
});
