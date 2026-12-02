import type { Command } from 'commander';
import { type CliContext, commandHelpText } from '../cli/shared.js';
import { sanitizeTweetForTerminal, stripControlChars } from '../lib/output.js';
import type { ExploreTab, NewsItem } from '../lib/twitter-client-news.js';
import { TwitterClient } from '../lib/twitter-client.js';

function formatPostCount(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1)}K`;
  }
  return String(count);
}

function sanitizeNewsItemForTerminal(item: NewsItem): NewsItem {
  const strip = (value: string | undefined) => (value === undefined ? undefined : stripControlChars(value));
  return {
    ...item,
    headline: stripControlChars(item.headline),
    category: strip(item.category),
    description: strip(item.description),
    timeAgo: strip(item.timeAgo),
    url: strip(item.url),
    tweets: item.tweets?.map(sanitizeTweetForTerminal),
  };
}

function printNewsItems(
  items: NewsItem[],
  ctx: CliContext,
  opts: { json?: boolean; emptyMessage?: string; tweetLimit?: number } = {},
): void {
  if (opts.json) {
    console.log(JSON.stringify(items, null, 2));
    return;
  }

  if (items.length === 0) {
    console.log(opts.emptyMessage ?? 'No news items found.');
    return;
  }

  // Headlines, descriptions and posts come from X and other people: no terminal control characters.
  for (const item of items.map(sanitizeNewsItemForTerminal)) {
    const categoryLabel = item.category ? `[${item.category}]` : '';
    console.log(`\n${ctx.colors.accent(categoryLabel)} ${ctx.colors.command(item.headline)}`);

    if (item.description) {
      console.log(`  ${ctx.colors.muted(item.description)}`);
    }

    const meta: string[] = [];
    if (item.timeAgo) {
      meta.push(item.timeAgo);
    }
    if (item.postCount) {
      meta.push(`${formatPostCount(item.postCount)} posts`);
    }
    if (meta.length > 0) {
      console.log(`  ${ctx.colors.muted(meta.join(' | '))}`);
    }

    if (item.url) {
      console.log(`  ${ctx.l('url')}${item.url}`);
    }

    // Print related tweets if available
    if (item.tweets && item.tweets.length > 0) {
      console.log(`  ${ctx.colors.section('Related tweets:')}`);
      const tweetLimit = opts.tweetLimit ?? item.tweets.length;
      for (const tweet of item.tweets.slice(0, tweetLimit)) {
        console.log(
          `    @${tweet.author.username}: ${tweet.text.slice(0, 100)}${tweet.text.length > 100 ? '...' : ''}`,
        );
      }
    }

    console.log(ctx.colors.muted('─'.repeat(50)));
  }
}

export function registerNewsCommand(program: Command, ctx: CliContext): void {
  program
    .command('news')
    .alias('trending')
    .summary('News and trending topics from the Explore tabs')
    .description(
      [
        "List news and trending topics from X's Explore page (headlines, not posts). Login: needed.",
        'Default: -n 10 items from the For You, News, Sports and Entertainment tabs, duplicates removed. Tab flags pick tabs and combine.',
        '--json: an array of items (id, headline, category, timeAgo, postCount, description, url; tweets with --with-tweets).',
      ].join('\n'),
    )
    .option('-n, --count <number>', 'Number of items to return', '10')
    .option('--ai-only', 'Show only AI-curated news items')
    .option('--with-tweets', 'Also fetch related tweets for each news item')
    .option('--tweets-per-item <number>', 'Number of tweets to fetch per news item (default: 5)', '5')
    .option('--for-you', 'Fetch only from For You tab')
    .option('--news-only', 'Fetch only from News tab')
    .option('--sports', 'Fetch only from Sports tab')
    .option('--entertainment', 'Fetch only from Entertainment tab')
    .option('--trending-only', 'Fetch only from Trending tab')
    .option('--json', 'Output as a JSON array of items')
    .option('--json-full', 'Like --json, plus the raw API object of each item in _raw')
    .addHelpText('after', () =>
      commandHelpText(
        ctx,
        [],
        [
          ['bird news --ai-only -n 5 --json', '5 AI-curated news items as JSON'],
          ['bird news --sports --with-tweets --tweets-per-item 2', 'Sports items with 2 related posts each'],
        ],
      ),
    )
    .action(
      async (cmdOpts: {
        count?: string;
        aiOnly?: boolean;
        withTweets?: boolean;
        tweetsPerItem?: string;
        forYou?: boolean;
        newsOnly?: boolean;
        sports?: boolean;
        entertainment?: boolean;
        trendingOnly?: boolean;
        json?: boolean;
        jsonFull?: boolean;
      }) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
        const count = Number.parseInt(cmdOpts.count || '10', 10);
        const tweetsPerItem = Number.parseInt(cmdOpts.tweetsPerItem || '5', 10);

        const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

        for (const warning of warnings) {
          console.error(`${ctx.p('warn')}${warning}`);
        }

        if (Number.isNaN(count) || count < 1) {
          console.error(`${ctx.p('err')}--count must be a positive number`);
          process.exit(1);
        }

        if (Number.isNaN(tweetsPerItem) || tweetsPerItem < 1) {
          console.error(`${ctx.p('err')}--tweets-per-item must be a positive number`);
          process.exit(1);
        }

        if (!cookies.authToken || !cookies.ct0) {
          console.error(`${ctx.p('err')}Missing required credentials`);
          process.exit(1);
        }

        // Determine which tabs to fetch from
        const tabs: ExploreTab[] = [];
        if (cmdOpts.forYou) {
          tabs.push('forYou');
        }
        if (cmdOpts.newsOnly) {
          tabs.push('news');
        }
        if (cmdOpts.sports) {
          tabs.push('sports');
        }
        if (cmdOpts.entertainment) {
          tabs.push('entertainment');
        }
        if (cmdOpts.trendingOnly) {
          tabs.push('trending');
        }

        // If no specific tabs selected, use defaults (all tabs except trending)
        const tabsToFetch = tabs.length > 0 ? tabs : undefined;

        const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
        const includeRaw = cmdOpts.jsonFull ?? false;
        const withTweets = cmdOpts.withTweets ?? false;
        const aiOnly = cmdOpts.aiOnly ?? false;

        const result = await client.getNews(count, {
          includeRaw,
          withTweets,
          tweetsPerItem,
          aiOnly,
          tabs: tabsToFetch,
        });

        if (result.success) {
          printNewsItems(result.items, ctx, {
            json: cmdOpts.json || cmdOpts.jsonFull,
            emptyMessage: 'No news items found.',
            tweetLimit: withTweets ? tweetsPerItem : undefined,
          });
        } else {
          console.error(`${ctx.p('err')}Failed to fetch news: ${result.error}`);
          process.exit(1);
        }
      },
    );
}
