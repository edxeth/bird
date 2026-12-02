import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliContext } from '../src/cli/shared.js';
import {
  formatStatsLine,
  formatTweetsMarkdown,
  formatTweetUrlLine,
  hyperlink,
  labelPrefix,
  resolveOutputConfigFromArgv,
  resolveOutputConfigFromCommander,
  resolveTweetOutputFormat,
  statusPrefix,
  yamlString,
} from '../src/lib/output.js';
import type { GraphqlTweetResult, TweetData } from '../src/lib/twitter-client-types.js';
import { mapTweetResult } from '../src/lib/twitter-client-utils.js';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

const STATS_LINE_REGEX = /^- (?:Likes|Retweets|Replies)/gm;
const ANY_STAT_REGEX = /Likes|Retweets|Replies/;
// A < that opens one of these tags without a backslash before it.
const UNESCAPED_TAG_REGEX = /(^|[^\\])<(mark|img|b)\b/;
// Code points of C0 controls other than tab and line feed, DEL and C1 controls.
const controlCodePoints = (value: string) =>
  Array.from(value, (char) => char.codePointAt(0) ?? 0).filter(
    (code) => (code < 0x20 && code !== 0x09 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f),
  );

describe('output', () => {
  it('defaults to emoji + color + hyperlinks on TTY', () => {
    const cfg = resolveOutputConfigFromArgv([], {}, true);
    expect(cfg).toEqual({ plain: false, emoji: true, color: true, hyperlinks: true });
  });

  it('disables hyperlinks on non-TTY', () => {
    const cfg = resolveOutputConfigFromArgv([], {}, false);
    expect(cfg.hyperlinks).toBe(false);
  });

  it('plain disables emoji + color + hyperlinks', () => {
    const cfg = resolveOutputConfigFromArgv(['--plain'], {}, true);
    expect(cfg).toEqual({ plain: true, emoji: false, color: false, hyperlinks: false });
    expect(statusPrefix('ok', cfg)).toBe('[ok] ');
    expect(labelPrefix('url', cfg)).toBe('url: ');
  });

  it('NO_COLOR disables colors by default', () => {
    const cfg = resolveOutputConfigFromArgv([], { NO_COLOR: '1' }, true);
    expect(cfg.color).toBe(false);
  });

  it('TERM=dumb disables colors by default', () => {
    const cfg = resolveOutputConfigFromArgv([], { TERM: 'dumb' }, true);
    expect(cfg.color).toBe(false);
  });

  it('--no-color disables colors', () => {
    const cfg = resolveOutputConfigFromArgv(['--no-color'], {}, true);
    expect(cfg).toEqual({ plain: false, emoji: true, color: false, hyperlinks: true });
  });

  it('--no-emoji switches to text prefixes', () => {
    const cfg = resolveOutputConfigFromArgv(['--no-emoji'], {}, true);
    expect(cfg.emoji).toBe(false);
    expect(statusPrefix('warn', cfg)).toBe('Warning: ');
  });

  it('commander opts override defaults', () => {
    const cfg = resolveOutputConfigFromCommander({ emoji: false, color: false }, {}, true);
    expect(cfg).toEqual({ plain: false, emoji: false, color: false, hyperlinks: true });
    expect(statusPrefix('info', cfg)).toBe('Info: ');
    expect(labelPrefix('date', cfg)).toBe('Date: ');
  });

  it('commander plain wins over emoji/color', () => {
    const cfg = resolveOutputConfigFromCommander({ plain: true, emoji: true, color: true }, {}, true);
    expect(cfg).toEqual({ plain: true, emoji: false, color: false, hyperlinks: false });
  });

  it('commander disables hyperlinks on non-TTY', () => {
    const cfg = resolveOutputConfigFromCommander({}, {}, false);
    expect(cfg.hyperlinks).toBe(false);
  });

  it('formats stats line for all modes', () => {
    const stats = { likeCount: null, retweetCount: undefined, replyCount: 2 };

    expect(formatStatsLine(stats, { plain: true, emoji: false, color: false, hyperlinks: false })).toBe(
      'likes: 0  retweets: 0  replies: 2',
    );
    expect(formatStatsLine(stats, { plain: false, emoji: false, color: false, hyperlinks: false })).toBe(
      'Likes 0  Retweets 0  Replies 2',
    );
    expect(formatStatsLine(stats, { plain: false, emoji: true, color: false, hyperlinks: false })).toBe(
      '❤️ 0  🔁 0  💬 2',
    );
  });

  it('always includes tweet URL in all modes', () => {
    const id = '1234567890';
    const url = `https://x.com/i/status/${id}`;

    expect(formatTweetUrlLine(id, { plain: true, emoji: false, color: false, hyperlinks: false })).toContain(url);
    expect(formatTweetUrlLine(id, { plain: false, emoji: false, color: false, hyperlinks: false })).toContain(url);
    expect(formatTweetUrlLine(id, { plain: false, emoji: true, color: false, hyperlinks: true })).toContain(url);
  });

  it('hyperlink returns plain text when hyperlinks disabled', () => {
    const cfg = { plain: true, emoji: false, color: false, hyperlinks: false };
    expect(hyperlink('https://x.com/test', undefined, cfg)).toBe('https://x.com/test');
  });

  it('hyperlink returns plain text on non-TTY (hyperlinks: false)', () => {
    const cfg = { plain: false, emoji: true, color: false, hyperlinks: false };
    expect(hyperlink('https://x.com/test', undefined, cfg)).toBe('https://x.com/test');
  });

  it('hyperlink wraps URL with OSC 8 escapes when hyperlinks enabled', () => {
    const cfg = { plain: false, emoji: true, color: true, hyperlinks: true };
    const result = hyperlink('https://x.com/test', undefined, cfg);
    expect(result).toContain('\x1b]8;;');
    expect(result).toContain('\x07');
  });

  it('hyperlink uses custom display text', () => {
    const cfg = { plain: false, emoji: true, color: true, hyperlinks: true };
    const result = hyperlink('https://x.com/test', 'Click here', cfg);
    expect(result).toContain('Click here');
    expect(result).toContain('\x1b]8;;https://x.com/test\x07');
  });

  it('hyperlink strips OSC control characters from url and text', () => {
    const cfg = { plain: false, emoji: true, color: true, hyperlinks: true };
    const result = hyperlink('https://x.com/\u001btest\u0007', 'Hi\u001b\u0007', cfg);
    expect(result).not.toContain('\u001btest\u0007');
    expect(result).not.toContain('Hi\u001b\u0007');
  });

  it('printTweets respects emoji toggle for media/article/quotes', () => {
    const tweet: TweetData = {
      id: '1',
      text: 'hello world',
      author: { username: 'alice', name: 'Alice' },
      media: [{ type: 'photo', url: 'https://img/test.jpg' }],
      article: { title: 'Article title', previewText: 'Preview' },
      quotedTweet: {
        id: '2',
        text: 'quoted text',
        author: { username: 'bob', name: 'Bob' },
        media: [{ type: 'video', url: 'https://vid/test.mp4' }],
      },
    };

    const ctxEmoji = createCliContext([], {}, true);
    const logEmoji = vi.spyOn(console, 'log').mockImplementation(() => {});
    ctxEmoji.printTweets([tweet]);
    const emojiOutput = logEmoji.mock.calls.flat().join('\n');
    logEmoji.mockRestore();

    expect(emojiOutput).toContain('📰 Article title');
    expect(emojiOutput).toContain('🖼️ https://img/test.jpg');
    expect(emojiOutput).toContain('┌─ QT @bob:');
    expect(emojiOutput).toContain('🎬 https://vid/test.mp4');

    const ctxPlain = createCliContext(['--plain'], {}, true);
    const logPlain = vi.spyOn(console, 'log').mockImplementation(() => {});
    ctxPlain.printTweets([tweet]);
    const plainOutput = logPlain.mock.calls.flat().join('\n');
    logPlain.mockRestore();

    expect(plainOutput).toContain('Article: Article title');
    expect(plainOutput).toContain('PHOTO: https://img/test.jpg');
    expect(plainOutput).toContain('QT @bob:');
    expect(plainOutput).toContain('VIDEO: https://vid/test.mp4');
    expect(plainOutput).not.toContain('📰');
    expect(plainOutput).not.toContain('🖼️');
  });
});

describe('markdown output', () => {
  const tweet: TweetData = {
    id: '1',
    text: 'hello world\nsecond line',
    author: { username: 'alice', name: 'Alice' },
    createdAt: 'Wed Oct 10 20:19:24 +0000 2018',
    likeCount: 3,
    retweetCount: 1,
    replyCount: 0,
    media: [{ type: 'photo', url: 'https://img/test.jpg' }],
    quotedTweet: {
      id: '2',
      text: 'quoted text',
      author: { username: 'bob', name: 'Bob' },
      media: [{ type: 'video', url: 'https://vid/thumb.jpg', videoUrl: 'https://vid/test.mp4' }],
    },
  };

  // Requirement: Markdown shows author, handle, date, post link, text, media links and the quoted post, without ANSI.
  it('renders a post with media and a quoted post as Markdown', () => {
    expect(formatTweetsMarkdown([tweet])).toBe(
      [
        '### Alice (@alice)',
        '',
        'hello world',
        'second line',
        '',
        '![photo](https://img/test.jpg)',
        '',
        '> **Quoting Bob (@bob)**',
        '>',
        '> quoted text',
        '>',
        '> [video](https://vid/test.mp4)',
        '>',
        '> - Link: <https://x.com/bob/status/2>',
        '',
        '- Date: 2018-10-10T20:19:24.000Z',
        '- Likes: 3 · Retweets: 1 · Replies: 0',
        '- Link: <https://x.com/alice/status/1>',
      ].join('\n'),
    );
  });

  // Requirement: X Articles reuse the Markdown body that extractArticleText already produced.
  it('keeps a full article body as-is and labels an article preview', () => {
    const full: TweetData = {
      id: '5',
      text: 'My Title\n\n## Section\n\n- item',
      author: { username: 'carol', name: 'Carol' },
      article: { title: 'My Title' },
    };
    // A title-only article (text is just the title): the preview is its only content.
    const preview: TweetData = {
      id: '6',
      text: 'Other *Title*',
      author: { username: 'carol', name: 'Carol' },
      article: { title: 'Other *Title*', previewText: 'Preview text' },
    };
    const markdown = formatTweetsMarkdown([full, preview]);
    expect(markdown).toContain('My Title\n\n## Section\n\n- item');
    expect(markdown).toContain('**Article: Other \\*Title\\***\n\nPreview text');
    expect(markdown).toContain('\n\n---\n\n### Carol (@carol)');
  });

  // F2: articles as mapTweetResult builds them from X payloads; no body or preview may be dropped.
  describe('articles mapped from X payloads', () => {
    const articleTweet = (id: string, article: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      mapTweetResult(
        {
          rest_id: id,
          legacy: { full_text: 'https://t.co/link' },
          core: { user_results: { result: { legacy: { screen_name: 'alice', name: 'Alice' } } } },
          article: { article_results: { result: article } },
          ...extra,
        } as GraphqlTweetResult,
        { quoteDepth: 1 },
      );
    const block = (key: string, type: string, text: string) => ({
      key,
      type,
      text,
      entityRanges: [],
      inlineStyleRanges: [],
    });
    const richArticle = {
      title: 'Title',
      preview_text: 'Teaser',
      content_state: {
        blocks: [block('1', 'header-one', 'Title'), block('2', 'unstyled', 'Important complete article body')],
        entityMap: [],
      },
    };

    it('renders the full body of an article whose content starts with a # Title heading', () => {
      const tweet = articleTweet('1', richArticle);
      expect(tweet).toBeDefined();
      const markdown = formatTweetsMarkdown([tweet as TweetData]);
      expect(markdown).toContain('# Title\n\nImportant complete article body');
      expect(markdown).not.toContain('Teaser');
    });

    it('renders the preview of an article that has only a title and a preview', () => {
      const tweet = articleTweet('2', { title: 'Title', preview_text: 'Important article preview' });
      const markdown = formatTweetsMarkdown([tweet as TweetData], { obsidian: true });
      expect(markdown).toContain('**Article: Title**\n\nImportant article preview');
    });

    // Same as F2 for the default text output.
    it('prints the full body of a # Title article and the preview of a title-only article in text mode', () => {
      const ctx = createCliContext(['--plain'], {}, false);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      ctx.printTweets([
        articleTweet('1', richArticle) as TweetData,
        articleTweet('2', { title: 'Title', preview_text: 'Important article preview' }) as TweetData,
      ]);
      const printed = log.mock.calls.flat().join('\n');
      log.mockRestore();
      expect(printed).toContain('Article: # Title\n\nImportant complete article body');
      expect(printed).toContain('Article: Title\n   Important article preview');
    });

    it('renders the full body of a quoted article', () => {
      const quoted = {
        rest_id: '3',
        legacy: { full_text: 'https://t.co/q' },
        core: { user_results: { result: { legacy: { screen_name: 'bob', name: 'Bob' } } } },
        article: { article_results: { result: richArticle } },
      };
      const tweet = mapTweetResult(
        {
          rest_id: '4',
          legacy: { full_text: 'look at this' },
          core: { user_results: { result: { legacy: { screen_name: 'alice', name: 'Alice' } } } },
          quoted_status_result: { result: quoted },
        } as GraphqlTweetResult,
        { quoteDepth: 1 },
      );
      expect(formatTweetsMarkdown([tweet as TweetData])).toContain('> # Title\n>\n> Important complete article body');
    });
  });

  // F2: getTweet fetches a title-only article's body from UserArticlesTweets; when that body comes without the title,
  // every output format shows it in full, not the shorter preview.
  describe('article body fetched by the getTweet fallback without a title', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const fetchArticleTweet = async (): Promise<TweetData> => {
      vi.stubGlobal('fetch', async (input: string | URL) => {
        const url = String(input);
        const data = url.includes('UserArticlesTweets')
          ? {
              user: {
                result: {
                  timeline: {
                    timeline: {
                      instructions: [
                        {
                          entries: [
                            {
                              content: {
                                itemContent: {
                                  tweet_results: {
                                    result: {
                                      rest_id: '1',
                                      article: { article_results: { result: { plain_text: 'Full fetched body' } } },
                                    },
                                  },
                                },
                              },
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
              },
            }
          : {
              tweetResult: {
                result: {
                  rest_id: '1',
                  legacy: { full_text: 'https://t.co/link' },
                  core: {
                    user_results: { result: { rest_id: '42', legacy: { screen_name: 'alice', name: 'Alice' } } },
                  },
                  article: { article_results: { result: { title: 'Title', preview_text: 'Short preview' } } },
                },
              },
            };
        return new Response(JSON.stringify({ data }), { status: 200 });
      });
      const result = await new TwitterClient({ cookies: validCookies }).getTweet('1');
      if (!result.success || !result.tweet) {
        throw new Error(`getTweet failed: ${result.success ? 'no tweet' : result.error}`);
      }
      return result.tweet;
    };

    it('renders the fetched body in Markdown and Obsidian output', async () => {
      const tweet = await fetchArticleTweet();
      for (const markdown of [formatTweetsMarkdown([tweet]), formatTweetsMarkdown([tweet], { obsidian: true })]) {
        expect(markdown).toContain('**Article: Title**\n\nFull fetched body');
        expect(markdown).not.toContain('Short preview');
      }
    });

    it('prints the fetched body in text mode', async () => {
      const tweet = await fetchArticleTweet();
      const ctx = createCliContext(['--plain'], {}, false);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      ctx.printTweets([tweet]);
      const printed = log.mock.calls.flat().join('\n');
      log.mockRestore();
      expect(printed).toContain('Article: Title\n   Full fetched body');
      expect(printed).not.toContain('Short preview');
    });

    it('renders the fetched body of a quoted article', async () => {
      const quoted = await fetchArticleTweet();
      const tweet: TweetData = {
        id: '2',
        text: 'look at this',
        author: { username: 'bob', name: 'Bob' },
        quotedTweet: quoted,
      };
      const markdown = formatTweetsMarkdown([tweet]);
      expect(markdown).toContain('> **Article: Title**\n>\n> Full fetched body');
      expect(markdown).not.toContain('Short preview');
    });
  });

  // F3: post text written by others stays literal text; it cannot embed vault notes, load images, link or inject HTML.
  it('escapes Obsidian embeds, wikilinks, Markdown links and images, HTML and code spans in post text', () => {
    const post: TweetData = {
      id: '7',
      text: 'see ![[Secret note]] and [[Other]]\n![pixel](https://track.example/p.png) [site](https://evil.example)\n<img src=x onerror=alert(1)> <!-- hidden --> <https://auto.example>\n`= this.file.name` and a\\[b] 1 < 2 & #tag *kept*',
      author: { username: 'mallory', name: 'Mallory' },
    };
    expect(formatTweetsMarkdown([post])).toBe(
      [
        '### Mallory (@mallory)',
        '',
        'see !\\[\\[Secret note\\]\\] and \\[\\[Other\\]\\]',
        '!\\[pixel\\](https://track.example/p.png) \\[site\\](https://evil.example)',
        '\\<img src=x onerror=alert(1)> \\<!-- hidden --> \\<https://auto.example>',
        '\\`= this.file.name\\` and a\\\\\\[b\\] 1 < 2 & #tag *kept*',
        '',
        '- Link: <https://x.com/mallory/status/7>',
      ].join('\n'),
    );
  });

  // F3: the same holds for quoted posts and article previews, while bird's own markup and article bodies stay Markdown.
  it('escapes quoted post text and article previews but keeps article bodies and generated links', () => {
    const post: TweetData = {
      id: '8',
      text: 'My Title\n\n## Section\n\n[Link: https://a.example] ![[kept body]]',
      author: { username: 'carol', name: 'Carol' },
      article: { title: 'My Title' },
      media: [{ type: 'photo', url: 'https://img/test.jpg' }],
      quotedTweet: {
        id: '9',
        text: 'quoted ![[note]]',
        author: { username: 'dave', name: 'Dave' },
        article: { title: 'Other', previewText: 'preview [x](https://p.example)' },
      },
    };
    const markdown = formatTweetsMarkdown([post]);
    expect(markdown).toContain('My Title\n\n## Section\n\n[Link: https://a.example] ![[kept body]]');
    expect(markdown).toContain('![photo](https://img/test.jpg)');
    expect(markdown).toContain('> quoted !\\[\\[note\\]\\]');
    const preview = formatTweetsMarkdown([{ ...post.quotedTweet, text: 'Other' } as TweetData]);
    expect(preview).toContain('**Article: Other**\n\npreview \\[x\\](https://p.example)');
  });

  // F3: terminal control characters (ESC, CSI, carriage return, C1) never reach the Markdown or Obsidian output.
  it('removes terminal control characters from post text, article bodies and names', () => {
    const post: TweetData = {
      id: '10',
      text: 'Title\n\nbody \u001b[31mred\u001b]8;;https://e.example\u0007x\r\u009b2J end\ttab',
      author: { username: 'eve', name: 'Eve\u001b[2J' },
      article: { title: 'Title' },
      quotedTweet: { id: '11', text: 'q\u001b[1mbold', author: { username: 'bob', name: 'Bob' } },
    };
    for (const markdown of [formatTweetsMarkdown([post]), formatTweetsMarkdown([post], { obsidian: true })]) {
      expect(controlCodePoints(markdown)).toEqual([]);
      expect(markdown).toContain('body [31mred]8;;https://e.examplex2J end\ttab');
      expect(markdown).toContain('> q\\[1mbold');
      expect(markdown).toContain('### Eve\\[2J (@eve)');
    }
  });

  // Review round 2 F3: control characters are removed from each field before it is escaped, so a character between
  // < and a tag name cannot hide the tag from the escaper and then vanish, leaving active HTML.
  it('does not turn a control character inside a tag into active HTML', () => {
    const post: TweetData = {
      id: '1',
      text: '<\rmark>note<\r/mark> <\u001bimg src=x onerror=alert(1)>',
      author: { username: 'a', name: 'A' },
      quotedTweet: { id: '2', text: '<\u009bb>bold', author: { username: 'b', name: 'B' } },
    };
    const markdown = formatTweetsMarkdown([post]);
    expect(markdown).toContain('\n\n\\<mark>note\\</mark> \\<img src=x onerror=alert(1)>\n\n');
    expect(markdown).toContain('> \\<b>bold');
    expect(markdown).not.toMatch(UNESCAPED_TAG_REGEX);
    const obsidian = formatTweetsMarkdown([post], { obsidian: true });
    expect(obsidian).toContain('\\<mark>note\\</mark>');
    expect(controlCodePoints(obsidian)).toEqual([]);
  });

  // Review round 2 F3: a line of another person's text cannot open a block that takes over bird's lines after it
  // (code fence, setext heading or thematic break, YAML marker, heading, blockquote, Obsidian comment or math block),
  // while list markers and #tags stay readable.
  it('keeps line-start block markers in post text from opening blocks around the generated output', () => {
    const text = [
      '~~~',
      '---',
      '===',
      '# Heading',
      '###### six',
      '#tag stays',
      '> quote',
      '   - - -',
      '***',
      '- list item stays',
      '1. numbered stays',
      '$$ x',
      '100%% sure',
    ].join('\n');
    const expected = [
      '\\~~~',
      '\\---',
      '\\===',
      '\\# Heading',
      '\\###### six',
      '#tag stays',
      '\\> quote',
      '   \\- - -',
      '\\***',
      '- list item stays',
      '1. numbered stays',
      '\\$\\$ x',
      '100\\%\\% sure',
    ].join('\n');
    const post: TweetData = { id: '3', text, author: { username: 'm', name: 'M' } };
    expect(formatTweetsMarkdown([post])).toBe(`### M (@m)\n\n${expected}\n\n- Link: <https://x.com/m/status/3>`);
    const quoting: TweetData = { id: '4', text: 'see', author: { username: 'n', name: 'N' }, quotedTweet: post };
    expect(formatTweetsMarkdown([quoting])).toContain(
      expected
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n'),
    );
  });

  // Review round 2 F3: a name or article title is one line; a line break in it cannot end bird's heading and start
  // a block of its own.
  it('keeps names and article titles on their heading line', () => {
    const post: TweetData = {
      id: '5',
      text: 'body',
      author: { username: 'eve', name: 'Eve\n---\n# x' },
      article: { title: 'T\n~~~', previewText: 'p' },
    };
    const markdown = formatTweetsMarkdown([post]);
    expect(markdown.startsWith('### Eve --- \\# x (@eve)\n\n**Article: T \\~\\~\\~**\n\nbody')).toBe(true);
  });

  // F15: a count X did not send is unknown; Markdown shows only the counts that are present, never an invented 0.
  it.each([
    [{ likeCount: 1 }, '- Likes: 1'],
    [{ retweetCount: 0, replyCount: 4 }, '- Retweets: 0 · Replies: 4'],
    [{ likeCount: 2, retweetCount: 3, replyCount: 0 }, '- Likes: 2 · Retweets: 3 · Replies: 0'],
  ])('shows only the engagement counts that are present (%o)', (counts, line) => {
    const markdown = formatTweetsMarkdown([{ id: '12', text: 'x', author: { username: 'a', name: 'A' }, ...counts }]);
    expect(markdown.split('\n')).toContain(line);
    expect(markdown.match(STATS_LINE_REGEX)).toHaveLength(1);
  });

  it('shows no stats line when no count is present', () => {
    const markdown = formatTweetsMarkdown([{ id: '13', text: 'x', author: { username: 'a', name: 'A' } }]);
    expect(markdown).not.toMatch(ANY_STAT_REGEX);
  });

  // Requirement: Markdown never contains ANSI or OSC escapes, even when the context runs on a color TTY.
  it('printTweets in markdown format prints no escape sequences', () => {
    const ctx = createCliContext([], {}, true);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    ctx.printTweets([tweet], { format: 'markdown' });
    const printed = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(printed).toBe(formatTweetsMarkdown([tweet]));
    expect(printed).not.toContain('\u001b');
  });

  // Requirement: Obsidian mode adds YAML frontmatter with id, url, author, handle, created date, type and tags.
  it('adds YAML frontmatter for a single post in obsidian format', () => {
    const output = formatTweetsMarkdown([tweet], { obsidian: true });
    expect(output).toBe(
      [
        '---',
        'type: "x-post"',
        'id: "1"',
        'url: "https://x.com/alice/status/1"',
        'author: "Alice"',
        'handle: "alice"',
        'created: "2018-10-10T20:19:24.000Z"',
        'likes: 3',
        'retweets: 1',
        'replies: 0',
        'tags:',
        '  - "x"',
        '---',
        '',
        formatTweetsMarkdown([tweet]),
      ].join('\n'),
    );
  });

  // Requirement: a multi-post note lists every post id and author handle once.
  it('summarizes several posts in the obsidian frontmatter', () => {
    const second: TweetData = { id: '3', text: 'reply', author: { username: 'alice', name: 'Alice' } };
    const third: TweetData = { id: '4', text: 'other', author: { username: 'dave', name: 'Dave' } };
    const output = formatTweetsMarkdown([tweet, second, third], { obsidian: true });
    expect(
      output.startsWith(
        [
          '---',
          'type: "x-posts"',
          'count: 3',
          'ids:',
          '  - "1"',
          '  - "3"',
          '  - "4"',
          'handles:',
          '  - "alice"',
          '  - "dave"',
          'tags:',
          '  - "x"',
          '---',
          '',
          '### Alice (@alice)',
        ].join('\n'),
      ),
    ).toBe(true);
  });

  // Requirement: YAML values with colons, quotes, newlines and # stay one safely quoted scalar.
  it('quotes and escapes risky author names in frontmatter', () => {
    const risky: TweetData = {
      id: '9',
      text: 'x',
      author: { username: 'eve', name: 'Eve: "the" #1\nnext \\ end' },
    };
    const output = formatTweetsMarkdown([risky], { obsidian: true });
    expect(output).toContain('\nauthor: "Eve: \\"the\\" #1\\nnext \\\\ end"\n');
  });

  // Requirement: YAML double-quoted scalars may not contain non-printable characters or raw line breaks.
  it.each([
    ['plain', 'hello', '"hello"'],
    ['C0 control and tab', 'a\u0001b\tc', '"a\\u0001b\\tc"'],
    ['DEL and C1 controls', 'a\u007fb\u0085c\u009fd', '"a\\u007fb\\u0085c\\u009fd"'],
    ['Unicode line separators', 'a\u2028b\u2029c', '"a\\u2028b\\u2029c"'],
    ['BOM and noncharacters', '\ufeffa\ufffe\uffff', '"\\ufeffa\\ufffe\\uffff"'],
    ['emoji stays literal', 'hi 🐦', '"hi 🐦"'],
  ])('yamlString escapes %s', (_label, input, expected) => {
    expect(yamlString(input)).toBe(expected);
    expect(JSON.parse(yamlString(input))).toBe(input);
  });

  // F11: YAML cannot hold an unpaired surrogate, not even as a \u escape (libyaml rejects "\ud800"), so it becomes
  // U+FFFD; a well-formed surrogate pair stays.
  it.each([
    ['lone high surrogate', 'a\ud800b', '"a\ufffdb"'],
    ['lone low surrogate at the end', 'a\udc00', '"a\ufffd"'],
    ['reversed pair', '\udc00\ud800', '"\ufffd\ufffd"'],
    ['high surrogate before a pair', '\ud800\ud83d\udc26', '"\ufffd🐦"'],
  ])('yamlString replaces an unpaired surrogate with U+FFFD (%s)', (_label, input, expected) => {
    expect(yamlString(input)).toBe(expected);
  });
});

describe('resolveTweetOutputFormat', () => {
  // Requirement: one output format per run; json-full counts as JSON.
  it('maps flags to a format', () => {
    expect(resolveTweetOutputFormat({})).toBe('text');
    expect(resolveTweetOutputFormat({ json: true })).toBe('json');
    expect(resolveTweetOutputFormat({ jsonFull: true })).toBe('json');
    expect(resolveTweetOutputFormat({ markdown: true })).toBe('markdown');
    expect(resolveTweetOutputFormat({ obsidian: true })).toBe('obsidian');
  });

  // Requirement: conflicting format flags are rejected with a clear error.
  it('rejects conflicting format flags', () => {
    expect(() => resolveTweetOutputFormat({ json: true, markdown: true })).toThrow(
      'Choose one output format: --json and --markdown cannot be combined.',
    );
    expect(() => resolveTweetOutputFormat({ markdown: true, obsidian: true })).toThrow(
      'Choose one output format: --markdown and --obsidian cannot be combined.',
    );
  });
});
