import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { printUsers, registerUserCommands } from '../src/commands/users.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

const baseCtx = {
  resolveTimeoutFromOptions: () => undefined,
  resolveCredentialsFromOptions: async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
    warnings: [],
  }),
  p: () => '',
  printTweets: () => undefined,
} as unknown as CliContext;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('users commands', () => {
  it('requires --all when --max-pages is provided', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'following', '--max-pages', '2'])).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('--max-pages requires --all.'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('rejects --max-pages when only --cursor is provided', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(
        program.parseAsync(['node', 'bird', 'following', '--cursor', 'prev', '--max-pages', '2']),
      ).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('--max-pages requires --all.'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('emits pagination JSON when --cursor is provided', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
      nextCursor: 'next-1',
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program.parseAsync(['node', 'bird', 'following', '--cursor', 'prev', '--json']);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.users).toHaveLength(1);
    expect(payload.nextCursor).toBe('next-1');
  });

  // X can ignore the requested count (seen live: following -n 3 returned 50); -n stays exact and skips nobody.
  it('keeps -n exact when X returns more users than asked, and says to rerun with a larger -n', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: ['1', '2', '3', '4', '5'].map((id) => ({ id, username: `u${id}`, name: `U${id}` })),
      nextCursor: 'after-page',
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'following', '-n', '3', '--json']);

    const users = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(users.map((u: { id: string }) => u.id)).toEqual(['1', '2', '3']);
    const stderr = errorSpy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(stderr).toContain('Rerun with a larger -n');
    expect(stderr).not.toContain('after-page');
  });

  // Regression: plain --json printed no cursor at all, so a JSON caller could not read the next page.
  it('prints the next cursor on stderr for plain --json single-page mode', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
      nextCursor: 'next-1',
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'following', '--json']);

    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual([{ id: '1', username: 'alpha', name: 'Alpha' }]);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Next cursor: next-1'));
  });

  it('prints next cursor in non-JSON single-page mode', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
      nextCursor: 'next-1',
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program.parseAsync(['node', 'bird', 'following', '--cursor', 'prev']);

    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Next cursor: next-1'));
    expect(logSpy).toHaveBeenCalled();
  });

  it('emits pagination JSON for --all results', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
      nextCursor: 'next-1',
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program.parseAsync(['node', 'bird', 'following', '--all', '--max-pages', '1', '--json']);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.users).toHaveLength(1);
    expect(payload.nextCursor).toBe('next-1');
  });

  it('prints next cursor when stopping at max pages in non-JSON mode', async () => {
    vi.useFakeTimers();
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
      nextCursor: 'next-1',
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const run = program.parseAsync(['node', 'bird', 'following', '--all', '--max-pages', '1']);
    await vi.advanceTimersByTimeAsync(1000);
    await run;

    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Next cursor: next-1'));
    expect(logSpy).toHaveBeenCalled();
  });

  it('deduplicates users across pages in --all mode', async () => {
    vi.useFakeTimers();
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    const followingSpy = vi.spyOn(TwitterClient.prototype, 'getFollowing');
    followingSpy
      .mockResolvedValueOnce({
        success: true,
        users: [
          { id: '1', username: 'alpha', name: 'Alpha' },
          { id: '2', username: 'beta', name: 'Beta' },
        ],
        nextCursor: 'cursor-1',
      })
      .mockResolvedValueOnce({
        success: true,
        users: [
          { id: '2', username: 'beta', name: 'Beta' },
          { id: '3', username: 'gamma', name: 'Gamma' },
        ],
        nextCursor: undefined,
      });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const run = program.parseAsync(['node', 'bird', 'following', '--all', '--json']);
    await vi.advanceTimersByTimeAsync(1000);
    await run;

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.users).toHaveLength(3);
    expect(payload.users.map((user: { id: string }) => user.id)).toEqual(['1', '2', '3']);
  });

  // F2: a page with no new users is no longer an end by itself (see the next test); a repeated cursor still is.
  it('stops pagination when the cursor repeats', async () => {
    vi.useFakeTimers();
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    const followingSpy = vi.spyOn(TwitterClient.prototype, 'getFollowing');
    followingSpy
      .mockResolvedValueOnce({
        success: true,
        users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
        nextCursor: 'cursor-1',
      })
      .mockResolvedValueOnce({
        success: true,
        users: [{ id: '1', username: 'alpha', name: 'Alpha' }],
        nextCursor: 'cursor-1',
      });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const run = program.parseAsync(['node', 'bird', 'following', '--all', '--json']);
    await vi.advanceTimersByTimeAsync(1000);
    await run;

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.users).toHaveLength(1);
    expect(payload.nextCursor).toBeNull();
    expect(followingSpy).toHaveBeenCalledTimes(2);
  });

  // F2: a page of only already-listed users is not the end while X hands out a new cursor.
  it('reads on past a page with no new users while the cursor advances in --all mode', async () => {
    vi.useFakeTimers();
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '123', username: 'tester', name: 'Tester' },
    });
    const followingSpy = vi.spyOn(TwitterClient.prototype, 'getFollowing');
    followingSpy
      .mockResolvedValueOnce({ success: true, users: [{ id: '1', username: 'a', name: 'A' }], nextCursor: 'c1' })
      .mockResolvedValueOnce({ success: true, users: [{ id: '1', username: 'a', name: 'A' }], nextCursor: 'c2' })
      .mockResolvedValueOnce({ success: true, users: [{ id: '2', username: 'b', name: 'B' }], nextCursor: undefined });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const run = program.parseAsync(['node', 'bird', 'following', '--all', '--json']);
    await vi.advanceTimersByTimeAsync(3000);
    await run;

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.users.map((user: { id: string }) => user.id)).toEqual(['1', '2']);
    expect(payload.nextCursor).toBeNull();
    expect(followingSpy).toHaveBeenCalledTimes(3);
  });

  // F6: -n -1 (or 1.5) used to slice an over-returning page to "all but the last user"; it is rejected before any request.
  it.each([['-1'], ['1.5'], ['0'], ['abc']])(
    'rejects followers -n %s before any request, naming the value',
    async (count) => {
      const program = new Command();
      registerUserCommands(program, baseCtx);
      const followersSpy = vi
        .spyOn(TwitterClient.prototype, 'getFollowers')
        .mockResolvedValue({ success: true, users: [] });
      const userSpy = vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
        success: true,
        user: { id: '123', username: 'tester', name: 'Tester' },
      });
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no HTTP in this test'));
      vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        throw new Error(`exit ${code}`);
      }) as never);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(program.parseAsync(['node', 'bird', 'followers', '-n', count])).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining(`Invalid --count. Expected a positive integer. Got "${count}".`),
      );
      expect(followersSpy).not.toHaveBeenCalled();
      expect(userSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  // --user accepts @handle / handle / profile URL and resolves it to a user ID via the user lookup.
  it('resolves --user @handle to a user ID before fetching followers', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    const lookupSpy = vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '42',
      username: 'alpha',
    });
    const followersSpy = vi.spyOn(TwitterClient.prototype, 'getFollowers').mockResolvedValue({
      success: true,
      users: [{ id: '1', username: 'beta', name: 'Beta' }],
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'followers', '--user', '@alpha', '--json']);

    expect(lookupSpy).toHaveBeenCalledWith('alpha');
    expect(followersSpy).toHaveBeenCalledWith('42', 20, undefined);
  });

  it('resolves a profile URL given to --user for following', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    const lookupSpy = vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '42',
      username: 'alpha',
    });
    const followingSpy = vi.spyOn(TwitterClient.prototype, 'getFollowing').mockResolvedValue({
      success: true,
      users: [],
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'following', '--user', 'https://x.com/alpha', '--json']);

    expect(lookupSpy).toHaveBeenCalledWith('alpha');
    expect(followingSpy).toHaveBeenCalledWith('42', 20, undefined);
  });

  it('passes a numeric --user through as a user ID without a lookup', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    const lookupSpy = vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername');
    const followersSpy = vi.spyOn(TwitterClient.prototype, 'getFollowers').mockResolvedValue({
      success: true,
      users: [],
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'followers', '--user', '12345678', '--json']);

    expect(lookupSpy).not.toHaveBeenCalled();
    expect(followersSpy).toHaveBeenCalledWith('12345678', 20, undefined);
  });

  it('rejects an invalid --user value and names it', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const followersSpy = vi
      .spyOn(TwitterClient.prototype, 'getFollowers')
      .mockResolvedValue({ success: true, users: [] });

    await expect(program.parseAsync(['node', 'bird', 'followers', '--user', 'not a handle!'])).rejects.toThrow(
      'exit 1',
    );
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --user "not a handle!"'));
    expect(followersSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('exits 1 when the --user handle cannot be resolved', async () => {
    const program = new Command();
    registerUserCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: false,
      error: 'User @ghost not found',
    });
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const followingSpy = vi
      .spyOn(TwitterClient.prototype, 'getFollowing')
      .mockResolvedValue({ success: true, users: [] });

    await expect(program.parseAsync(['node', 'bird', 'following', '--user', '@ghost'])).rejects.toThrow('exit 1');
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('User @ghost not found'));
    expect(followingSpy).not.toHaveBeenCalled();
  });

  it('sends the looked-up user ID in the Followers GraphQL request (faked HTTP)', async () => {
    const originalFetch = global.fetch;
    const urls: string[] = [];
    global.fetch = vi.fn<(url: string) => Promise<Response>>(async (url) => {
      urls.push(url);
      if (url.includes('UserByScreenName')) {
        return new Response(
          JSON.stringify({
            data: {
              user: { result: { __typename: 'User', rest_id: '777', legacy: { screen_name: 'alpha', name: 'A' } } },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ data: { user: { result: { timeline: { timeline: { instructions: [] } } } } } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const program = new Command();
      registerUserCommands(program, baseCtx);
      await program.parseAsync(['node', 'bird', 'followers', '--user', 'alpha', '--json']);
    } finally {
      global.fetch = originalFetch;
    }

    const followersUrl = urls.find((url) => url.includes('/Followers?'));
    expect(followersUrl).toBeDefined();
    const variables = JSON.parse(String(new URL(String(followersUrl)).searchParams.get('variables'))) as {
      userId?: string;
    };
    expect(variables.userId).toBe('777');
  });

  // Review round 2 F22: X sends description: null for some users; text output prints them without a bio instead of
  // crashing (faked HTTP through the GraphQL user parser and the shared printer).
  it('prints users whose GraphQL bio is null', async () => {
    const originalFetch = global.fetch;
    const user = {
      __typename: 'User',
      rest_id: '3',
      legacy: { screen_name: 'nobio', name: 'No Bio', description: null },
    };
    global.fetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              user: {
                result: {
                  timeline: {
                    timeline: {
                      instructions: [{ entries: [{ content: { itemContent: { user_results: { result: user } } } }] }],
                    },
                  },
                },
              },
            },
          }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const program = new Command();
      registerUserCommands(program, baseCtx);
      await program.parseAsync(['node', 'bird', 'followers', '--user', '42']);
    } finally {
      global.fetch = originalFetch;
    }
    expect(log.mock.calls.map((call) => call.join(' '))).toEqual([
      '@nobio (No Bio)',
      '──────────────────────────────────────────────────',
    ]);
  });

  // Review round 2 F22: a library caller may still pass null for a missing bio.
  it('printUsers skips a null bio', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    printUsers([{ id: '1', username: 'a', name: 'A', description: null as unknown as string }], baseCtx);
    expect(log).toHaveBeenCalledWith('@a (A)');
    expect(log).toHaveBeenCalledTimes(2);
  });

  // Review round 2 F18: whoami prints the display name and handle without terminal control characters.
  it('whoami strips terminal control characters from the account name', async () => {
    vi.spyOn(TwitterClient.prototype, 'getCurrentUser').mockResolvedValue({
      success: true,
      user: { id: '1\u0007', username: 'me\u001b[2J', name: 'Real\rFake\u009b31m' },
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command();
    registerUserCommands(program, {
      ...baseCtx,
      l: () => '',
      resolveQuoteDepthFromOptions: () => undefined,
    } as unknown as CliContext);
    await program.parseAsync(['node', 'bird', 'whoami']);
    expect(log.mock.calls[0]?.[0]).toBe('@me[2J (RealFake31m)');
    expect(log.mock.calls[1]?.[0]).toBe('1');
  });
});
