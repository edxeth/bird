import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliContext } from '../src/cli/shared.js';
import { registerBookmarksCommand } from '../src/commands/bookmarks.js';
import { registerListsCommand } from '../src/commands/lists.js';
import { registerReadCommands } from '../src/commands/read.js';
import { registerSearchCommands } from '../src/commands/search.js';
import { registerUserTweetsCommand } from '../src/commands/user-tweets.js';
import { registerUserCommands } from '../src/commands/users.js';
import type { TweetData } from '../src/lib/twitter-client-types.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

// F3: every command run that ends with a next-page cursor makes it visible: in JSON stdout when the JSON shape has
// nextCursor, otherwise once on stderr. Stdout stays a clean Markdown document or the unchanged JSON shape.

const tweet: TweetData = { id: '1', text: 'hi', author: { username: 'alpha', name: 'Alpha' } };
const page = { success: true as const, tweets: [tweet], nextCursor: 'CURSOR2' };

afterEach(() => {
  vi.restoreAllMocks();
});

async function run(register: (program: Command, ctx: ReturnType<typeof createCliContext>) => void, args: string[]) {
  const ctx = createCliContext([], {}, false);
  ctx.resolveCredentialsFromOptions = async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth_token=auth; ct0=ct0', source: 'test' },
    warnings: [],
  });
  const program = new Command();
  register(program, ctx);
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    stdout.push(parts.join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    stderr.push(parts.join(' '));
  });
  await program.parseAsync(['node', 'bird', ...args]);
  const cursorLines = stderr.filter((line) => line.includes('CURSOR2'));
  return { stdout: stdout.join('\n'), cursorLines, stderr };
}

describe('next-page cursor hints', () => {
  it.each([
    ['search --all', registerSearchCommands, 'getAllSearchResults', ['search', 'cats', '--all', '--max-pages', '1']],
    ['search', registerSearchCommands, 'search', ['search', 'cats']],
    ['bookmarks --all', registerBookmarksCommand, 'getAllBookmarks', ['bookmarks', '--all', '--max-pages', '1']],
    ['bookmarks', registerBookmarksCommand, 'getBookmarks', ['bookmarks']],
    [
      'list-timeline --max-pages',
      registerListsCommand,
      'getAllListTimeline',
      ['list-timeline', '1234567890', '--max-pages', '1'],
    ],
    ['list-timeline', registerListsCommand, 'getListTimeline', ['list-timeline', '1234567890']],
    ['likes --all', registerUserCommands, 'getAllLikes', ['likes', '--all', '--max-pages', '1']],
    ['likes', registerUserCommands, 'getLikes', ['likes']],
  ] as const)(
    '%s prints the cursor once on stderr in text, Markdown and Obsidian mode',
    async (_name, register, method, args) => {
      vi.spyOn(TwitterClient.prototype, method).mockResolvedValue(page);
      for (const flags of [[], ['--markdown'], ['--obsidian']]) {
        const { stdout, cursorLines } = await run(register, [...args, ...flags]);
        expect(stdout).toContain('@alpha');
        expect(stdout).not.toContain('CURSOR2');
        expect(cursorLines).toEqual([expect.stringContaining('Use --cursor "CURSOR2" to continue.')]);
      }
    },
  );

  // F1: the first page of a run without --cursor was cut at -n; no cursor can re-read it, so the hint asks for a larger -n.
  it.each([
    [
      'user-tweets',
      registerUserTweetsCommand,
      'searchUserTweets',
      ['user-tweets', 'alpha', '--until', '2020-01-01', '-n', '1'],
      'tweets',
    ],
    ['search', registerSearchCommands, 'search', ['search', 'cats', '-n', '1'], 'tweets'],
    [
      'search --type people',
      registerSearchCommands,
      'searchUsers',
      ['search', 'cats', '--type', 'people', '-n', '1'],
      'users',
    ],
    // F8: bookmarks rebuilds the result after thread expansion; the cut-page flag must survive that.
    ['bookmarks', registerBookmarksCommand, 'getBookmarks', ['bookmarks', '-n', '1'], 'tweets'],
    [
      'bookmarks --folder-id',
      registerBookmarksCommand,
      'getBookmarkFolderTimeline',
      ['bookmarks', '--folder-id', '1234567890', '-n', '1'],
      'tweets',
    ],
    // F9: mentions has no --cursor, so it only ever hints at a larger -n.
    ['mentions', registerSearchCommands, 'search', ['mentions', '--user', 'alpha', '-n', '1'], 'mentions'],
  ] as const)(
    '%s hints at a larger -n, not a cursor, when -n cut the first page',
    async (_name, register, method, args, noun) => {
      vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
        success: true,
        userId: '42',
        username: 'alpha',
      });
      const cut = {
        success: true as const,
        tweets: [tweet],
        users: [{ id: '7', username: 'cat', name: 'Cat' }],
        limitCutPage: true,
      };
      vi.spyOn(TwitterClient.prototype, method).mockResolvedValue(cut);
      for (const flags of [[], ['--json']]) {
        const { stderr } = await run(register, [...args, ...flags]);
        const hints = stderr.filter((line) => line.includes('available'));
        expect(hints).toEqual([expect.stringContaining(`More ${noun} available. Rerun with a larger -n to see them.`)]);
        expect(stderr.join('\n')).not.toContain('--cursor');
      }
    },
  );

  // F1: a resumed run whose first page was cut gets its own --cursor back; repeating it with the same -n cannot get further.
  it('user-tweets --cursor hints at a larger -n when the page at that cursor holds more than -n', async () => {
    vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '42',
      username: 'alpha',
    });
    vi.spyOn(TwitterClient.prototype, 'getUserTweetsPaged').mockResolvedValue({
      ...page,
      limitCutPage: true,
      nextCursor: 'CURSOR2',
    });
    const { cursorLines } = await run(registerUserTweetsCommand, [
      'user-tweets',
      'alpha',
      '--cursor',
      'CURSOR2',
      '-n',
      '1',
    ]);
    expect(cursorLines).toEqual([expect.stringContaining('holds more than -n. Rerun it with a larger -n.')]);
  });

  // F1: a later cut page is re-read from its cursor, so continuing may repeat a few posts.
  it('says that continuing may repeat posts when -n cut a later page', async () => {
    vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ ...page, limitCutPage: true });
    const { cursorLines } = await run(registerSearchCommands, ['search', 'cats', '-n', '3']);
    expect(cursorLines).toEqual([expect.stringContaining('Use --cursor "CURSOR2" to continue (it may repeat a few).')]);
  });

  it('user-tweets --until --json with the default count keeps the JSON array and prints the cursor on stderr', async () => {
    vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '42',
      username: 'alpha',
    });
    vi.spyOn(TwitterClient.prototype, 'searchUserTweets').mockResolvedValue(page);
    const { stdout, cursorLines } = await run(registerUserTweetsCommand, [
      'user-tweets',
      'alpha',
      '--until',
      '2020-01-01',
      '--json',
    ]);
    expect(JSON.parse(stdout)).toEqual([tweet]);
    expect(cursorLines).toEqual([expect.stringContaining('--cursor "CURSOR2" with the same --since/--until')]);
  });

  it('user-tweets --json with -n above one page keeps the cursor in stdout only', async () => {
    vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '42',
      username: 'alpha',
    });
    vi.spyOn(TwitterClient.prototype, 'getUserTweetsPaged').mockResolvedValue(page);
    const { stdout, cursorLines } = await run(registerUserTweetsCommand, [
      'user-tweets',
      'alpha',
      '-n',
      '40',
      '--json',
    ]);
    expect(JSON.parse(stdout)).toEqual({ tweets: [tweet], nextCursor: 'CURSOR2' });
    expect(cursorLines).toEqual([]);
  });

  // F1: --cursor without --all reads up to -n through the count method, which gets the cursor; --all stays unbounded.
  it.each([
    ['bookmarks', registerBookmarksCommand, 'getBookmarks', 'getAllBookmarks', ['bookmarks'], []],
    [
      'bookmarks --folder-id',
      registerBookmarksCommand,
      'getBookmarkFolderTimeline',
      'getAllBookmarkFolderTimeline',
      ['bookmarks', '--folder-id', '1234567890'],
      ['1234567890'],
    ],
    ['likes', registerUserCommands, 'getLikes', 'getAllLikes', ['likes'], []],
    [
      'list-timeline',
      registerListsCommand,
      'getListTimeline',
      'getAllListTimeline',
      ['list-timeline', '1234567890'],
      ['1234567890'],
    ],
  ] as const)(
    '%s --cursor without --all reads up to -n',
    async (_name, register, bounded, unbounded, args, leading) => {
      const boundedSpy = vi.spyOn(TwitterClient.prototype, bounded).mockResolvedValue(page);
      const unboundedSpy = vi.spyOn(TwitterClient.prototype, unbounded).mockResolvedValue(page);

      await run(register, [...args, '--cursor', 'START', '-n', '3']);
      expect(boundedSpy).toHaveBeenCalledWith(...leading, 3, expect.objectContaining({ cursor: 'START' }));
      expect(unboundedSpy).not.toHaveBeenCalled();

      boundedSpy.mockClear();
      await run(register, [...args, '--cursor', 'START', '--all', '-n', '3']);
      expect(unboundedSpy).toHaveBeenCalledWith(...leading, expect.objectContaining({ cursor: 'START' }));
      expect(boundedSpy).not.toHaveBeenCalled();
    },
  );

  // F1 regression (review repro): search -n 1 --cursor C with three posts behind C returned all three. Through fake
  // HTTP it now returns one post and C itself, and the hint says the page at C holds more than -n.
  it('search -n 1 --cursor returns one post and its own cursor through the real client', async () => {
    const entry = (id: string) => ({
      content: {
        itemContent: {
          tweet_results: {
            result: {
              rest_id: id,
              legacy: { full_text: 'post' },
              core: { user_results: { result: { legacy: { screen_name: 'alpha', name: 'Alpha' } } } },
            },
          },
        },
      },
    });
    const body = {
      data: {
        search_by_raw_query: {
          search_timeline: { timeline: { instructions: [{ entries: ['1', '2', '3'].map(entry) }] } },
        },
      },
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body)));

    const { stdout, stderr } = await run(registerSearchCommands, ['search', 'x', '--cursor', 'C', '-n', '1', '--json']);
    const parsed = JSON.parse(stdout) as { tweets: Array<{ id: string }>; nextCursor: string | null };
    expect(parsed.tweets.map((t) => t.id)).toEqual(['1']);
    expect(parsed.nextCursor).toBe('C');
    expect(stderr.join('\n')).toContain('the page at --cursor "C" holds more than -n');
  });

  // F1 (closure review): list-timeline --cursor C --max-pages 2 -n 1 returned both posts of the page. --max-pages next
  // to --cursor (without --all) caps the pages of that -n read; it implies --all only on its own.
  it('list-timeline --cursor --max-pages -n 1 returns one post through the real client', async () => {
    const entry = (id: string) => ({
      content: {
        itemContent: {
          tweet_results: {
            result: {
              rest_id: id,
              legacy: { full_text: 'post' },
              core: { user_results: { result: { legacy: { screen_name: 'alpha', name: 'Alpha' } } } },
            },
          },
        },
      },
    });
    const body = {
      data: { list: { tweets_timeline: { timeline: { instructions: [{ entries: ['1', '2'].map(entry) }] } } } },
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body)));

    const { stdout } = await run(registerListsCommand, [
      'list-timeline',
      '12345',
      '--cursor',
      'C',
      '--max-pages',
      '2',
      '-n',
      '1',
      '--json',
    ]);
    const parsed = JSON.parse(stdout) as { tweets: Array<{ id: string }>; nextCursor: string | null };
    expect(parsed.tweets.map((t) => t.id)).toEqual(['1']);
    expect(parsed.nextCursor).toBe('C');
  });

  it('list-timeline --cursor --max-pages without --all calls the count method with both bounds', async () => {
    const boundedSpy = vi.spyOn(TwitterClient.prototype, 'getListTimeline').mockResolvedValue(page);
    const unboundedSpy = vi.spyOn(TwitterClient.prototype, 'getAllListTimeline').mockResolvedValue(page);
    await run(registerListsCommand, ['list-timeline', '12345', '--cursor', 'C', '--max-pages', '2', '-n', '3']);
    expect(boundedSpy).toHaveBeenCalledWith('12345', 3, expect.objectContaining({ cursor: 'C', maxPages: 2 }));
    expect(unboundedSpy).not.toHaveBeenCalled();
  });

  // F20 (closure review): mentions printed [] and nothing else after three advancing empty search pages, though page
  // four held a mention. It now names the search command that continues from the returned cursor.
  it('mentions prints a search --cursor command on stderr when paging stops at empty pages', async () => {
    const cursorEntry = (value: string) => ({ content: { cursorType: 'Bottom', value } });
    let requests = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      requests += 1;
      const entries = requests <= 3 ? [cursorEntry(`c${requests}`)] : [];
      return new Response(
        JSON.stringify({
          data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{ entries }] } } } },
        }),
      );
    });

    const { stdout, stderr } = await run(registerSearchCommands, ['mentions', '--user', 'alpha', '--json']);
    expect(JSON.parse(stdout)).toEqual([]);
    expect(requests).toBe(3);
    expect(stderr.join('\n')).toContain('bird search "@alpha" -n 10 --cursor "c3"');
  });

  it('user-tweets prints one cursor hint, not two, in text and Markdown mode', async () => {
    vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '42',
      username: 'alpha',
    });
    vi.spyOn(TwitterClient.prototype, 'searchUserTweets').mockResolvedValue(page);
    for (const flags of [[], ['--markdown']]) {
      const { cursorLines } = await run(registerUserTweetsCommand, [
        'user-tweets',
        'alpha',
        '--until',
        '2020-01-01',
        ...flags,
      ]);
      expect(cursorLines).toHaveLength(1);
    }
  });

  // F10: the real getReplies/getThread return the Bottom cursor of their single TweetDetail page (fake HTTP, no mocked
  // client method), and the CLI prints it once on stderr whenever stdout does not carry it: text, Markdown and the
  // non-paged JSON array. Paged JSON carries it in stdout instead.
  it.each([
    ['replies', ['replies', '5']],
    ['thread', ['thread', '5']],
  ] as const)('%s shows the cursor of a single-page read from the real client', async (_name, args) => {
    const authorCore = { user_results: { result: { rest_id: '9', legacy: { screen_name: 'alpha', name: 'Alpha' } } } };
    const tweetEntry = (id: string, inReplyTo?: string) => ({
      content: {
        itemContent: {
          tweet_results: {
            result: {
              rest_id: id,
              legacy: {
                full_text: `post ${id}`,
                conversation_id_str: '5',
                ...(inReplyTo ? { in_reply_to_status_id_str: inReplyTo } : {}),
              },
              core: authorCore,
            },
          },
        },
      },
    });
    const body = {
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [
            {
              entries: [tweetEntry('5'), tweetEntry('6', '5'), { content: { cursorType: 'Bottom', value: 'CURSOR2' } }],
            },
          ],
        },
      },
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body)));

    for (const flags of [[], ['--markdown'], ['--json']]) {
      const { stdout, cursorLines } = await run(registerReadCommands, [...args, ...flags]);
      expect(stdout).toContain('post 6');
      expect(stdout).not.toContain('CURSOR2');
      expect(cursorLines).toEqual([expect.stringContaining('Use --cursor "CURSOR2" to continue.')]);
    }
    const paged = await run(registerReadCommands, [...args, '--json', '--max-pages', '1']);
    expect(JSON.parse(paged.stdout)).toMatchObject({ nextCursor: 'CURSOR2' });
    expect(paged.cursorLines).toEqual([]);
  });
});
