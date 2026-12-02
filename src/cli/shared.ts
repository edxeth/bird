import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Command, Option } from 'commander';
import JSON5 from 'json5';
import kleur from 'kleur';
import { type CookieSource, resolveCredentials } from '../lib/cookies.js';
import { resolveTweetId } from '../lib/extract-tweet-id.js';
import {
  articleContent,
  formatTweetsMarkdown,
  hyperlink,
  labelPrefix,
  type OutputConfig,
  resolveOutputConfigFromArgv,
  resolveOutputConfigFromCommander,
  sanitizeTweetForTerminal,
  statusPrefix,
  type TweetOutputFormat,
} from '../lib/output.js';
import type { TweetData } from '../lib/twitter-client.js';

export type BirdConfig = {
  chromeProfile?: string;
  chromeProfileDir?: string;
  firefoxProfile?: string;
  cookieSource?: CookieSource | CookieSource[];
  cookieTimeoutMs?: number;
  timeoutMs?: number;
  quoteDepth?: number;
  /** Read backend: auto, cookies or fxtwitter (checked when a command runs; --backend overrides it). */
  backend?: string;
};

export type MediaSpec = { path: string; alt?: string; mime: string; buffer: Buffer };

export type CliContext = {
  isTty: boolean;
  getOutput: () => OutputConfig;
  colors: {
    banner: (t: string) => string;
    subtitle: (t: string) => string;
    section: (t: string) => string;
    bullet: (t: string) => string;
    command: (t: string) => string;
    option: (t: string) => string;
    argument: (t: string) => string;
    description: (t: string) => string;
    muted: (t: string) => string;
    accent: (t: string) => string;
  };
  p: (kind: Parameters<typeof statusPrefix>[0]) => string;
  l: (kind: Parameters<typeof labelPrefix>[0]) => string;
  config: BirdConfig;
  applyOutputFromCommand: (command: Command) => void;
  resolveTimeoutFromOptions: (options: { timeout?: string | number }) => number | undefined;
  resolveQuoteDepthFromOptions: (options: { quoteDepth?: string | number }) => number | undefined;
  resolveCredentialsFromOptions: (opts: CredentialsOptions) => ReturnType<typeof resolveCredentials>;
  loadMedia: (opts: { media: string[]; alts: string[] }) => MediaSpec[];
  printTweets: (
    tweets: TweetData<unknown>[],
    opts?: { format?: TweetOutputFormat; emptyMessage?: string; showSeparator?: boolean },
  ) => void;
  printTweetsResult: (
    result: {
      tweets?: TweetData<unknown>[];
      nextCursor?: string;
      limitCutPage?: boolean;
    },
    opts: {
      format: TweetOutputFormat;
      usePagination: boolean;
      emptyMessage: string;
    } & Pick<ResumeHintOptions, 'startCursor' | 'cursorNote'>,
  ) => void;
  /** Tweet ID from an ID, a post URL or a t.co link (followed over the network); rejects with a message naming the link. */
  resolveTweetId: (tweetIdOrUrl: string, options?: { timeoutMs?: number }) => Promise<string>;
};

export type ResumeHintOptions = {
  /** What the results are, e.g. "tweets" or "users". */
  noun: string;
  /** stdout already carries nextCursor (JSON `{ …, nextCursor }`), so no plain cursor hint is needed. */
  stdoutHasCursor: boolean;
  /** The --cursor the run started from. */
  startCursor?: string;
  /** Text after the --cursor value, e.g. " with the same --since/--until". */
  cursorNote?: string;
};

/**
 * The stderr hint on how to read on after a run, or undefined when there is nothing more.
 * When -n cut a page, the cursor re-reads that page (it may repeat a few results); when that page was the first one
 * of the run, no cursor gets further and only a larger -n does.
 */
export function resumeHint(
  result: { nextCursor?: string; limitCutPage?: boolean },
  opts: ResumeHintOptions,
): string | undefined {
  const { nextCursor, limitCutPage } = result;
  const note = opts.cursorNote ?? '';
  if (limitCutPage && !nextCursor) {
    return `More ${opts.noun} available. Rerun with a larger -n to see them.`;
  }
  if (!nextCursor) {
    return undefined;
  }
  if (limitCutPage && nextCursor === opts.startCursor) {
    return `More ${opts.noun} available, but the page at --cursor "${nextCursor}" holds more than -n. Rerun it${note} with a larger -n.`;
  }
  if (opts.stdoutHasCursor) {
    return undefined;
  }
  const repeat = limitCutPage ? ' (it may repeat a few)' : '';
  return `More ${opts.noun} available. Use --cursor "${nextCursor}"${note} to continue${repeat}.`;
}

/** ctx.resolveTweetId for commands: prints the error (it names the input) and exits 1 on failure. */
export async function resolveTweetIdOrExit(
  ctx: Pick<CliContext, 'resolveTweetId' | 'p'>,
  tweetIdOrUrl: string,
  timeoutMs: number | undefined,
): Promise<string> {
  try {
    return await ctx.resolveTweetId(tweetIdOrUrl, { timeoutMs });
  } catch (error) {
    console.error(`${ctx.p('err')}${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

/** A titled block of a command's --help, printed after its options. */
export type HelpSection = { title: string; lines: string[] };

/**
 * The text a command adds after its options in --help: its sections, then its examples as [command, what it does].
 * Every example must work as written.
 */
export function commandHelpText(
  ctx: Pick<CliContext, 'colors'>,
  sections: HelpSection[],
  examples: Array<[command: string, what: string]>,
): string {
  const blocks = sections.map(
    (section) =>
      `${ctx.colors.section(section.title)}\n${section.lines.map((line) => ctx.colors.muted(`  ${line}`)).join('\n')}`,
  );
  if (examples.length > 0) {
    const lines = examples.map(([command, what]) => `  ${ctx.colors.command(command)}\n    ${ctx.colors.muted(what)}`);
    blocks.push(`${ctx.colors.section('Examples')}\n${lines.join('\n')}`);
  }
  return `\n${blocks.join('\n\n')}`;
}

const FORMAT_FLAGS = ['json', 'jsonFull', 'markdown', 'obsidian'];

/** --markdown for tweet-printing commands; commander rejects it next to --json, --json-full or --obsidian. */
export function markdownOption(): Option {
  return new Option('--markdown', 'Output as Markdown (no colors; for notes or AI tools)').conflicts(
    FORMAT_FLAGS.filter((flag) => flag !== 'markdown'),
  );
}

/** --obsidian for tweet-printing commands: Markdown with YAML frontmatter. */
export function obsidianOption(): Option {
  return new Option('--obsidian', 'Output as Markdown with YAML frontmatter for an Obsidian vault').conflicts(
    FORMAT_FLAGS.filter((flag) => flag !== 'obsidian'),
  );
}

const COOKIE_SOURCES: CookieSource[] = ['safari', 'chrome', 'firefox'];

function parseCookieSource(value: string): CookieSource {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'safari' || normalized === 'chrome' || normalized === 'firefox') {
    return normalized;
  }
  throw new Error(`Invalid --cookie-source "${value}". Allowed: safari, chrome, firefox.`);
}

export const collectCookieSource = (value: string, previous: CookieSource[] = []): CookieSource[] => {
  previous.push(parseCookieSource(value));
  return previous;
};

function resolveCookieSourceOrder(input: unknown): CookieSource[] | undefined {
  if (typeof input === 'string') {
    return [parseCookieSource(input)];
  }
  if (Array.isArray(input)) {
    const result: CookieSource[] = [];
    for (const entry of input) {
      if (typeof entry !== 'string') {
        continue;
      }
      result.push(parseCookieSource(entry));
    }
    return result.length > 0 ? result : undefined;
  }
  return undefined;
}

function resolveTimeoutMs(...values: Array<string | number | undefined | null>): number | undefined {
  for (const value of values) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

function resolveQuoteDepth(...values: Array<string | number | undefined | null>): number | undefined {
  for (const value of values) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return undefined;
}

function detectMime(path: string): string | null {
  const ext = path.toLowerCase();
  if (ext.endsWith('.jpg') || ext.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (ext.endsWith('.png')) {
    return 'image/png';
  }
  if (ext.endsWith('.webp')) {
    return 'image/webp';
  }
  if (ext.endsWith('.gif')) {
    return 'image/gif';
  }
  if (ext.endsWith('.mp4') || ext.endsWith('.m4v')) {
    return 'video/mp4';
  }
  if (ext.endsWith('.mov')) {
    return 'video/quicktime';
  }
  return null;
}

function readConfigFile(path: string, warn: (message: string) => void): Partial<BirdConfig> {
  if (!existsSync(path)) {
    return {};
  }
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = JSON5.parse(raw) as Partial<BirdConfig>;
    return parsed ?? {};
  } catch (error) {
    warn(`Failed to parse config at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }
}

function loadConfig(warn: (message: string) => void): BirdConfig {
  const globalPath = join(homedir(), '.config', 'bird', 'config.json5');
  const localPath = join(process.cwd(), '.birdrc.json5');

  return {
    ...readConfigFile(globalPath, warn),
    ...readConfigFile(localPath, warn),
  };
}

type CredentialsOptions = {
  authToken?: string;
  ct0?: string;
  chromeProfile?: string;
  chromeProfileDir?: string;
  firefoxProfile?: string;
  cookieSource?: CookieSource[];
  cookieTimeout?: string | number;
};

export function createCliContext(normalizedArgs: string[], env: NodeJS.ProcessEnv = process.env): CliContext {
  const isTty = process.stdout.isTTY;
  let output: OutputConfig = resolveOutputConfigFromArgv(normalizedArgs, env, isTty);
  kleur.enabled = output.color;

  const wrap =
    (styler: (text: string) => string): ((text: string) => string) =>
    (text: string): string =>
      isTty ? styler(text) : text;

  const colors = {
    banner: wrap((t) => kleur.bold().blue(t)),
    subtitle: wrap((t) => kleur.dim(t)),
    section: wrap((t) => kleur.bold().white(t)),
    bullet: wrap((t) => kleur.blue(t)),
    command: wrap((t) => kleur.bold().cyan(t)),
    option: wrap((t) => kleur.cyan(t)),
    argument: wrap((t) => kleur.magenta(t)),
    description: wrap((t) => kleur.white(t)),
    muted: wrap((t) => kleur.gray(t)),
    accent: wrap((t) => kleur.green(t)),
  };

  const p = (kind: Parameters<typeof statusPrefix>[0]): string => {
    const prefix = statusPrefix(kind, output);
    if (output.plain || !output.color) {
      return prefix;
    }
    if (kind === 'ok') {
      return kleur.green(prefix);
    }
    if (kind === 'warn') {
      return kleur.yellow(prefix);
    }
    if (kind === 'err') {
      return kleur.red(prefix);
    }
    if (kind === 'info') {
      return kleur.cyan(prefix);
    }
    return kleur.gray(prefix);
  };

  const l = (kind: Parameters<typeof labelPrefix>[0]): string => {
    const prefix = labelPrefix(kind, output);
    if (output.plain || !output.color) {
      return prefix;
    }
    if (kind === 'url') {
      return kleur.cyan(prefix);
    }
    if (kind === 'date') {
      return kleur.magenta(prefix);
    }
    if (kind === 'source') {
      return kleur.gray(prefix);
    }
    if (kind === 'engine') {
      return kleur.blue(prefix);
    }
    if (kind === 'credentials') {
      return kleur.yellow(prefix);
    }
    if (kind === 'user') {
      return kleur.cyan(prefix);
    }
    if (kind === 'userId') {
      return kleur.magenta(prefix);
    }
    if (kind === 'email') {
      return kleur.green(prefix);
    }
    return kleur.gray(prefix);
  };

  const config = loadConfig((message) => {
    console.error(colors.muted(`${p('warn')}${message}`));
  });

  function applyOutputFromCommand(command: Command): void {
    const opts = command.optsWithGlobals() as { plain?: boolean; emoji?: boolean; color?: boolean };
    output = resolveOutputConfigFromCommander(opts, env, isTty);
    kleur.enabled = output.color;
  }

  function resolveTimeoutFromOptions(options: { timeout?: string | number }): number | undefined {
    return resolveTimeoutMs(options.timeout, config.timeoutMs, env.BIRD_TIMEOUT_MS);
  }

  function resolveCookieTimeoutFromOptions(options: { cookieTimeout?: string | number }): number | undefined {
    return resolveTimeoutMs(options.cookieTimeout, config.cookieTimeoutMs, env.BIRD_COOKIE_TIMEOUT_MS);
  }

  function resolveQuoteDepthFromOptions(options: { quoteDepth?: string | number }): number | undefined {
    return resolveQuoteDepth(options.quoteDepth, config.quoteDepth, env.BIRD_QUOTE_DEPTH);
  }

  function resolveCredentialsFromOptions(opts: CredentialsOptions): ReturnType<typeof resolveCredentials> {
    const cookieSource = opts.cookieSource?.length
      ? opts.cookieSource
      : (resolveCookieSourceOrder(config.cookieSource) ?? COOKIE_SOURCES);
    const chromeProfile =
      opts.chromeProfileDir || opts.chromeProfile || config.chromeProfileDir || config.chromeProfile;
    return resolveCredentials({
      authToken: opts.authToken,
      ct0: opts.ct0,
      cookieSource,
      chromeProfile,
      firefoxProfile: opts.firefoxProfile || config.firefoxProfile,
      cookieTimeoutMs: resolveCookieTimeoutFromOptions(opts),
    });
  }

  function loadMedia(opts: { media: string[]; alts: string[] }): MediaSpec[] {
    if (opts.media.length === 0) {
      return [];
    }
    const specs: MediaSpec[] = [];
    for (const [index, path] of opts.media.entries()) {
      const mime = detectMime(path);
      if (!mime) {
        throw new Error(`Unsupported media type for ${path}. Supported: jpg, jpeg, png, webp, gif, mp4, mov`);
      }
      const buffer = readFileSync(path);
      specs.push({ path, mime, buffer, alt: opts.alts[index] });
    }

    const videoCount = specs.filter((m) => m.mime.startsWith('video/')).length;
    if (videoCount > 1) {
      throw new Error('Only one video can be attached');
    }
    if (videoCount === 1 && specs.length > 1) {
      throw new Error('Video cannot be combined with other media');
    }
    if (specs.length > 4) {
      throw new Error('Maximum 4 media attachments');
    }
    return specs;
  }

  function printTweets(
    tweets: TweetData<unknown>[],
    opts: { format?: TweetOutputFormat; emptyMessage?: string; showSeparator?: boolean } = {},
  ) {
    if (opts.format === 'json') {
      console.log(JSON.stringify(tweets, null, 2));
      return;
    }
    if (opts.format === 'markdown' || opts.format === 'obsidian') {
      if (tweets.length === 0) {
        // Keep stdout a clean (empty) document; the notice goes to stderr.
        console.error(opts.emptyMessage ?? 'No tweets found.');
        return;
      }
      console.log(formatTweetsMarkdown(tweets, { obsidian: opts.format === 'obsidian' }));
      return;
    }
    if (tweets.length === 0) {
      console.log(opts.emptyMessage ?? 'No tweets found.');
      return;
    }
    const useEmoji = output.emoji && !output.plain;
    const articleLabel = useEmoji ? '📰' : 'Article:';
    const mediaLabel = (type: 'photo' | 'video' | 'animated_gif'): string => {
      if (useEmoji) {
        return type === 'video' ? '🎬' : type === 'animated_gif' ? '🔄' : '🖼️';
      }
      return type === 'video' ? 'VIDEO:' : type === 'animated_gif' ? 'GIF:' : 'PHOTO:';
    };
    const quotePrefix = useEmoji ? { top: '┌─', mid: '│ ', bot: '└─' } : { top: '> ', mid: '> ', bot: '> ' };

    for (const tweet of tweets.map(sanitizeTweetForTerminal)) {
      console.log(`\n@${tweet.author.username} (${tweet.author.name}):`);

      // Display tweet text, with article indicator if present
      if (tweet.article) {
        const content = articleContent(tweet.text, tweet.article);
        if ('body' in content) {
          console.log(`${articleLabel} ${content.body}`);
        } else {
          console.log(`${articleLabel} ${content.title}`);
          if (content.summary) {
            console.log(`   ${content.summary}`);
          }
        }
      } else {
        console.log(tweet.text);
      }

      // Display media attachments
      if (tweet.media && tweet.media.length > 0) {
        for (const m of tweet.media) {
          console.log(`${mediaLabel(m.type)} ${m.url}`);
        }
      }

      // Display quoted tweet
      if (tweet.quotedTweet) {
        console.log(`${quotePrefix.top} QT @${tweet.quotedTweet.author.username}:`);
        const qtText = tweet.quotedTweet.article
          ? `${articleLabel} ${tweet.quotedTweet.article.title}`
          : tweet.quotedTweet.text;
        // Indent and truncate quoted tweet text
        const maxLen = 280;
        const truncated = qtText.length > maxLen ? `${qtText.slice(0, maxLen)}...` : qtText;
        for (const line of truncated.split('\n').slice(0, 4)) {
          console.log(`${quotePrefix.mid}${line}`);
        }
        // Display quoted tweet media
        if (tweet.quotedTweet.media && tweet.quotedTweet.media.length > 0) {
          for (const m of tweet.quotedTweet.media) {
            console.log(`${quotePrefix.mid}${mediaLabel(m.type)} ${m.url}`);
          }
        }
        console.log(
          `${quotePrefix.bot} https://x.com/${tweet.quotedTweet.author.username}/status/${tweet.quotedTweet.id}`,
        );
      }

      if (tweet.createdAt) {
        console.log(`${l('date')}${tweet.createdAt}`);
      }
      const tweetUrl = `https://x.com/${tweet.author.username}/status/${tweet.id}`;
      console.log(`${l('url')}${hyperlink(tweetUrl, tweetUrl, output)}`);
      if (opts.showSeparator ?? true) {
        console.log('─'.repeat(50));
      }
    }
  }

  function printTweetsResult(
    result: { tweets?: TweetData<unknown>[]; nextCursor?: string; limitCutPage?: boolean },
    opts: {
      format: TweetOutputFormat;
      usePagination: boolean;
      emptyMessage: string;
    } & Pick<ResumeHintOptions, 'startCursor' | 'cursorNote'>,
  ) {
    const tweets = result.tweets ?? [];
    const stdoutHasCursor = opts.format === 'json' && opts.usePagination;
    if (stdoutHasCursor) {
      console.log(JSON.stringify({ tweets, nextCursor: result.nextCursor ?? null }, null, 2));
    } else {
      printTweets(tweets, { format: opts.format, emptyMessage: opts.emptyMessage });
    }
    // Hints go to stderr, so stdout stays a clean document or JSON value.
    const hint = resumeHint(result, {
      noun: 'tweets',
      stdoutHasCursor,
      startCursor: opts.startCursor,
      cursorNote: opts.cursorNote,
    });
    if (hint) {
      console.error(`${p('info')}${hint}`);
    }
  }

  return {
    isTty,
    getOutput: () => output,
    colors,
    p,
    l,
    config,
    applyOutputFromCommand,
    resolveTimeoutFromOptions,
    resolveQuoteDepthFromOptions,
    resolveCredentialsFromOptions,
    loadMedia,
    printTweets,
    printTweetsResult,
    resolveTweetId: (tweetIdOrUrl, options) => resolveTweetId(tweetIdOrUrl, { timeoutMs: options?.timeoutMs }),
  };
}
