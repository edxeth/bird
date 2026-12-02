import type { Command } from 'commander';
import { type CliContext, commandHelpText, markdownOption, obsidianOption } from '../cli/shared.js';
import { resolveTweetOutputFormat } from '../lib/output.js';
import { TwitterClient } from '../lib/twitter-client.js';

export function registerHomeCommand(program: Command, ctx: CliContext): void {
  program
    .command('home')
    .summary('Your home feed (For You, or --following)')
    .description(
      [
        'List the posts of your home feed: "For You", or "Following" (chronological) with --following.',
        'Login: needed. Default -n 20. No paging. --json: an array of posts.',
      ].join('\n'),
    )
    .option('-n, --count <number>', 'Number of posts to return', '20')
    .option('--following', 'The "Following" feed (chronological) instead of "For You"')
    .option('--json', 'Output as a JSON array of posts')
    .option('--json-full', 'Like --json, plus the raw API object of each post in _raw')
    .addOption(markdownOption())
    .addOption(obsidianOption())
    .addHelpText('after', () =>
      commandHelpText(ctx, [], [['bird home --following -n 30 --json', '30 newest posts from accounts you follow']]),
    )
    .action(async (cmdOpts: { count?: string; following?: boolean; json?: boolean; jsonFull?: boolean }) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const count = Number.parseInt(cmdOpts.count || '20', 10);

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      if (!Number.isFinite(count) || count <= 0) {
        console.error(`${ctx.p('err')}Invalid --count. Expected a positive integer.`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs });
      const includeRaw = cmdOpts.jsonFull ?? false;

      const result = cmdOpts.following
        ? await client.getHomeLatestTimeline(count, { includeRaw })
        : await client.getHomeTimeline(count, { includeRaw });

      if (result.success) {
        const feedType = cmdOpts.following ? 'Following' : 'For You';
        const emptyMessage = `No tweets found in ${feedType} timeline.`;
        ctx.printTweets(result.tweets, { format: resolveTweetOutputFormat(cmdOpts), emptyMessage });
      } else {
        console.error(`${ctx.p('err')}Failed to fetch home timeline: ${result.error}`);
        process.exit(1);
      }
    });
}
