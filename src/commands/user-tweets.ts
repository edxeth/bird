import type { Command } from 'commander';
import { resolveReadBackendOrExit } from '../cli/backend.js';
import { parseCountFlag, parseNonNegativeIntFlag, parsePositiveIntFlag } from '../cli/pagination.js';
import { type CliContext, markdownOption, obsidianOption } from '../cli/shared.js';
import { normalizeHandle } from '../lib/normalize-handle.js';
import { resolveTweetOutputFormat, stripControlChars } from '../lib/output.js';
import type { SearchResult } from '../lib/twitter-client-types.js';
import { USER_TWEETS_MAX_PAGES, userTweetsDateRangeError } from '../lib/twitter-client-user-tweets.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** --until value (exclusive) that includes the oldest post's UTC day, or undefined when no date is known. */
function untilForOlderPosts(tweets: Array<{ createdAt?: string }>): string | undefined {
  const times = tweets.map((tweet) => (tweet.createdAt ? Date.parse(tweet.createdAt) : Number.NaN));
  const known = times.filter((time) => !Number.isNaN(time));
  if (known.length === 0) {
    return undefined;
  }
  return new Date(Math.min(...known) + DAY_MS).toISOString().slice(0, 10);
}

export function registerUserTweetsCommand(program: Command, ctx: CliContext): void {
  const formatExample = (cmd: string, desc: string): string =>
    `  ${ctx.colors.command(cmd)}\n    ${ctx.colors.muted(desc)}`;

  program
    .command('user-tweets')
    .description("Get tweets from a user's profile timeline (works without login)")
    .argument('<handle>', 'Username to fetch tweets from (e.g., @steipete or steipete)')
    .option('-n, --count <number>', 'Number of tweets to fetch', '20')
    .option('--max-pages <number>', `Stop after N pages (max: ${USER_TWEETS_MAX_PAGES})`)
    .option('--delay <ms>', 'Delay in ms between page fetches', '1000')
    .option('--cursor <string>', 'Resume pagination from a cursor')
    .option('--since <date>', 'Only posts on or after this UTC date, YYYY-MM-DD (uses X search)')
    .option('--until <date>', 'Only posts before this UTC date, YYYY-MM-DD, exclusive (uses X search)')
    .option('--json', 'Output as JSON')
    .option('--json-full', 'Output as JSON with full raw API response in _raw field')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText(
      'after',
      () =>
        `\n${ctx.colors.section('Command Examples')}\n${[
          formatExample('bird user-tweets @steipete', 'Get recent tweets from a user'),
          formatExample('bird user-tweets steipete -n 10', 'Get 10 tweets (@ is optional)'),
          formatExample('bird user-tweets @steipete -n 50', 'Fetch 50 tweets (paged)'),
          formatExample('bird user-tweets @steipete --max-pages 3 -n 200', 'Safety cap (max 3 pages)'),
          formatExample('bird user-tweets @steipete -n 2000', 'Read back up to 2000 posts (100 pages, 1s apart)'),
          formatExample(
            'bird user-tweets @steipete --since 2020-01-01 --until 2020-02-01 -n 200',
            'Posts from January 2020 (via X search: includes replies, not reposts)',
          ),
          formatExample('bird user-tweets @steipete --until 2018-01-01', 'Jump to posts before 2018'),
          formatExample('bird user-tweets @steipete --json', 'Output as JSON'),
          formatExample('bird user-tweets @steipete --cursor "DAABCg..."', 'Resume from cursor'),
        ].join('\n')}`,
    )
    .action(
      async (
        handle: string,
        cmdOpts: {
          count?: string;
          maxPages?: string;
          delay?: string;
          cursor?: string;
          since?: string;
          until?: string;
          json?: boolean;
          jsonFull?: boolean;
        },
      ) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
        const countParsed = parseCountFlag(cmdOpts.count, 20);
        if (!countParsed.ok) {
          console.error(`${ctx.p('err')}${countParsed.error}`);
          process.exit(2);
        }
        const count = countParsed.value;

        const maxPagesParsed = parsePositiveIntFlag(cmdOpts.maxPages, '--max-pages');
        if (!maxPagesParsed.ok) {
          console.error(`${ctx.p('err')}${maxPagesParsed.error}`);
          process.exit(2);
        }
        const maxPages = maxPagesParsed.value;

        const delayParsed = parseNonNegativeIntFlag(cmdOpts.delay, '--delay', 1000);
        if (!delayParsed.ok) {
          console.error(`${ctx.p('err')}${delayParsed.error}`);
          process.exit(2);
        }
        const pageDelayMs = delayParsed.value;

        const pageSize = 20;
        const hardMaxPages = USER_TWEETS_MAX_PAGES;
        const hardMaxTweets = pageSize * hardMaxPages;
        if (count > hardMaxTweets) {
          console.error(
            `${ctx.p('err')}Invalid --count. Max ${hardMaxTweets} tweets per run (safety cap: ${hardMaxPages} pages). Use --cursor to continue.`,
          );
          process.exit(2);
        }
        if (maxPages !== undefined && maxPages > hardMaxPages) {
          console.error(`${ctx.p('err')}Invalid --max-pages. Expected a positive integer (max: ${hardMaxPages}).`);
          process.exit(2);
        }

        const dateRange = { since: cmdOpts.since, until: cmdOpts.until };
        const dateRangeError = userTweetsDateRangeError(dateRange, { since: '--since', until: '--until' });
        if (dateRangeError) {
          console.error(`${ctx.p('err')}${dateRangeError}`);
          process.exit(2);
        }
        const useSearch = dateRange.since !== undefined || dateRange.until !== undefined;

        // Normalize handle (strip @ if present)
        const username = normalizeHandle(handle);
        if (!username) {
          console.error(`${ctx.p('err')}Invalid handle: ${handle}`);
          process.exit(2);
        }

        const backend = await resolveReadBackendOrExit(ctx, opts, {
          timeoutMs,
          quoteDepth,
          cookiesOnlyReason: useSearch ? '--since/--until use X search' : undefined,
        });
        const { client } = backend;

        // Look up user ID from username
        console.error(`${ctx.p('info')}Looking up @${username}...`);
        const userLookup = await client.getUserIdByUsername(username);
        if (!userLookup.success || !userLookup.userId) {
          console.error(`${ctx.p('err')}${userLookup.error || `Could not find user @${username}`}`);
          process.exit(1);
        }

        // The profile name is written by the account holder: no terminal control characters on stderr.
        const lookedUpHandle = stripControlChars(userLookup.username ?? username);
        const displayName = userLookup.name
          ? `${stripControlChars(userLookup.name)} (@${lookedUpHandle})`
          : `@${lookedUpHandle}`;
        const includeRaw = cmdOpts.jsonFull ?? false;
        const wantsPaginationOutput = Boolean(cmdOpts.cursor) || maxPages !== undefined || count > pageSize;
        const pagingOptions = { includeRaw, maxPages, cursor: cmdOpts.cursor, pageDelayMs };
        let result: SearchResult<unknown>;
        if (useSearch) {
          if (backend.kind !== 'cookies') {
            throw new Error(
              'Defect: --since/--until reached the FxTwitter backend; resolveReadBackendOrExit rejects that.',
            );
          }
          const bounds = [dateRange.since && `since ${dateRange.since}`, dateRange.until && `until ${dateRange.until}`]
            .filter(Boolean)
            .join(', ');
          console.error(`${ctx.p('info')}Searching posts from ${displayName} (${bounds})...`);
          result = await backend.client.searchUserTweets(userLookup.username ?? username, count, {
            ...pagingOptions,
            ...dateRange,
          });
        } else {
          console.error(`${ctx.p('info')}Fetching tweets from ${displayName}...`);
          result = await client.getUserTweetsPaged(userLookup.userId, count, pagingOptions);
        }

        if (result.success) {
          ctx.printTweetsResult(result, {
            format: resolveTweetOutputFormat(cmdOpts),
            usePagination: wantsPaginationOutput,
            emptyMessage: useSearch
              ? `No tweets found for @${username} in that date range.`
              : `No tweets found for @${username}.`,
            startCursor: cmdOpts.cursor,
            cursorNote: useSearch ? ' with the same --since/--until' : undefined,
          });

          // X's profile timeline stops paging after some depth (reported between a few hundred and ~3200 posts);
          // X search reaches older posts.
          const tweets = result.tweets ?? [];
          const until = untilForOlderPosts(tweets);
          // Only for multi-page runs, so the default one-page output stays unchanged.
          if (
            backend.kind === 'cookies' &&
            !useSearch &&
            count > pageSize &&
            !result.nextCursor &&
            tweets.length < count &&
            until
          ) {
            console.error(
              `${ctx.p('info')}The profile timeline returned no older posts. For older posts use X search: --until ${until} (may repeat posts from that day).`,
            );
          }
        } else {
          console.error(`${ctx.p('err')}Failed to fetch tweets: ${result.error}`);
          process.exit(1);
        }
      },
    );
}
