import type { Command } from 'commander';
import { printPartialConversationNote, resolveReadBackendOrExit } from '../cli/backend.js';
import { parsePaginationFlags } from '../cli/pagination.js';
import {
  type CliContext,
  commandHelpText,
  markdownOption,
  obsidianOption,
  resolveTweetIdOrExit,
} from '../cli/shared.js';
import { formatStatsLine, resolveTweetOutputFormat } from '../lib/output.js';

const POST_ARGUMENT = 'Post ID, post URL or t.co link';
const EXAMPLE_URL = 'https://x.com/samuelxzhang/status/2126342689159344501';

/** The paging lines shared by thread and replies. */
const CONVERSATION_PAGING = [
  'Default: the first page (its size is set by X or FxTwitter); when there are more, stderr prints the --cursor.',
  '--all reads every page. --max-pages N stops after N pages. --cursor <c> continues an earlier run, also to the end unless --max-pages is given. Pages are --delay ms apart.',
  '--json: an array of posts; with --all, --max-pages or --cursor: { tweets: [...], nextCursor }.',
];

const CONVERSATION_BACKEND =
  'Login: not needed. Backend: cookies when found, else FxTwitter (replies ranked by likes; large conversations' +
  ' may be cut short, stderr then says so).';

export function registerReadCommands(program: Command, ctx: CliContext): void {
  program
    .command('read')
    .summary('One post: text, author, date, counts, media, quoted post')
    .description(
      [
        'Print one post: text (Notes and X Articles in full), author, date, counts, media and the quoted post.',
        'Login: not needed. Backend: cookies when found, else FxTwitter (see Backends in bird --help).',
        '--json: one post object. A post that cannot be read: error on stderr, exit 1.',
        'Shorthand: bird <post> [options].',
      ].join('\n'),
    )
    .argument('<tweet-id-or-url>', POST_ARGUMENT)
    .option('--json', 'Output the post as a JSON object')
    .option('--json-full', 'Like --json, plus the raw API object in _raw')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          [`bird read ${EXAMPLE_URL} --json`, 'One post as JSON'],
          ['bird 2126342689159344501 --markdown', 'Shorthand for bird read, as Markdown'],
          [`bird --backend fxtwitter read ${EXAMPLE_URL}`, 'Without login, even when cookies are present'],
        ],
      ),
    )
    .action(async (tweetIdOrUrl: string, cmdOpts: { json?: boolean; jsonFull?: boolean }) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);

      const format = resolveTweetOutputFormat(cmdOpts);
      const tweetId = await resolveTweetIdOrExit(ctx, tweetIdOrUrl, timeoutMs);

      const { client } = await resolveReadBackendOrExit(ctx, opts, { timeoutMs, quoteDepth });
      const includeRaw = cmdOpts.jsonFull ?? false;
      const result = await client.getTweet(tweetId, { includeRaw });

      if (result.success && result.tweet) {
        if (format === 'json') {
          console.log(JSON.stringify(result.tweet, null, 2));
        } else if (format === 'markdown' || format === 'obsidian') {
          ctx.printTweets([result.tweet], { format, showSeparator: false });
        } else {
          ctx.printTweets([result.tweet], { showSeparator: false });
          console.log(formatStatsLine(result.tweet, ctx.getOutput()));
        }
      } else {
        console.error(`${ctx.p('err')}Failed to read tweet: ${result.error}`);
        process.exit(1);
      }
    });

  program
    .command('replies')
    .summary('Direct replies to a post')
    .description(
      ['List the direct replies to a post (not the post itself).', CONVERSATION_BACKEND, ...CONVERSATION_PAGING].join(
        '\n',
      ),
    )
    .argument('<tweet-id-or-url>', POST_ARGUMENT)
    .option('--all', 'Read every page')
    .option('--max-pages <number>', 'Read pages like --all, but at most N')
    .option('--delay <ms>', 'Delay in ms between page fetches', '1000')
    .option('--cursor <string>', 'Continue from the cursor an earlier run printed (nextCursor in JSON)')
    .option('--json', 'Output as JSON (see above)')
    .option('--json-full', 'Like --json, plus the raw API object of each post in _raw')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          [`bird replies ${EXAMPLE_URL} --json`, 'First page of replies as a JSON array'],
          [`bird replies ${EXAMPLE_URL} --all --json`, 'Every reply as { tweets, nextCursor }'],
          [`bird --backend fxtwitter replies ${EXAMPLE_URL} --max-pages 2`, 'Two pages, without login'],
        ],
      ),
    )
    .action(
      async (
        tweetIdOrUrl: string,
        cmdOpts: {
          all?: boolean;
          maxPages?: string;
          delay?: string;
          cursor?: string;
          json?: boolean;
          jsonFull?: boolean;
        },
      ) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
        // Flags first: a t.co link is resolved with a request, and an invalid flag must fail before any request.
        const pagination = parsePaginationFlags(cmdOpts, { maxPagesImpliesPagination: true, includeDelay: true });
        if (!pagination.ok) {
          console.error(`${ctx.p('err')}${pagination.error}`);
          process.exit(1);
        }
        const tweetId = await resolveTweetIdOrExit(ctx, tweetIdOrUrl, timeoutMs);

        const { client } = await resolveReadBackendOrExit(ctx, opts, { timeoutMs, quoteDepth });
        const includeRaw = cmdOpts.jsonFull ?? false;

        const result = pagination.usePagination
          ? await client.getRepliesPaged(tweetId, {
              includeRaw,
              maxPages: pagination.maxPages,
              cursor: pagination.cursor,
              pageDelayMs: pagination.pageDelayMs,
            })
          : await client.getReplies(tweetId, { includeRaw });

        if (result.tweets) {
          ctx.printTweetsResult(result, {
            format: resolveTweetOutputFormat(cmdOpts),
            usePagination: pagination.usePagination,
            emptyMessage: 'No replies found.',
            startCursor: pagination.cursor,
          });
        }
        printPartialConversationNote(ctx, result);

        if (!result.success) {
          console.error(`${ctx.p('err')}Failed to fetch replies: ${result.error}`);
          process.exit(1);
        }
      },
    );

  program
    .command('thread')
    .summary('The whole conversation of a post: root, the post, replies')
    .description(
      [
        'List the conversation that contains a post: the root post, the posts down to the given one, and the replies (nested replies flattened).',
        'A post and all its replies in one call: thread --all on the post.',
        CONVERSATION_BACKEND,
        ...CONVERSATION_PAGING,
      ].join('\n'),
    )
    .argument('<tweet-id-or-url>', POST_ARGUMENT)
    .option('--all', 'Read every page')
    .option('--max-pages <number>', 'Read pages like --all, but at most N')
    .option('--delay <ms>', 'Delay in ms between page fetches', '1000')
    .option('--cursor <string>', 'Continue from the cursor an earlier run printed (nextCursor in JSON)')
    .option('--json', 'Output as JSON (see above)')
    .option('--json-full', 'Like --json, plus the raw API object of each post in _raw')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          [`bird thread ${EXAMPLE_URL} --all --json`, 'The post and every reply as { tweets, nextCursor }'],
          [`bird --backend fxtwitter thread ${EXAMPLE_URL} --markdown`, 'First page as Markdown, without login'],
        ],
      ),
    )
    .action(
      async (
        tweetIdOrUrl: string,
        cmdOpts: {
          all?: boolean;
          maxPages?: string;
          delay?: string;
          cursor?: string;
          json?: boolean;
          jsonFull?: boolean;
        },
      ) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
        // Flags first: a t.co link is resolved with a request, and an invalid flag must fail before any request.
        const pagination = parsePaginationFlags(cmdOpts, { maxPagesImpliesPagination: true, includeDelay: true });
        if (!pagination.ok) {
          console.error(`${ctx.p('err')}${pagination.error}`);
          process.exit(1);
        }
        const tweetId = await resolveTweetIdOrExit(ctx, tweetIdOrUrl, timeoutMs);

        const { client } = await resolveReadBackendOrExit(ctx, opts, { timeoutMs, quoteDepth });
        const includeRaw = cmdOpts.jsonFull ?? false;

        const result = pagination.usePagination
          ? await client.getThreadPaged(tweetId, {
              includeRaw,
              maxPages: pagination.maxPages,
              cursor: pagination.cursor,
              pageDelayMs: pagination.pageDelayMs,
            })
          : await client.getThread(tweetId, { includeRaw });

        if (result.tweets) {
          ctx.printTweetsResult(result, {
            format: resolveTweetOutputFormat(cmdOpts),
            usePagination: pagination.usePagination,
            emptyMessage: 'No thread tweets found.',
            startCursor: pagination.cursor,
          });
        }
        printPartialConversationNote(ctx, result);

        if (!result.success) {
          console.error(`${ctx.p('err')}Failed to fetch thread: ${result.error}`);
          process.exit(1);
        }
      },
    );
}
