import type { TweetData } from './twitter-client-types.js';

export type OutputConfig = {
  plain: boolean;
  emoji: boolean;
  color: boolean;
  hyperlinks: boolean;
};

export type StatusKind = 'ok' | 'warn' | 'err' | 'info' | 'hint';
export type LabelKind = 'url' | 'date' | 'source' | 'engine' | 'credentials' | 'user' | 'userId' | 'email';

const STATUS: Record<StatusKind, { emoji: string; text: string; plain: string }> = {
  ok: { emoji: '✅', text: 'OK:', plain: '[ok]' },
  warn: { emoji: '⚠️', text: 'Warning:', plain: '[warn]' },
  err: { emoji: '❌', text: 'Error:', plain: '[err]' },
  info: { emoji: 'ℹ️', text: 'Info:', plain: '[info]' },
  hint: { emoji: 'ℹ️', text: 'Hint:', plain: '[hint]' },
};

const LABELS: Record<LabelKind, { emoji: string; text: string; plain: string }> = {
  url: { emoji: '🔗', text: 'URL:', plain: 'url:' },
  date: { emoji: '📅', text: 'Date:', plain: 'date:' },
  source: { emoji: '📍', text: 'Source:', plain: 'source:' },
  engine: { emoji: '⚙️', text: 'Engine:', plain: 'engine:' },
  credentials: { emoji: '🔑', text: 'Credentials:', plain: 'credentials:' },
  user: { emoji: '🙋', text: 'User:', plain: 'user:' },
  userId: { emoji: '🪪', text: 'User ID:', plain: 'user_id:' },
  email: { emoji: '📧', text: 'Email:', plain: 'email:' },
};

export function resolveOutputConfigFromArgv(argv: string[], env: NodeJS.ProcessEnv, isTty: boolean): OutputConfig {
  const hasNoColorEnv = Object.hasOwn(env, 'NO_COLOR') || env.TERM === 'dumb';
  const defaultColor = isTty && !hasNoColorEnv;

  const plain = argv.includes('--plain');
  const emoji = !plain && !argv.includes('--no-emoji');
  const color = !plain && !argv.includes('--no-color') && defaultColor;
  const hyperlinks = !plain && isTty;

  return { plain, emoji, color, hyperlinks };
}

export function resolveOutputConfigFromCommander(
  opts: { plain?: boolean; emoji?: boolean; color?: boolean },
  env: NodeJS.ProcessEnv,
  isTty: boolean,
): OutputConfig {
  const hasNoColorEnv = Object.hasOwn(env, 'NO_COLOR') || env.TERM === 'dumb';
  const defaultColor = isTty && !hasNoColorEnv;

  const plain = Boolean(opts.plain);
  const emoji = !plain && (opts.emoji ?? true);
  const color = !plain && (opts.color ?? true) && defaultColor;
  const hyperlinks = !plain && isTty;

  return { plain, emoji, color, hyperlinks };
}

export function statusPrefix(kind: StatusKind, cfg: OutputConfig): string {
  if (cfg.plain) {
    return `${STATUS[kind].plain} `;
  }
  if (cfg.emoji) {
    return `${STATUS[kind].emoji} `;
  }
  return `${STATUS[kind].text} `;
}

export function labelPrefix(kind: LabelKind, cfg: OutputConfig): string {
  if (cfg.plain) {
    return `${LABELS[kind].plain} `;
  }
  if (cfg.emoji) {
    return `${LABELS[kind].emoji} `;
  }
  return `${LABELS[kind].text} `;
}

/**
 * The counts line of `read`. Likes, retweets and replies show 0 when unknown (as before); quotes and views are shown
 * only when the backend sent them, since X has no view count for older posts.
 */
export function formatStatsLine(
  stats: {
    likeCount?: number | null;
    retweetCount?: number | null;
    replyCount?: number | null;
    quoteCount?: number | null;
    viewCount?: number | null;
  },
  cfg: OutputConfig,
): string {
  const style = cfg.plain ? 'plain' : cfg.emoji ? 'emoji' : 'text';
  const labels = {
    plain: { likes: 'likes:', retweets: 'retweets:', replies: 'replies:', quotes: 'quotes:', views: 'views:' },
    text: { likes: 'Likes', retweets: 'Retweets', replies: 'Replies', quotes: 'Quotes', views: 'Views' },
    emoji: { likes: '❤️', retweets: '🔁', replies: '💬', quotes: '💭', views: '📊' },
  }[style];
  const parts = [
    `${labels.likes} ${stats.likeCount ?? 0}`,
    `${labels.retweets} ${stats.retweetCount ?? 0}`,
    `${labels.replies} ${stats.replyCount ?? 0}`,
  ];
  if (typeof stats.quoteCount === 'number') {
    parts.push(`${labels.quotes} ${stats.quoteCount}`);
  }
  if (typeof stats.viewCount === 'number') {
    parts.push(`${labels.views} ${stats.viewCount}`);
  }
  return parts.join('  ');
}

function formatTweetUrl(tweetId: string): string {
  return `https://x.com/i/status/${tweetId}`;
}

/**
 * Wraps a URL in OSC 8 escape sequences to make it clickable in supported terminals.
 * Falls back to plain text when not in a TTY or when hyperlinks are disabled.
 */
export function hyperlink(url: string, text?: string, cfg?: OutputConfig): string {
  const displayText = text ?? url;
  // Only use hyperlinks when explicitly enabled (requires TTY and not plain mode)
  if (!cfg?.hyperlinks) {
    return displayText;
  }
  const safeUrl = url.replaceAll('\x1b', '').replaceAll('\x07', '');
  const safeText = displayText.replaceAll('\x1b', '').replaceAll('\x07', '');
  // OSC 8 hyperlink: \x1b]8;;URL\x07TEXT\x1b]8;;\x07
  return `\x1b]8;;${safeUrl}\x07${safeText}\x1b]8;;\x07`;
}

export function formatTweetUrlLine(tweetId: string, cfg: OutputConfig): string {
  const url = formatTweetUrl(tweetId);
  return `${labelPrefix('url', cfg)}${hyperlink(url, url, cfg)}`;
}

export type TweetOutputFormat = 'text' | 'json' | 'markdown' | 'obsidian';

/**
 * Maps the per-command format flags to one format. --json-full counts as --json.
 * Commander already rejects conflicting flags (see markdownOption/obsidianOption); this check
 * keeps the rule for callers that build the options themselves.
 */
export function resolveTweetOutputFormat(opts: {
  json?: boolean;
  jsonFull?: boolean;
  markdown?: boolean;
  obsidian?: boolean;
}): TweetOutputFormat {
  const chosen: Array<[flag: string, format: TweetOutputFormat]> = [];
  if (opts.json || opts.jsonFull) {
    chosen.push([opts.json ? '--json' : '--json-full', 'json']);
  }
  if (opts.markdown) {
    chosen.push(['--markdown', 'markdown']);
  }
  if (opts.obsidian) {
    chosen.push(['--obsidian', 'obsidian']);
  }
  if (chosen.length > 1) {
    throw new Error(`Choose one output format: ${chosen[0][0]} and ${chosen[1][0]} cannot be combined.`);
  }
  return chosen[0]?.[1] ?? 'text';
}

// Characters a YAML double-quoted scalar must not hold literally (outside YAML's printable set),
// plus NEL, line/paragraph separators and BOM, which YAML 1.1 parsers treat as breaks or markers.
// JSON.stringify already escapes C0 controls, quotes and backslashes.
const YAML_UNSAFE_REGEX = /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g;
// A UTF-16 surrogate that is not part of a pair. YAML can neither hold it literally nor as a \u escape
// (libyaml rejects "\ud800" as an invalid Unicode escape), so it becomes U+FFFD.
const UNPAIRED_SURROGATE_REGEX = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Quotes a string as a YAML double-quoted scalar on one line. The result is also valid JSON.
 * Unpaired surrogates are replaced with U+FFFD, so a YAML parser reads back the input exactly when it is
 * well-formed Unicode, and the input with U+FFFD for each unpaired surrogate otherwise.
 */
export function yamlString(value: string): string {
  return JSON.stringify(value.replace(UNPAIRED_SURROGATE_REGEX, '\ufffd')).replace(
    YAML_UNSAFE_REGEX,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

const URL_NEEDS_BRACKETS_REGEX = /[\s()<>]/;
const MARKDOWN_INLINE_SPECIAL_REGEX = /[\\`*_[\]<>#|~]/g;

const LINE_BREAK_REGEX = /[ \t]*\n[ \t]*/g;

/** A one-line field (a name, an article title): a line break would let it end bird's heading and start a block. */
function escapeMarkdownInline(value: string): string {
  return escapeDelimiterPairs(
    value.replace(LINE_BREAK_REGEX, ' ').replace(MARKDOWN_INLINE_SPECIAL_REGEX, (char) => `\\${char}`),
  );
}

// Obsidian opens a comment with %% and a math block with $$; both can run over the following lines and blocks.
const OBSIDIAN_DELIMITER_PAIR_REGEX = /%%|\$\$/g;

function escapeDelimiterPairs(value: string): string {
  return value.replace(OBSIDIAN_DELIMITER_PAIR_REGEX, (pair) => `\\${pair[0]}\\${pair[1]}`);
}

// In post text: backslashes (so escapes cannot be undone), backticks (code spans, and Dataview inline queries in
// Obsidian), square brackets (Markdown links and images, reference definitions, footnotes, Obsidian wikilinks and
// ![[embeds]]) and a < that could open an HTML tag, comment or autolink. Other punctuation stays readable as is.
const POST_TEXT_SPECIAL_REGEX = /[\\`[\]]|<(?=[A-Za-z/!?])/g;
// Line starts that open a block which can take over the lines after it: an ATX heading (# to ###### and a space or
// the line end), a blockquote (>), a ~~~ code fence (a backtick fence is escaped above), and a line of only -, =, *
// or _ (and spaces), which is a thematic break or a setext heading underline, and as --- a YAML document marker.
// Up to three spaces may come first. Only the first marker character is escaped, which is enough to make the line a
// paragraph line. List markers and #tags stay as they are: they cannot reach past the post.
const BLOCK_START_REGEX = /^( {0,3})(#(?=#{0,5}(?:[ \t]|$))|>|~|([-=*_])(?=[ \t]*(?:\3[ \t]*)*$))/gm;

/**
 * Post text written by someone else, escaped so that Markdown and Obsidian show it as literal text and it cannot open
 * a block around the output bird writes after it. Expects text without control characters (see stripControlChars):
 * removing a character after escaping could join the parts of a tag again.
 */
function escapePostText(value: string): string {
  return escapeDelimiterPairs(
    value
      .replace(POST_TEXT_SPECIAL_REGEX, (char) => `\\${char}`)
      .replace(
        BLOCK_START_REGEX,
        (_match, indent: string, marker: string) => `${indent}\\${marker[0]}${marker.slice(1)}`,
      ),
  );
}

/**
 * C0 and C1 control characters except tab and line feed: ESC and CSI start terminal escape sequences, and a
 * carriage return can overwrite a line on a terminal.
 */
function isTerminalControlChar(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code < 0x20 && char !== '\t' && char !== '\n') || (code >= 0x7f && code <= 0x9f);
}

export function stripControlChars(value: string): string {
  return Array.from(value)
    .filter((char) => !isTerminalControlChar(char))
    .join('');
}

/** A copy of a post whose text fields (written by other people) hold no terminal control characters. */
export function sanitizeTweetForTerminal<TRaw>(tweet: TweetData<TRaw>): TweetData<TRaw> {
  return {
    ...tweet,
    id: stripControlChars(tweet.id),
    createdAt: tweet.createdAt === undefined ? undefined : stripControlChars(tweet.createdAt),
    text: stripControlChars(tweet.text),
    author: { username: stripControlChars(tweet.author.username), name: stripControlChars(tweet.author.name) },
    article: tweet.article
      ? {
          ...tweet.article,
          title: stripControlChars(tweet.article.title),
          previewText:
            tweet.article.previewText === undefined ? undefined : stripControlChars(tweet.article.previewText),
        }
      : undefined,
    media: tweet.media?.map((m) => ({
      ...m,
      url: stripControlChars(m.url),
      videoUrl: m.videoUrl === undefined ? undefined : stripControlChars(m.videoUrl),
    })),
    quotedTweet: tweet.quotedTweet ? sanitizeTweetForTerminal(tweet.quotedTweet) : undefined,
  };
}

function markdownUrl(url: string): string {
  return URL_NEEDS_BRACKETS_REGEX.test(url) ? `<${url.replaceAll('<', '%3C').replaceAll('>', '%3E')}>` : url;
}

function tweetPermalink(tweet: TweetData<unknown>): string {
  return `https://x.com/${tweet.author.username}/status/${tweet.id}`;
}

function isoDate(createdAt: string): string {
  const parsed = new Date(createdAt);
  return Number.isNaN(parsed.getTime()) ? createdAt : parsed.toISOString();
}

const LEADING_HEADING_MARKS_REGEX = /^#{1,6}[ \t]+/;

/**
 * What to show for an X Article. extractArticleText gives the article as Markdown that starts with the title, as plain
 * text or as a `# Title` heading, or only the title when X sent no body. A body is always shown whole (`body`).
 * Otherwise the title is shown with a summary: the text when it holds more than the title (such as a body fetched
 * without its title, or a post intro), else the preview. The text is never replaced by the preview.
 */
export function articleContent(
  text: string,
  article: NonNullable<TweetData['article']>,
): { body: string } | { title: string; summary?: string } {
  const title = article.title.trim();
  const trimmed = text.trim();
  const withoutHeadingMarks = trimmed.replace(LEADING_HEADING_MARKS_REGEX, '');
  const startsWithTitle = title.length > 0 && withoutHeadingMarks.startsWith(title);
  const titleOnly = withoutHeadingMarks === title;
  if (startsWithTitle && !titleOnly) {
    return { body: text };
  }
  const summary = trimmed && !titleOnly ? text : article.previewText;
  return { title: article.title, summary };
}

function articleBlocks(text: string, article: NonNullable<TweetData['article']>): string[] {
  const content = articleContent(text, article);
  if ('body' in content) {
    return [content.body];
  }
  const blocks = [`**Article: ${escapeMarkdownInline(content.title)}**`];
  if (content.summary) {
    // A preview or a post intro: plain text, unlike an article body.
    blocks.push(escapePostText(content.summary));
  }
  return blocks;
}

function renderTweetMarkdown(tweet: TweetData<unknown>, heading: string): string {
  const blocks: string[] = [heading];

  if (tweet.article) {
    blocks.push(...articleBlocks(tweet.text, tweet.article));
  } else if (tweet.text) {
    blocks.push(escapePostText(tweet.text));
  }

  if (tweet.media && tweet.media.length > 0) {
    blocks.push(
      tweet.media
        .map((m) => {
          if (m.type === 'photo') {
            return `![photo](${markdownUrl(m.url)})`;
          }
          const label = m.type === 'video' ? 'video' : 'GIF';
          return `[${label}](${markdownUrl(m.videoUrl ?? m.url)})`;
        })
        .join('\n'),
    );
  }

  if (tweet.quotedTweet) {
    const quoted = tweet.quotedTweet;
    const quotedMarkdown = renderTweetMarkdown(
      quoted,
      `**Quoting ${escapeMarkdownInline(quoted.author.name)} (@${quoted.author.username})**`,
    );
    blocks.push(
      quotedMarkdown
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n'),
    );
  }

  const meta: string[] = [];
  if (tweet.createdAt) {
    meta.push(`- Date: ${isoDate(tweet.createdAt)}`);
  }
  // Only the counts X sent; a missing count is unknown, not zero.
  const counts: Array<[label: string, count: number | undefined]> = [
    ['Likes', tweet.likeCount],
    ['Retweets', tweet.retweetCount],
    ['Replies', tweet.replyCount],
    ['Quotes', tweet.quoteCount],
    ['Views', tweet.viewCount],
  ];
  const stats = counts.flatMap(([label, count]) =>
    typeof count === 'number' && Number.isFinite(count) ? [`${label}: ${count}`] : [],
  );
  if (stats.length > 0) {
    meta.push(`- ${stats.join(' · ')}`);
  }
  meta.push(`- Link: <${tweetPermalink(tweet)}>`);
  blocks.push(meta.join('\n'));

  return blocks.join('\n\n');
}

function yamlList(key: string, values: string[]): string[] {
  return [`${key}:`, ...values.map((value) => `  - ${yamlString(value)}`)];
}

function obsidianFrontmatter(tweets: TweetData<unknown>[]): string {
  const lines: string[] = [];
  const [first] = tweets;
  if (tweets.length === 1 && first) {
    lines.push(
      'type: "x-post"',
      `id: ${yamlString(first.id)}`,
      `url: ${yamlString(tweetPermalink(first))}`,
      `author: ${yamlString(first.author.name)}`,
      `handle: ${yamlString(first.author.username)}`,
    );
    if (first.createdAt) {
      lines.push(`created: ${yamlString(isoDate(first.createdAt))}`);
    }
    for (const [key, value] of [
      ['likes', first.likeCount],
      ['retweets', first.retweetCount],
      ['replies', first.replyCount],
      ['quotes', first.quoteCount],
      ['views', first.viewCount],
    ] as const) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        lines.push(`${key}: ${value}`);
      }
    }
  } else {
    lines.push(
      'type: "x-posts"',
      `count: ${tweets.length}`,
      ...yamlList(
        'ids',
        tweets.map((tweet) => tweet.id),
      ),
      ...yamlList('handles', [...new Set(tweets.map((tweet) => tweet.author.username))]),
    );
  }
  lines.push(...yamlList('tags', ['x']));
  return ['---', ...lines, '---'].join('\n');
}

/**
 * Renders posts as Markdown: a heading with author and handle, the text, media links, the quoted post as a
 * blockquote, then date, the stats X sent and link. Post text is escaped so that it stays literal text and opens no
 * block around bird's own lines; article bodies are already Markdown and are kept. Control characters such as ESC are
 * removed from every field before it is escaped. With obsidian, the document starts with YAML frontmatter.
 */
export function formatTweetsMarkdown(tweets: TweetData<unknown>[], options: { obsidian?: boolean } = {}): string {
  const clean = tweets.map(sanitizeTweetForTerminal);
  const body = clean
    .map((tweet) =>
      renderTweetMarkdown(tweet, `### ${escapeMarkdownInline(tweet.author.name)} (@${tweet.author.username})`),
    )
    .join('\n\n---\n\n');
  // yamlString escapes control characters itself, so the frontmatter keeps the fields as X sent them.
  return options.obsidian ? `${obsidianFrontmatter(tweets)}\n\n${body}` : body;
}
