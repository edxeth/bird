import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerReadCommands } from '../src/commands/read.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

describe('replies command', () => {
  const createMockContext = () =>
    ({
      resolveTimeoutFromOptions: () => undefined,
      resolveQuoteDepthFromOptions: () => 1,
      resolveTweetId: async (input: string) => input,
      resolveCredentialsFromOptions: async () => ({
        cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
        warnings: [],
      }),
      p: () => '',
      printTweets: () => undefined,
      printTweetsResult: () => undefined,
    }) as unknown as CliContext;

  it('uses pagination when --max-pages is provided', async () => {
    const program = new Command();
    registerReadCommands(program, createMockContext());

    const pagedSpy = vi
      .spyOn(TwitterClient.prototype, 'getRepliesPaged')
      .mockResolvedValue({ success: true, tweets: [], nextCursor: undefined });
    const unpagedSpy = vi.spyOn(TwitterClient.prototype, 'getReplies').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'replies', '123', '--max-pages', '2', '--json']);
      expect(pagedSpy).toHaveBeenCalledTimes(1);
      expect(unpagedSpy).toHaveBeenCalledTimes(0);
    } finally {
      pagedSpy.mockRestore();
      unpagedSpy.mockRestore();
    }
  });

  it('validates --max-pages is a positive integer', async () => {
    const program = new Command();
    registerReadCommands(program, createMockContext());

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(
        program.parseAsync(['node', 'bird', 'replies', '123', '--all', '--max-pages', '-1']),
      ).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --max-pages'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('validates --delay is a non-negative integer', async () => {
    const program = new Command();
    registerReadCommands(program, createMockContext());

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'replies', '123', '--all', '--delay', '-100'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --delay'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

describe('thread command', () => {
  const createMockContext = () =>
    ({
      resolveTimeoutFromOptions: () => undefined,
      resolveQuoteDepthFromOptions: () => 1,
      resolveTweetId: async (input: string) => input,
      resolveCredentialsFromOptions: async () => ({
        cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
        warnings: [],
      }),
      p: () => '',
      printTweets: () => undefined,
      printTweetsResult: () => undefined,
    }) as unknown as CliContext;

  it('uses pagination when --max-pages is provided', async () => {
    const program = new Command();
    registerReadCommands(program, createMockContext());

    const pagedSpy = vi
      .spyOn(TwitterClient.prototype, 'getThreadPaged')
      .mockResolvedValue({ success: true, tweets: [], nextCursor: undefined });
    const unpagedSpy = vi.spyOn(TwitterClient.prototype, 'getThread').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'thread', '123', '--max-pages', '2', '--json']);
      expect(pagedSpy).toHaveBeenCalledTimes(1);
      expect(unpagedSpy).toHaveBeenCalledTimes(0);
    } finally {
      pagedSpy.mockRestore();
      unpagedSpy.mockRestore();
    }
  });

  it('validates --max-pages is a positive integer', async () => {
    const program = new Command();
    registerReadCommands(program, createMockContext());

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'thread', '123', '--all', '--max-pages', '0'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --max-pages'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('validates --delay is a non-negative integer', async () => {
    const program = new Command();
    registerReadCommands(program, createMockContext());

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'thread', '123', '--all', '--delay', 'abc'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --delay'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

describe('read command', () => {
  const createMockContext = (overrides: Partial<CliContext> = {}) =>
    ({
      resolveTimeoutFromOptions: () => undefined,
      resolveQuoteDepthFromOptions: () => 1,
      resolveTweetId: async (input: string) => input,
      resolveCredentialsFromOptions: async () => ({
        cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
        warnings: [],
      }),
      p: () => '',
      getOutput: () => ({ plain: true, emoji: false, color: false, hyperlinks: false }),
      printTweets: vi.fn<CliContext['printTweets']>(),
      printTweetsResult: vi.fn<CliContext['printTweetsResult']>(),
      ...overrides,
    }) as unknown as CliContext;

  const tweet = { id: '1234567890123456789', text: 'hi', author: { username: 'alice', name: 'Alice' } };

  // Requirement: a t.co link is resolved to the post it points to before the post is fetched.
  it('reads the post a t.co link points to, as Markdown', async () => {
    const resolveTweetId = vi.fn<CliContext['resolveTweetId']>(async () => '1234567890123456789');
    const ctx = createMockContext({ resolveTweetId });
    const program = new Command();
    registerReadCommands(program, ctx);
    const getTweetSpy = vi.spyOn(TwitterClient.prototype, 'getTweet').mockResolvedValue({ success: true, tweet });

    try {
      await program.parseAsync(['node', 'bird', 'read', 'https://t.co/AbC123', '--markdown']);
      expect(resolveTweetId).toHaveBeenCalledWith('https://t.co/AbC123', { timeoutMs: undefined });
      expect(getTweetSpy).toHaveBeenCalledWith('1234567890123456789', { includeRaw: false });
      expect(ctx.printTweets).toHaveBeenCalledWith([tweet], { format: 'markdown', showSeparator: false });
    } finally {
      getTweetSpy.mockRestore();
    }
  });

  // Requirement: a t.co link that cannot be resolved fails with an error naming the link.
  it('exits with the resolution error when a t.co link does not lead to a post', async () => {
    const ctx = createMockContext({
      resolveTweetId: async () => {
        throw new Error('https://t.co/news1 does not lead to a post (it points to https://example.com/).');
      },
    });
    const program = new Command();
    registerReadCommands(program, ctx);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const getTweetSpy = vi.spyOn(TwitterClient.prototype, 'getTweet');

    try {
      await expect(program.parseAsync(['node', 'bird', 'read', 'https://t.co/news1'])).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('https://t.co/news1 does not lead to a post'));
      expect(getTweetSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      getTweetSpy.mockRestore();
    }
  });

  // Requirement: --markdown/--obsidian cannot be combined with --json, --json-full or each other.
  it.each([
    ['--markdown', '--json'],
    ['--obsidian', '--json-full'],
    ['--markdown', '--obsidian'],
  ])('rejects %s together with %s', async (first, second) => {
    const program = new Command();
    program.exitOverride();
    let stderr = '';
    program.configureOutput({
      writeErr: (s) => {
        stderr += s;
      },
    });
    registerReadCommands(program, createMockContext());
    const readCmd = program.commands.find((c) => c.name() === 'read');
    readCmd?.exitOverride();
    readCmd?.configureOutput({
      writeErr: (s) => {
        stderr += s;
      },
    });
    const getTweetSpy = vi.spyOn(TwitterClient.prototype, 'getTweet');

    try {
      await expect(program.parseAsync(['node', 'bird', 'read', '123', first, second])).rejects.toThrow(
        'cannot be used with',
      );
      expect(stderr).toContain(`option '${first}' cannot be used with option '${second}'`);
      expect(getTweetSpy).not.toHaveBeenCalled();
    } finally {
      getTweetSpy.mockRestore();
    }
  });
});
