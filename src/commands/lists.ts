// ABOUTME: CLI command for fetching Twitter Lists.
// ABOUTME: Supports listing owned lists, memberships, and list timelines.

import type { Command } from 'commander';
import { parseCountFlag, parsePaginationFlags } from '../cli/pagination.js';
import { type CliContext, commandHelpText, markdownOption, obsidianOption } from '../cli/shared.js';
import { extractListId } from '../lib/extract-list-id.js';
import { hyperlink, resolveTweetOutputFormat, stripControlChars } from '../lib/output.js';
import type { TwitterList } from '../lib/twitter-client.js';
import { TwitterClient } from '../lib/twitter-client.js';

function printLists(lists: TwitterList[], ctx: CliContext): void {
  if (lists.length === 0) {
    console.log('No lists found.');
    return;
  }

  for (const list of lists) {
    const visibility = list.isPrivate ? '[private]' : '[public]';
    // Names, descriptions and owners of other people's lists must not carry terminal control characters.
    const description = list.description ? stripControlChars(list.description) : undefined;
    console.log(`${stripControlChars(list.name)} ${ctx.colors.muted(visibility)}`);
    if (description) {
      console.log(`  ${description.slice(0, 100)}${description.length > 100 ? '...' : ''}`);
    }
    console.log(`  ${ctx.p('info')}${list.memberCount?.toLocaleString() ?? 0} members`);
    if (list.owner) {
      console.log(`  ${ctx.colors.muted(`Owner: @${stripControlChars(list.owner.username)}`)}`);
    }
    const listUrl = `https://x.com/i/lists/${list.id}`;
    console.log(`  ${ctx.colors.accent(hyperlink(listUrl, listUrl, ctx.getOutput()))}`);
    console.log('──────────────────────────────────────────────────');
  }
}

export function registerListsCommand(program: Command, ctx: CliContext): void {
  program
    .command('lists')
    .summary('Your X lists (owned, or --member-of)')
    .description(
      [
        'List the X lists you own, or with --member-of the lists you are a member of. Login: needed.',
        'Default -n 100. No paging.',
        '--json: an array of lists (id, name, description, memberCount, isPrivate, owner).',
        "Read a list's posts with bird list-timeline <id>.",
      ].join('\n'),
    )
    .option('--member-of', 'Show lists you are a member of (instead of owned lists)')
    .option('-n, --count <number>', 'Number of lists to return', '100')
    .option('--json', 'Output as a JSON array of lists')
    .addHelpText('after', () => commandHelpText(ctx, [], [['bird lists --json', 'Your own lists as JSON']]))
    .action(async (cmdOpts: { memberOf?: boolean; count?: string; json?: boolean }) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const count = Number.parseInt(cmdOpts.count || '100', 10);

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs });

      const result = cmdOpts.memberOf ? await client.getListMemberships(count) : await client.getOwnedLists(count);

      if (result.success && result.lists) {
        if (cmdOpts.json) {
          console.log(JSON.stringify(result.lists, null, 2));
        } else {
          const emptyMessage = cmdOpts.memberOf ? 'You are not a member of any lists.' : 'You do not own any lists.';
          if (result.lists.length === 0) {
            console.log(emptyMessage);
          } else {
            printLists(result.lists, ctx);
          }
        }
      } else {
        console.error(`${ctx.p('err')}Failed to fetch lists: ${result.error}`);
        process.exit(1);
      }
    });

  program
    .command('list-timeline <list-id-or-url>')
    .summary('Posts of an X list')
    .description(
      [
        'List the posts of an X list, newest first. Login: needed.',
        'Argument: the list ID or https://x.com/i/lists/<id> (bird lists --json shows IDs).',
        'Default -n 20. --json: an array of posts; with --all, --max-pages or --cursor: { tweets: [...], nextCursor }.',
        'More results: stderr prints the --cursor.',
      ].join('\n'),
    )
    .option('-n, --count <number>', 'Number of posts to return (also with --cursor)', '20')
    .option('--all', 'Read every page (ignores -n). WARNING: your account might get banned using this flag')
    .option('--max-pages <number>', 'Read N pages (implies --all; with --cursor, caps the -n read)')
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
          ['bird list-timeline <list-id> -n 50 --json', '50 newest posts of a list (IDs: bird lists --json)'],
          ['bird list-timeline https://x.com/i/lists/<list-id> --max-pages 3 --markdown', 'Three pages as Markdown'],
        ],
      ),
    )
    .action(
      async (
        listIdOrUrl: string,
        cmdOpts: {
          count?: string;
          json?: boolean;
          jsonFull?: boolean;
          all?: boolean;
          maxPages?: string;
          cursor?: string;
        },
      ) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);

        const pagination = parsePaginationFlags(cmdOpts, { maxPagesImpliesPagination: true });
        if (!pagination.ok) {
          console.error(`${ctx.p('err')}${pagination.error}`);
          process.exit(1);
        }
        const countParsed = parseCountFlag(cmdOpts.count, 20);
        if (!countParsed.ok) {
          console.error(`${ctx.p('err')}${countParsed.error}`);
          process.exit(1);
        }
        const count = countParsed.value;

        const listId = extractListId(listIdOrUrl);
        if (!listId) {
          console.error(`${ctx.p('err')}Invalid list ID or URL. Expected numeric ID or https://x.com/i/lists/<id>.`);
          process.exit(2);
        }

        const usePagination = pagination.usePagination;

        const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

        for (const warning of warnings) {
          console.error(`${ctx.p('warn')}${warning}`);
        }

        if (!cookies.authToken || !cookies.ct0) {
          console.error(`${ctx.p('err')}Missing required credentials`);
          process.exit(1);
        }

        const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
        const includeRaw = cmdOpts.jsonFull ?? false;
        const paginationOptions = { includeRaw, maxPages: pagination.maxPages, cursor: pagination.cursor };

        const result = pagination.unbounded
          ? await client.getAllListTimeline(listId, paginationOptions)
          : await client.getListTimeline(listId, count, paginationOptions);

        if (result.success) {
          ctx.printTweetsResult(result, {
            format: resolveTweetOutputFormat(cmdOpts),
            usePagination,
            emptyMessage: 'No tweets found in this list.',
            startCursor: pagination.cursor,
          });
        } else {
          console.error(`${ctx.p('err')}Failed to fetch list timeline: ${result.error}`);
          process.exit(1);
        }
      },
    );
}
