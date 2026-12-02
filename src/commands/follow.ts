import type { Command } from 'commander';
import { type CliContext, commandHelpText } from '../cli/shared.js';
import { normalizeHandle } from '../lib/normalize-handle.js';
import { stripControlChars } from '../lib/output.js';
import { TwitterClient } from '../lib/twitter-client.js';

const ONLY_DIGITS_REGEX = /^\d+$/;

async function resolveUserId(
  client: TwitterClient,
  usernameOrId: string,
  ctx: CliContext,
): Promise<{ userId: string; username?: string } | null> {
  const raw = usernameOrId.trim();
  // Digits only are a user ID, as the help says; a name of digits only is written with @.
  if (ONLY_DIGITS_REGEX.test(raw)) {
    return { userId: raw };
  }

  // Otherwise, treat as username and look up
  const handle = normalizeHandle(raw);
  if (handle) {
    const lookup = await client.getUserIdByUsername(handle);
    if (lookup.success && lookup.userId) {
      // The handle comes from X's response and is printed: no terminal control characters.
      return {
        userId: lookup.userId,
        username: lookup.username === undefined ? undefined : stripControlChars(lookup.username),
      };
    }
    console.error(`${ctx.p('err')}Failed to find user @${handle}: ${lookup.error ?? 'Unknown error'}`);
    return null;
  }

  console.error(`${ctx.p('err')}Invalid username: ${usernameOrId}`);
  return null;
}

export function registerFollowCommands(program: Command, ctx: CliContext): void {
  program
    .command('follow')
    .summary('Follow an account')
    .description(
      [
        'Follow an account as the logged-in account. Login: needed. X limits automated follows: see Risk in bird --help.',
        'Prints "Now following @handle". Failure: error on stderr, exit 1.',
      ].join('\n'),
    )
    .argument(
      '<username-or-id>',
      '@handle, handle or user ID (digits alone are a user ID; write @ for a user name of digits only)',
    )
    .addHelpText('after', () => commandHelpText(ctx, [], [['bird follow @steipete', 'Follow @steipete']]))
    .action(async (usernameOrId: string) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs });

      const resolved = await resolveUserId(client, usernameOrId, ctx);
      if (!resolved) {
        process.exit(1);
      }

      const { userId, username } = resolved;
      const displayName = username ? `@${username}` : userId;

      const result = await client.follow(userId);
      if (result.success) {
        const finalName = result.username ? `@${stripControlChars(result.username)}` : displayName;
        console.log(`${ctx.p('ok')}Now following ${finalName}`);
      } else {
        console.error(`${ctx.p('err')}Failed to follow ${displayName}: ${result.error}`);
        process.exit(1);
      }
    });

  program
    .command('unfollow')
    .summary('Unfollow an account')
    .description(
      [
        'Unfollow an account as the logged-in account. Login: needed. See Risk in bird --help.',
        'Prints "Unfollowed @handle". Failure: error on stderr, exit 1.',
      ].join('\n'),
    )
    .argument(
      '<username-or-id>',
      '@handle, handle or user ID (digits alone are a user ID; write @ for a user name of digits only)',
    )
    .addHelpText('after', () => commandHelpText(ctx, [], [['bird unfollow @steipete', 'Unfollow @steipete']]))
    .action(async (usernameOrId: string) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs });

      const resolved = await resolveUserId(client, usernameOrId, ctx);
      if (!resolved) {
        process.exit(1);
      }

      const { userId, username } = resolved;
      const displayName = username ? `@${username}` : userId;

      const result = await client.unfollow(userId);
      if (result.success) {
        const finalName = result.username ? `@${stripControlChars(result.username)}` : displayName;
        console.log(`${ctx.p('ok')}Unfollowed ${finalName}`);
      } else {
        console.error(`${ctx.p('err')}Failed to unfollow ${displayName}: ${result.error}`);
        process.exit(1);
      }
    });
}
