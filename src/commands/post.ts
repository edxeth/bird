import type { Command } from 'commander';
import { type CliContext, commandHelpText, type MediaSpec, resolveTweetIdOrExit } from '../cli/shared.js';
import { formatTweetUrlLine } from '../lib/output.js';
import { TwitterClient } from '../lib/twitter-client.js';

async function uploadMediaOrExit(
  client: TwitterClient,
  media: MediaSpec[],
  ctx: CliContext,
): Promise<string[] | undefined> {
  if (media.length === 0) {
    return undefined;
  }

  const uploaded: string[] = [];
  for (const item of media) {
    const res = await client.uploadMedia({ data: item.buffer, mimeType: item.mime, alt: item.alt });
    if (!res.success || !res.mediaId) {
      console.error(`${ctx.p('err')}Media upload failed: ${res.error ?? 'Unknown error'}`);
      process.exit(1);
    }
    uploaded.push(res.mediaId);
  }
  return uploaded;
}

export function registerPostCommands(program: Command, ctx: CliContext): void {
  program
    .command('tweet')
    .summary('Publish a new post')
    .description(
      [
        'Publish a new post as the logged-in account; it is public at once (remove it with bird delete <id> --yes).',
        'Login: needed. X blocks automated posting quickly: see Risk in bird --help.',
        'Attach files with the global options --media <path> (up to 4 images, or 1 video) and --alt <text>.',
        'Prints the URL of the new post on stdout. Failure: error on stderr, exit 1.',
      ].join('\n'),
    )
    .argument('<text>', 'Post text; quote it')
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          ['bird tweet "hello from bird"', 'Post text'],
          ['bird tweet "new logo" --media logo.png --alt "bird logo"', 'Post with an image and alt text'],
        ],
      ),
    )
    .action(async (text: string) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
      let media: MediaSpec[] = [];
      try {
        media = ctx.loadMedia({ media: opts.media ?? [], alts: opts.alt ?? [] });
      } catch (error) {
        console.error(`${ctx.p('err')}${error instanceof Error ? error.message : String(error)}`);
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

      if (cookies.source) {
        console.error(`${ctx.l('source')}${cookies.source}`);
      }

      const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
      const mediaIds = await uploadMediaOrExit(client, media, ctx);
      const result = await client.tweet(text, mediaIds);

      if (result.success) {
        console.log(`${ctx.p('ok')}Tweet posted successfully!`);
        console.log(formatTweetUrlLine(result.tweetId, ctx.getOutput()));
      } else {
        console.error(`${ctx.p('err')}Failed to post tweet: ${result.error}`);
        process.exit(1);
      }
    });

  program
    .command('reply')
    .summary('Reply to a post')
    .description(
      [
        'Publish a reply to a post as the logged-in account. Login: needed.',
        'X blocks automated replies quickly: see Risk in bird --help.',
        'Attach files with the global options --media and --alt, as for tweet.',
        'Prints the URL of the reply on stdout. Failure: error on stderr, exit 1.',
      ].join('\n'),
    )
    .argument('<tweet-id-or-url>', 'Post ID, post URL or t.co link of the post to reply to')
    .argument('<text>', 'Reply text; quote it')
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [['bird reply https://x.com/steipete/status/1234567890123456789 "thanks!"', 'Reply to a post']],
      ),
    )
    .action(async (tweetIdOrUrl: string, text: string) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
      let media: MediaSpec[] = [];
      try {
        media = ctx.loadMedia({ media: opts.media ?? [], alts: opts.alt ?? [] });
      } catch (error) {
        console.error(`${ctx.p('err')}${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
      }
      const tweetId = await resolveTweetIdOrExit(ctx, tweetIdOrUrl, timeoutMs);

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

      console.error(`${ctx.p('info')}Replying to tweet: ${tweetId}`);

      const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
      const mediaIds = await uploadMediaOrExit(client, media, ctx);
      const result = await client.reply(text, tweetId, mediaIds);

      if (result.success) {
        console.log(`${ctx.p('ok')}Reply posted successfully!`);
        console.log(formatTweetUrlLine(result.tweetId, ctx.getOutput()));
      } else {
        console.error(`${ctx.p('err')}Failed to post reply: ${result.error}`);
        process.exit(1);
      }
    });
}
