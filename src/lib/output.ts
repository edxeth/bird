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

export function formatStatsLine(
  stats: { likeCount?: number | null; retweetCount?: number | null; replyCount?: number | null },
  cfg: OutputConfig,
): string {
  const likeCount = stats.likeCount ?? 0;
  const retweetCount = stats.retweetCount ?? 0;
  const replyCount = stats.replyCount ?? 0;

  if (cfg.plain) {
    return `likes: ${likeCount}  retweets: ${retweetCount}  replies: ${replyCount}`;
  }
  if (!cfg.emoji) {
    return `Likes ${likeCount}  Retweets ${retweetCount}  Replies ${replyCount}`;
  }
  return `❤️ ${likeCount}  🔁 ${retweetCount}  💬 ${replyCount}`;
}

export function formatTweetUrl(tweetId: string): string {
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
// JSON.stringify already escapes C0 controls, quotes, backslashes and lone surrogates.
const YAML_UNSAFE_REGEX = /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g;

/** Quotes a string as a YAML double-quoted scalar on one line. The result is also valid JSON. */
export function yamlString(value: string): string {
  return JSON.stringify(value).replace(
    YAML_UNSAFE_REGEX,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

const URL_NEEDS_BRACKETS_REGEX = /[\s()<>]/;
const MARKDOWN_INLINE_SPECIAL_REGEX = /[\\`*_[\]<>#|~]/g;

function escapeMarkdownInline(value: string): string {
  return value.replace(MARKDOWN_INLINE_SPECIAL_REGEX, (char) => `\\${char}`);
}

function markdownUrl(url: string): string {
  return URL_NEEDS_BRACKETS_REGEX.test(url) ? `<${url.replaceAll('<', '%3C').replaceAll('>', '%3E')}>` : url;
}

function tweetPermalink(tweet: TweetData): string {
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
    blocks.push(content.summary);
  }
  return blocks;
}

function renderTweetMarkdown(tweet: TweetData, heading: string): string {
  const blocks: string[] = [heading];

  if (tweet.article) {
    blocks.push(...articleBlocks(tweet.text, tweet.article));
  } else if (tweet.text) {
    blocks.push(tweet.text);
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
  if (tweet.likeCount !== undefined || tweet.retweetCount !== undefined || tweet.replyCount !== undefined) {
    meta.push(
      `- Likes: ${tweet.likeCount ?? 0} · Retweets: ${tweet.retweetCount ?? 0} · Replies: ${tweet.replyCount ?? 0}`,
    );
  }
  meta.push(`- Link: <${tweetPermalink(tweet)}>`);
  blocks.push(meta.join('\n'));

  return blocks.join('\n\n');
}

function yamlList(key: string, values: string[]): string[] {
  return [`${key}:`, ...values.map((value) => `  - ${yamlString(value)}`)];
}

function obsidianFrontmatter(tweets: TweetData[]): string {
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
 * Renders posts as Markdown: a heading with author and handle, the text (article bodies are
 * already Markdown), media links, the quoted post as a blockquote, then date, stats and link.
 * With obsidian, the document starts with YAML frontmatter.
 */
export function formatTweetsMarkdown(tweets: TweetData[], options: { obsidian?: boolean } = {}): string {
  const body = tweets
    .map((tweet) =>
      renderTweetMarkdown(tweet, `### ${escapeMarkdownInline(tweet.author.name)} (@${tweet.author.username})`),
    )
    .join('\n\n---\n\n');
  if (!options.obsidian) {
    return body;
  }
  return `${obsidianFrontmatter(tweets)}\n\n${body}`;
}
