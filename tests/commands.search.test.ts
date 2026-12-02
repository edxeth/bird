import { Command } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerSearchCommands } from '../src/commands/search.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

describe('search command', () => {
  let program: Command;
  let mockContext: Partial<CliContext>;

  beforeEach(() => {
    program = new Command();
    mockContext = {
      resolveTimeoutFromOptions: () => undefined,
      resolveQuoteDepthFromOptions: () => undefined,
      resolveCredentialsFromOptions: async () => ({
        cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
        warnings: [],
      }),
      p: () => '',
      printTweetsResult: vi.fn<CliContext['printTweetsResult']>(),
    };
  });

  it('requires --all or --cursor when --max-pages is provided', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--max-pages', '2'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('--max-pages requires --all or --cursor'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  // People results are user profiles; Markdown output exists only for posts, so the flags must not be silently ignored.
  it.each(['--markdown', '--obsidian'])('rejects %s with --type people before any request', async (flag) => {
    const resolveCredentials = vi.fn<CliContext['resolveCredentialsFromOptions']>(
      mockContext.resolveCredentialsFromOptions,
    );
    mockContext.resolveCredentialsFromOptions = resolveCredentials;
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'people', flag])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining(`${flag} is not supported with --type people`));
      expect(resolveCredentials).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('requires positive --count when not paging', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--count', '0'])).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --count. Expected a positive integer.'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('requires positive --max-pages when paging', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--all', '--max-pages', '0'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Invalid --max-pages. Expected a positive integer.'),
      );
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('uses paged search when --all is set', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const getAllSpy = vi
      .spyOn(TwitterClient.prototype, 'getAllSearchResults')
      .mockResolvedValue({ success: true, tweets: [] });
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--all', '--json']);
      expect(getAllSpy).toHaveBeenCalledWith('cats', expect.objectContaining({ includeRaw: false }));
      expect(searchSpy).not.toHaveBeenCalled();
      expect(mockContext.printTweetsResult).toHaveBeenCalledWith(expect.objectContaining({ tweets: [] }), {
        format: 'json',
        usePagination: true,
        emptyMessage: 'No tweets found.',
      });
    } finally {
      getAllSpy.mockRestore();
      searchSpy.mockRestore();
    }
  });

  // F1: --cursor without --all reads up to -n (here the default 10), not every remaining page.
  it('reads up to -n from --cursor when --all is not set', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const getAllSpy = vi
      .spyOn(TwitterClient.prototype, 'getAllSearchResults')
      .mockResolvedValue({ success: true, tweets: [] });
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--cursor', 'cursor-1']);
      expect(searchSpy).toHaveBeenCalledWith('cats', 10, expect.objectContaining({ cursor: 'cursor-1' }));
      expect(getAllSpy).not.toHaveBeenCalled();
      expect(mockContext.printTweetsResult).toHaveBeenCalledWith(expect.objectContaining({ tweets: [] }), {
        format: 'text',
        usePagination: true,
        emptyMessage: 'No tweets found.',
        startCursor: 'cursor-1',
      });
    } finally {
      getAllSpy.mockRestore();
      searchSpy.mockRestore();
    }
  });

  // F1: --all with --cursor stays unbounded (bounded only by --max-pages).
  it('reads every page from --cursor when --all is set', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const getAllSpy = vi
      .spyOn(TwitterClient.prototype, 'getAllSearchResults')
      .mockResolvedValue({ success: true, tweets: [] });
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--all', '--cursor', 'cursor-1', '-n', '1']);
      expect(getAllSpy).toHaveBeenCalledWith('cats', expect.objectContaining({ cursor: 'cursor-1' }));
      expect(searchSpy).not.toHaveBeenCalled();
    } finally {
      getAllSpy.mockRestore();
      searchSpy.mockRestore();
    }
  });

  // F1: people search with --cursor alone reads up to -n too.
  it('reads up to -n people from --cursor when --all is not set (--type people)', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const usersSpy = vi.spyOn(TwitterClient.prototype, 'searchUsers').mockResolvedValue({ success: true, users: [] });
    const allSpy = vi
      .spyOn(TwitterClient.prototype, 'getAllSearchUsers')
      .mockResolvedValue({ success: true, users: [] });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'people', '--cursor', 'c1', '-n', '2']);
      expect(usersSpy).toHaveBeenCalledWith('cats', 2, { maxPages: undefined, cursor: 'c1' });
      expect(allSpy).not.toHaveBeenCalled();
    } finally {
      usersSpy.mockRestore();
      allSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  // F6: a fractional -n is rejected (naming the value) instead of being truncated, before any request.
  it('rejects a fractional --count with --cursor before searching', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });
    const getAllSpy = vi
      .spyOn(TwitterClient.prototype, 'getAllSearchResults')
      .mockResolvedValue({ success: true, tweets: [] });
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(
        program.parseAsync(['node', 'bird', 'search', 'cats', '--cursor', 'c1', '-n', '1.5']),
      ).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Invalid --count. Expected a positive integer. Got "1.5".'),
      );
      expect(searchSpy).not.toHaveBeenCalled();
      expect(getAllSpy).not.toHaveBeenCalled();
    } finally {
      searchSpy.mockRestore();
      getAllSpy.mockRestore();
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('passes the chosen tweet result type to search (--type photos)', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'photos']);
      expect(searchSpy).toHaveBeenCalledWith('cats', 10, expect.objectContaining({ type: 'photos' }));
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('defaults to the latest result type so existing behavior is unchanged', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats']);
      expect(searchSpy).toHaveBeenCalledWith('cats', 10, expect.objectContaining({ type: 'latest' }));
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('rejects an unknown --type value', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'gifs'])).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --type "gifs"'));
      expect(searchSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      searchSpy.mockRestore();
    }
  });

  it('prints people results as a JSON array of user profiles (--type people --json)', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const users = [{ id: '42', username: 'cat', name: 'Cat', followersCount: 7 }];
    const usersSpy = vi.spyOn(TwitterClient.prototype, 'searchUsers').mockResolvedValue({ success: true, users });
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'people', '-n', '5', '--json']);
      expect(usersSpy).toHaveBeenCalledWith('cats', 5, { maxPages: undefined, cursor: undefined });
      expect(searchSpy).not.toHaveBeenCalled();
      expect(JSON.parse(logSpy.mock.calls[0][0] as string)).toEqual(users);
      expect(mockContext.printTweetsResult).not.toHaveBeenCalled();
    } finally {
      usersSpy.mockRestore();
      searchSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('pages people results and prints users with nextCursor (--type people --all --max-pages)', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const users = [{ id: '42', username: 'cat', name: 'Cat' }];
    const allSpy = vi
      .spyOn(TwitterClient.prototype, 'getAllSearchUsers')
      .mockResolvedValue({ success: true, users, nextCursor: 'cursor-2' });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await program.parseAsync([
        'node',
        'bird',
        'search',
        'cats',
        '--type',
        'people',
        '--all',
        '--max-pages',
        '2',
        '--cursor',
        'cursor-1',
        '--json',
      ]);
      expect(allSpy).toHaveBeenCalledWith('cats', { maxPages: 2, cursor: 'cursor-1' });
      expect(JSON.parse(logSpy.mock.calls[0][0] as string)).toEqual({ users, nextCursor: 'cursor-2' });
    } finally {
      allSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('prints people results as text profiles', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const users = [{ id: '42', username: 'cat', name: 'Cat', description: 'meow', followersCount: 7 }];
    const usersSpy = vi.spyOn(TwitterClient.prototype, 'searchUsers').mockResolvedValue({ success: true, users });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'people']);
      const printed = logSpy.mock.calls.map((call) => String(call[0])).join('\n');
      expect(printed).toContain('@cat (Cat)');
      expect(printed).toContain('meow');
    } finally {
      usersSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('prints an empty-people message when no users match', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const usersSpy = vi.spyOn(TwitterClient.prototype, 'searchUsers').mockResolvedValue({ success: true, users: [] });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--type', 'people']);
      expect(logSpy).toHaveBeenCalledWith('No users found.');
    } finally {
      usersSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});
