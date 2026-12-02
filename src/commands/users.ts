import type { Command } from 'commander';
import { parseCountFlag, parsePaginationFlags, parsePositiveIntFlag } from '../cli/pagination.js';
import { type CliContext, commandHelpText, markdownOption, obsidianOption, resumeHint } from '../cli/shared.js';
import { normalizeHandle, parseUserReference, type UserReference } from '../lib/normalize-handle.js';
import { resolveTweetOutputFormat, stripControlChars } from '../lib/output.js';
import { createCursorTrail } from '../lib/paginate-cursor.js';
import type { AboutAccountProfile, TwitterUser } from '../lib/twitter-client-types.js';
import { TwitterClient } from '../lib/twitter-client.js';

function formatAboutProfile(profile: AboutAccountProfile, ctx: CliContext, handle: string): string[] {
  const lines: string[] = [`${ctx.p('info')}Account information for @${handle}:`];
  if (profile.accountBasedIn) {
    lines.push(`  Account based in: ${stripControlChars(profile.accountBasedIn)}`);
  }
  if (profile.createdCountryAccurate !== undefined) {
    lines.push(`  Creation country accurate: ${profile.createdCountryAccurate ? 'Yes' : 'No'}`);
  }
  if (profile.locationAccurate !== undefined) {
    lines.push(`  Location accurate: ${profile.locationAccurate ? 'Yes' : 'No'}`);
  }
  if (profile.source) {
    lines.push(`${ctx.l('source')}${stripControlChars(profile.source)}`);
  }
  if (profile.learnMoreUrl) {
    lines.push(`  Learn more: ${stripControlChars(profile.learnMoreUrl)}`);
  }
  return lines;
}

type PagedUsersResult = {
  success: boolean;
  users?: TwitterUser[];
  nextCursor?: string;
  error?: string;
};

type UserListCommandOpts = {
  user?: string;
  count?: string;
  cursor?: string;
  all?: boolean;
  maxPages?: string;
  json?: boolean;
};

type UserListCommandSpec = {
  name: 'following' | 'followers';
  summary: string;
  description: string;
  fetch: (
    client: TwitterClient,
    userId: string,
    count: number,
    cursor: string | undefined,
  ) => Promise<PagedUsersResult>;
};

export function printUsers(users: TwitterUser[], ctx: CliContext): void {
  for (const user of users) {
    // Profile fields are written by other people; keep terminal control characters out.
    // A library caller or an older parser may still pass null for a missing bio.
    const description = typeof user.description === 'string' ? stripControlChars(user.description) : undefined;
    console.log(`@${stripControlChars(user.username)} (${stripControlChars(user.name)})`);
    if (description) {
      console.log(`  ${description.slice(0, 100)}${description.length > 100 ? '...' : ''}`);
    }
    if (user.followersCount !== undefined) {
      console.log(`  ${ctx.p('info')}${user.followersCount.toLocaleString()} followers`);
    }
    console.log('──────────────────────────────────────────────────');
  }
}

async function resolveUserIdOrExit(
  client: TwitterClient,
  requestedUser: UserReference | undefined,
  ctx: CliContext,
): Promise<string> {
  if (requestedUser?.kind === 'id') {
    return requestedUser.userId;
  }
  if (requestedUser?.kind === 'handle') {
    const lookup = await client.getUserIdByUsername(requestedUser.handle);
    if (!lookup.success || !lookup.userId) {
      console.error(`${ctx.p('err')}${lookup.error || `Could not find user @${requestedUser.handle}`}`);
      process.exit(1);
    }
    return lookup.userId;
  }

  const currentUser = await client.getCurrentUser();
  if (!currentUser.success || !currentUser.user?.id) {
    console.error(`${ctx.p('err')}Failed to get current user: ${currentUser.error || 'Unknown error'}`);
    process.exit(1);
  }

  return currentUser.user.id;
}

async function runUserListCommand(
  program: Command,
  ctx: CliContext,
  spec: UserListCommandSpec,
  cmdOpts: UserListCommandOpts,
) {
  const opts = program.opts();
  const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
  // Validated before any request: a count like -1 or 1.5 would otherwise change how many users -n keeps.
  const countParsed = parseCountFlag(cmdOpts.count, 20);
  if (!countParsed.ok) {
    console.error(`${ctx.p('err')}${countParsed.error}`);
    process.exit(1);
  }
  const count = countParsed.value;
  const maxPagesParsed = parsePositiveIntFlag(cmdOpts.maxPages, '--max-pages');
  if (!maxPagesParsed.ok) {
    console.error(`${ctx.p('err')}${maxPagesParsed.error}`);
    process.exit(1);
  }
  const maxPages = maxPagesParsed.value;

  const usePagination = cmdOpts.all || cmdOpts.cursor;
  if (maxPages !== undefined && !cmdOpts.all) {
    console.error(`${ctx.p('err')}--max-pages requires --all.`);
    process.exit(1);
  }

  let requestedUser: UserReference | undefined;
  if (cmdOpts.user !== undefined) {
    const parsedUser = parseUserReference(cmdOpts.user);
    if (!parsedUser) {
      console.error(
        `${ctx.p('err')}Invalid --user ${JSON.stringify(cmdOpts.user)}. Expected a user ID, @handle, or x.com profile URL.`,
      );
      process.exit(1);
    }
    requestedUser = parsedUser;
  }

  const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

  for (const warning of warnings) {
    console.error(`${ctx.p('warn')}${warning}`);
  }

  if (!cookies.authToken || !cookies.ct0) {
    console.error(`${ctx.p('err')}Missing required credentials`);
    process.exit(1);
  }

  const client = new TwitterClient({ cookies, timeoutMs });
  const userId = await resolveUserIdOrExit(client, requestedUser, ctx);

  if (cmdOpts.all) {
    const allUsers: TwitterUser[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined = cmdOpts.cursor;
    const trail = createCursorTrail(cursor);
    let pageNum = 0;
    let nextCursor: string | undefined;
    let stalled = false;

    while (true) {
      pageNum += 1;
      if (!cmdOpts.json) {
        console.error(`${ctx.p('info')}Fetching page ${pageNum}...`);
      }

      const result = await spec.fetch(client, userId, count, cursor);

      if (!result.success || !result.users) {
        console.error(`${ctx.p('err')}Failed to fetch ${spec.name}: ${result.error}`);
        process.exit(1);
      }

      let added = 0;
      for (const user of result.users) {
        if (!seen.has(user.id)) {
          seen.add(user.id);
          allUsers.push(user);
          added += 1;
        }
      }

      // A page with no new users is not the end while X hands out a new cursor; a repeated cursor is.
      const step = trail.advance(result.nextCursor, added);
      if (step.done) {
        nextCursor = undefined;
        break;
      }

      if (step.stalled || (maxPages && pageNum >= maxPages)) {
        nextCursor = step.cursor;
        stalled = step.stalled;
        break;
      }

      cursor = step.cursor;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    if (cmdOpts.json) {
      console.log(JSON.stringify({ users: allUsers, nextCursor: nextCursor ?? null }, null, 2));
    } else {
      console.error(`${ctx.p('info')}Total: ${allUsers.length} users`);
      if (nextCursor) {
        const reason = stalled ? 'Stopped after pages with no new users' : 'Stopped at --max-pages';
        console.error(`${ctx.p('info')}${reason}. Use --cursor to continue.`);
        console.error(`${ctx.p('info')}Next cursor: ${nextCursor}`);
      }
      printUsers(allUsers, ctx);
    }

    return;
  }

  const result = await spec.fetch(client, userId, count, cmdOpts.cursor);
  if (result.success && result.users) {
    // X may return more users than asked. Keep -n exact; the cursor then re-reads this page so nobody is skipped.
    const cut = result.users.length > count;
    const users = cut ? result.users.slice(0, count) : result.users;
    const nextCursor = cut ? cmdOpts.cursor : result.nextCursor;
    if (cmdOpts.json) {
      if (usePagination) {
        console.log(JSON.stringify({ users, nextCursor: nextCursor ?? null }, null, 2));
      } else {
        console.log(JSON.stringify(users, null, 2));
      }
    } else {
      if (users.length === 0) {
        console.log('No users found.');
      } else {
        printUsers(users, ctx);
        if (nextCursor && !cut) {
          console.error(`${ctx.p('info')}Next cursor: ${nextCursor}`);
        }
      }
    }
    if (cut) {
      const hint = resumeHint(
        { nextCursor, limitCutPage: true },
        { noun: 'users', stdoutHasCursor: Boolean(cmdOpts.json && usePagination), startCursor: cmdOpts.cursor },
      );
      if (hint) {
        console.error(`${ctx.p('info')}${hint}`);
      }
    }
  } else {
    console.error(`${ctx.p('err')}Failed to fetch ${spec.name}: ${result.error}`);
    process.exit(1);
  }
}

export function registerUserCommands(program: Command, ctx: CliContext): void {
  const registerUserListCommand = (spec: UserListCommandSpec): void => {
    program
      .command(spec.name)
      .summary(spec.summary)
      .description(
        [
          spec.description,
          'Login: needed. Default: one page of up to -n 20 users; text output prints "Next cursor: <c>" on stderr.',
          '--json: an array of users (id, username, name, description, followersCount, ...); with --all or --cursor: { users: [...], nextCursor }.',
          'Plain --json prints no cursor. For JSON paging start with --all --max-pages 1, then continue with --cursor "<nextCursor>".',
          '--all reads every page (-n is then the page size), 1s apart, up to --max-pages N.',
        ].join('\n'),
      )
      .option(
        '--user <user>',
        `User to get ${spec.name} for: @handle, user ID, or x.com profile URL (defaults to current user; digits alone are a user ID, use @123 for an all-digit handle)`,
      )
      .option('-n, --count <number>', 'Number of users to return (with --all: per page)', '20')
      .option('--cursor <cursor>', 'Continue from the cursor an earlier run printed (nextCursor in JSON)')
      .option('--all', 'Read every page')
      .option('--max-pages <number>', 'Stop after N pages (requires --all)')
      .option('--json', 'Output as JSON (see above)')
      .addHelpText('after', () =>
        commandHelpText(
          ctx,
          [],
          [
            [`bird ${spec.name} --user @steipete -n 50 --json`, `50 of @steipete's ${spec.name} as a JSON array`],
            [
              `bird ${spec.name} --user @steipete --all --max-pages 2 --json`,
              'Two pages as { users, nextCursor }; continue with --cursor',
            ],
          ],
        ),
      )
      .action(async (cmdOpts: UserListCommandOpts) => runUserListCommand(program, ctx, spec, cmdOpts));
  };

  registerUserListCommand({
    name: 'following',
    summary: 'Accounts you (or --user) follow',
    description: 'List the accounts that you (the logged-in account) or --user follow.',
    fetch: (client, userId, count, cursor) => client.getFollowing(userId, count, cursor),
  });

  registerUserListCommand({
    name: 'followers',
    summary: 'Accounts that follow you (or --user)',
    description: 'List the accounts that follow you (the logged-in account) or --user.',
    fetch: (client, userId, count, cursor) => client.getFollowers(userId, count, cursor),
  });

  program
    .command('likes')
    .summary('Posts you liked')
    .description(
      [
        'List the posts you (the logged-in account) liked, newest like first. Login: needed.',
        'Default -n 20. --all reads every page. --json: an array of posts; with --all or --cursor:',
        '{ tweets: [...], nextCursor }. More results: stderr prints the --cursor.',
      ].join('\n'),
    )
    .option('-n, --count <number>', 'Number of likes to return (also with --cursor)', '20')
    .option('--all', 'Read every page (ignores -n)')
    .option('--max-pages <number>', 'Stop after N pages (with --all or --cursor)')
    .option('--cursor <string>', 'Continue from the cursor an earlier run printed (nextCursor in JSON)')
    .option('--json', 'Output as JSON (see above)')
    .option('--json-full', 'Like --json, plus the raw API object of each post in _raw')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(ctx, [], [['bird likes -n 50 --json', 'Your 50 latest likes as a JSON array']]),
    )
    .action(
      async (cmdOpts: {
        count?: string;
        json?: boolean;
        jsonFull?: boolean;
        all?: boolean;
        maxPages?: string;
        cursor?: string;
      }) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
        const pagination = parsePaginationFlags(cmdOpts);
        if (!pagination.ok) {
          console.error(`${ctx.p('err')}${pagination.error}`);
          process.exit(1);
        }
        const { maxPages, usePagination } = pagination;
        const countParsed = parseCountFlag(cmdOpts.count, 20);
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

        if (maxPages !== undefined && !usePagination) {
          console.error(`${ctx.p('err')}--max-pages requires --all or --cursor.`);
          process.exit(1);
        }

        const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
        const includeRaw = cmdOpts.jsonFull ?? false;
        const paginationOptions = { includeRaw, maxPages, cursor: pagination.cursor };
        const result = pagination.unbounded
          ? await client.getAllLikes(paginationOptions)
          : await client.getLikes(count, paginationOptions);

        if (result.success) {
          ctx.printTweetsResult(result, {
            format: resolveTweetOutputFormat(cmdOpts),
            usePagination,
            emptyMessage: 'No liked tweets found.',
            startCursor: pagination.cursor,
          });
        } else {
          console.error(`${ctx.p('err')}Failed to fetch likes: ${result.error}`);
          process.exit(1);
        }
      },
    );

  program
    .command('whoami')
    .summary('The X account your cookies log in as')
    .description(
      [
        'Print the account the X cookies belong to: @handle (name), user ID, and where the cookies came from.',
        'Login: needed. Text only (no --json). Missing cookies: see bird check.',
      ].join('\n'),
    )
    .action(async () => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      if (cookies.source) {
        console.error(`${ctx.l('source')}${cookies.source}`);
      }

      const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
      const result = await client.getCurrentUser();

      const credentialSource = cookies.source ?? 'env/auto-detected cookies';

      if (result.success && result.user) {
        // The display name is written by the account holder and the page data comes from X: no control characters.
        console.log(
          `${ctx.l('user')}@${stripControlChars(result.user.username)} (${stripControlChars(result.user.name)})`,
        );
        console.log(`${ctx.l('userId')}${stripControlChars(result.user.id)}`);
        console.log(`${ctx.l('engine')}graphql`);
        console.log(`${ctx.l('credentials')}${credentialSource}`);
      } else {
        console.error(`${ctx.p('err')}Failed to determine current user: ${result.error ?? 'Unknown error'}`);
        process.exit(1);
      }
    });

  program
    .command('about')
    .summary("A user's account origin (About this account)")
    .description(
      [
        'Print X\'s "About this account" data for a user: country the account is based in, whether creation country and location are accurate, and the source. Login: needed.',
        '--json: { accountBasedIn, createdCountryAccurate, locationAccurate, source, learnMoreUrl } (fields X sent).',
      ].join('\n'),
    )
    .argument('<username>', '@handle or handle')
    .option('--json', 'Output as a JSON object (see above)')
    .addHelpText('after', () => commandHelpText(ctx, [], [['bird about @steipete --json', 'As JSON']]))
    .action(async (username: string, cmdOpts: { json?: boolean }) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const normalizedHandle = normalizeHandle(username);

      if (!normalizedHandle) {
        console.error(`${ctx.p('err')}Invalid username: ${username}`);
        process.exit(1);
      }

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs });
      const result = await client.getUserAboutAccount(normalizedHandle);

      if (result.success && result.aboutProfile) {
        if (cmdOpts.json) {
          console.log(JSON.stringify(result.aboutProfile, null, 2));
        } else {
          for (const line of formatAboutProfile(result.aboutProfile, ctx, normalizedHandle)) {
            console.log(line);
          }
        }
      } else {
        console.error(`${ctx.p('err')}Failed to fetch account information: ${result.error ?? 'Unknown error'}`);
        process.exit(1);
      }
    });
}
