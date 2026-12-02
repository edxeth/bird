import type { Command } from 'commander';
import { type CliContext, commandHelpText } from '../cli/shared.js';
import { TwitterClient } from '../lib/twitter-client.js';

export function registerUnbookmarkCommand(program: Command, ctx: CliContext): void {
  program
    .command('unbookmark')
    .summary('Remove posts from your bookmarks')
    .description(
      [
        'Remove one or more posts from your bookmarks. Login: needed. See Risk in bird --help.',
        'Prints one line per post; exit 1 when any post failed (the others are still removed).',
      ].join('\n'),
    )
    .argument('<tweet-id-or-url...>', 'Post IDs, post URLs or t.co links')
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          [
            'bird unbookmark 1234567890123456789 https://x.com/steipete/status/1234567890123456780',
            'Remove two bookmarks',
          ],
        ],
      ),
    )
    .action(async (tweetIdOrUrls: string[]) => {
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
      let failures = 0;

      for (const input of tweetIdOrUrls) {
        let tweetId: string;
        try {
          tweetId = await ctx.resolveTweetId(input, { timeoutMs });
        } catch (error) {
          failures += 1;
          console.error(`${ctx.p('err')}${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        const result = await client.unbookmark(tweetId);
        if (result.success) {
          console.log(`${ctx.p('ok')}Removed bookmark for ${tweetId}`);
        } else {
          failures += 1;
          console.error(`${ctx.p('err')}Failed to remove bookmark for ${tweetId}: ${result.error}`);
        }
      }

      if (failures > 0) {
        process.exit(1);
      }
    });
}
