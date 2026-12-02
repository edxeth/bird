import type { Command } from 'commander';
import { parseCountFlag, parsePaginationFlags } from '../cli/pagination.js';
import { type CliContext, commandHelpText, markdownOption, obsidianOption, resumeHint } from '../cli/shared.js';
import { mentionsQueryFromUserOption, normalizeHandle } from '../lib/normalize-handle.js';
import { resolveTweetOutputFormat } from '../lib/output.js';
import { SEARCH_RESULT_TYPES, type SearchResultType } from '../lib/twitter-client-search.js';
import { TwitterClient } from '../lib/twitter-client.js';
import { printUsers } from './users.js';

function parseSearchResultType(raw: string | undefined): SearchResultType | undefined {
  const value = (raw ?? 'latest').trim().toLowerCase();
  return SEARCH_RESULT_TYPES.find((type) => type === value);
}

/**
 * mentions has no --cursor. A cut first page is reached only with a larger -n; any other returned cursor (more posts,
 * or a stop after pages without new posts) continues with the equivalent search command.
 */
function mentionsResumeHint(
  query: string,
  count: number,
  result: { nextCursor?: string; limitCutPage?: boolean },
): string | undefined {
  if (!result.nextCursor) {
    return resumeHint({ limitCutPage: result.limitCutPage }, { noun: 'mentions', stdoutHasCursor: false });
  }
  const repeat = result.limitCutPage ? ' (it may repeat a few)' : '';
  return `More mentions may be available. Continue with: bird search ${JSON.stringify(query)} -n ${count} --cursor ${JSON.stringify(result.nextCursor)}${repeat}`;
}

export function registerSearchCommands(program: Command, ctx: CliContext): void {
  program
    .command('search')
    .summary('Search posts (or people) with X search')
    .description(
      [
        'Search X like its search page. Login: needed (X cookies).',
        'The query takes X search operators: from:user, to:user, @user, "exact phrase", -word, OR, since:YYYY-MM-DD, until:YYYY-MM-DD, lang:en, filter:links, min_faves:N.',
        'Default -n 10 posts of type latest. --type people returns user profiles instead of posts.',
        '--json: an array; with --all or --cursor: { tweets: [...], nextCursor } (people: users instead of tweets).',
        'More results: stderr prints the --cursor; rerun the same query with it.',
      ].join('\n'),
    )
    .argument('<query>', 'Search query; quote it when it has spaces')
    .option(
      '-t, --type <type>',
      `Result type, like the X search tabs: ${SEARCH_RESULT_TYPES.join('|')} (photos, videos: the Media tab narrowed)`,
      'latest',
    )
    .option('-n, --count <number>', 'Number of results to return (also with --cursor)', '10')
    .option('--all', 'Read every page (ignores -n)')
    .option('--max-pages <number>', 'Stop after N pages (with --all or --cursor)')
    .option('--cursor <string>', 'Continue from the cursor an earlier run printed (nextCursor in JSON)')
    .option('--json', 'Output as JSON (see above)')
    .option('--json-full', 'Like --json, plus the raw API object of each post in _raw (not for people)')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          ['bird search "bird cli since:2026-11-25" -n 50 --json', 'Latest posts about "bird cli" since a date'],
          ['bird search "from:steipete" --type top -n 5', 'Top posts of one account'],
          ['bird search "steipete" --type people --json', 'User profiles'],
        ],
      ),
    )
    .action(
      async (
        query: string,
        cmdOpts: {
          type?: string;
          count?: string;
          all?: boolean;
          maxPages?: string;
          cursor?: string;
          json?: boolean;
          jsonFull?: boolean;
          markdown?: boolean;
          obsidian?: boolean;
        },
      ) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);

        const type = parseSearchResultType(cmdOpts.type);
        if (!type) {
          console.error(
            `${ctx.p('err')}Invalid --type "${cmdOpts.type}". Expected one of: ${SEARCH_RESULT_TYPES.join(', ')}.`,
          );
          process.exit(1);
        }
        const markdownFlag = cmdOpts.markdown ? '--markdown' : cmdOpts.obsidian ? '--obsidian' : undefined;
        if (type === 'people' && markdownFlag) {
          console.error(
            `${ctx.p('err')}${markdownFlag} is not supported with --type people (it formats posts, not profiles). Use --json or the default text output.`,
          );
          process.exit(1);
        }

        const pagination = parsePaginationFlags(cmdOpts);
        if (!pagination.ok) {
          console.error(`${ctx.p('err')}${pagination.error}`);
          process.exit(1);
        }
        const maxPages = pagination.maxPages;
        const countParsed = parseCountFlag(cmdOpts.count, 10);
        if (!countParsed.ok) {
          console.error(`${ctx.p('err')}${countParsed.error}`);
          process.exit(1);
        }
        const count = countParsed.value;

        const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

        for (const warning of warnings) {
          console.error(`${ctx.p('warn')}${warning}`);
        }

        if (!cookies.authToken || !cookies.ct0) {
          console.error(`${ctx.p('err')}Missing required credentials`);
          process.exit(1);
        }

        const usePagination = pagination.usePagination;
        if (maxPages !== undefined && !usePagination) {
          console.error(`${ctx.p('err')}--max-pages requires --all or --cursor.`);
          process.exit(1);
        }

        const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
        const isJson = Boolean(cmdOpts.json || cmdOpts.jsonFull);

        if (type === 'people') {
          // People results are user profiles, printed like followers/following.
          const usersPaging = { maxPages, cursor: pagination.cursor };
          const usersResult = pagination.unbounded
            ? await client.getAllSearchUsers(query, usersPaging)
            : await client.searchUsers(query, count, usersPaging);
          if (!usersResult.success) {
            console.error(`${ctx.p('err')}Search failed: ${usersResult.error}`);
            process.exit(1);
          }
          const { users, nextCursor } = usersResult;
          if (isJson) {
            const payload = usePagination ? { users, nextCursor: nextCursor ?? null } : users;
            console.log(JSON.stringify(payload, null, 2));
          } else if (users.length === 0) {
            console.log('No users found.');
          } else {
            printUsers(users, ctx);
          }
          const hint = resumeHint(usersResult, {
            noun: 'users',
            stdoutHasCursor: isJson && Boolean(usePagination),
            startCursor: pagination.cursor,
          });
          if (hint) {
            console.error(`${ctx.p('info')}${hint}`);
          }
          return;
        }

        const includeRaw = cmdOpts.jsonFull ?? false;
        const paginationOptions = { includeRaw, type, maxPages, cursor: pagination.cursor };
        const result = pagination.unbounded
          ? await client.getAllSearchResults(query, paginationOptions)
          : await client.search(query, count, paginationOptions);

        if (result.success) {
          ctx.printTweetsResult(result, {
            format: resolveTweetOutputFormat(cmdOpts),
            usePagination,
            emptyMessage: 'No tweets found.',
            startCursor: pagination.cursor,
          });
        } else {
          console.error(`${ctx.p('err')}Search failed: ${result.error}`);
          process.exit(1);
        }
      },
    );

  program
    .command('mentions')
    .summary('Posts that mention you (or --user)')
    .description(
      [
        'List the latest posts that mention a user: you (the logged-in account) or --user. Login: needed.',
        'Default -n 10. --json: an array of posts.',
        'No --cursor: when there are more, stderr prints the bird search command that continues.',
      ].join('\n'),
    )
    .option('-u, --user <handle>', 'Whose mentions: @handle or handle (default: you)')
    .option('-n, --count <number>', 'Number of posts to return', '10')
    .option('--json', 'Output as a JSON array of posts')
    .option('--json-full', 'Like --json, plus the raw API object of each post in _raw')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          ['bird mentions -n 20 --json', 'Your 20 latest mentions'],
          ['bird mentions --user @steipete -n 5', 'Mentions of another account'],
        ],
      ),
    )
    .action(async (cmdOpts: { user?: string; count?: string; json?: boolean; jsonFull?: boolean }) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
      const countParsed = parseCountFlag(cmdOpts.count, 10);
      if (!countParsed.ok) {
        console.error(`${ctx.p('err')}${countParsed.error}`);
        process.exit(1);
      }
      const count = countParsed.value;

      const fromUserOpt = mentionsQueryFromUserOption(cmdOpts.user);
      if (fromUserOpt.error) {
        console.error(`${ctx.p('err')}${fromUserOpt.error}`);
        process.exit(2);
      }

      let query: string | null = fromUserOpt.query;

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });

      if (!query) {
        const who = await client.getCurrentUser();
        const handle = normalizeHandle(who.user?.username);
        if (handle) {
          query = `@${handle}`;
        } else {
          console.error(
            `${ctx.p('err')}Could not determine current user (${who.error ?? 'Unknown error'}). Use --user <handle>.`,
          );
          process.exit(1);
        }
      }

      const includeRaw = cmdOpts.jsonFull ?? false;
      const result = await client.search(query, count, { includeRaw });

      if (result.success) {
        ctx.printTweets(result.tweets, {
          format: resolveTweetOutputFormat(cmdOpts),
          emptyMessage: 'No mentions found.',
        });
        const hint = mentionsResumeHint(query, count, result);
        if (hint) {
          console.error(`${ctx.p('info')}${hint}`);
        }
      } else {
        console.error(`${ctx.p('err')}Failed to fetch mentions: ${result.error}`);
        process.exit(1);
      }
    });
}
