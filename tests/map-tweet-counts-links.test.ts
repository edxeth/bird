import { describe, expect, it } from 'vitest';
import { formatStatsLine, formatTweetsMarkdown } from '../src/lib/output.js';
import type { GraphqlTweetResult, TweetData } from '../src/lib/twitter-client-types.js';
import { mapTweetResult } from '../src/lib/twitter-client-utils.js';

// Shapes follow a real TweetDetail result (bird read 2126342689159344501 / 2126342727529074950 --json-full, 2026-12-02):
// views.count is a string, legacy.quote_count a number, legacy.entities.urls maps each t.co link to expanded_url.
const author = {
  core: { user_results: { result: { rest_id: 'u1', legacy: { screen_name: 'alice', name: 'Alice' } } } },
};

const PLAIN = { plain: true, emoji: false, color: false, hyperlinks: false };
const TEXT = { plain: false, emoji: false, color: false, hyperlinks: false };
const EMOJI = { plain: false, emoji: true, color: false, hyperlinks: false };

describe('mapTweetResult view and quote counts', () => {
  // Requirement: viewCount and quoteCount on every post from the cookies backend.
  it('reads views.count (a string) and legacy.quote_count', () => {
    const result: GraphqlTweetResult = {
      rest_id: '1',
      views: { count: '114169', state: 'EnabledWithCount' },
      legacy: { full_text: 'hi', quote_count: 18, favorite_count: 5 },
      ...author,
    };
    const mapped = mapTweetResult(result, 0);
    expect(mapped?.viewCount).toBe(114169);
    expect(mapped?.quoteCount).toBe(18);
  });

  // A post without a view count (older posts, state "Enabled" without count) has an unknown count, not zero.
  it('leaves viewCount undefined when X sends no numeric count', () => {
    for (const views of [undefined, { state: 'Enabled' }, { count: 'n/a' }, { count: '' }]) {
      const mapped = mapTweetResult({ rest_id: '1', views, legacy: { full_text: 'hi' }, ...author }, 0);
      expect(mapped?.viewCount).toBeUndefined();
    }
  });
});

describe('mapTweetResult t.co link expansion', () => {
  // Requirement: t.co links in post text become their destination; media t.co links stay as they were.
  it('replaces t.co links from legacy.entities.urls and keeps the media link', () => {
    const result: GraphqlTweetResult = {
      rest_id: '1',
      legacy: {
        full_text: 'see https://t.co/YhfXRZuazN and https://t.co/abc https://t.co/QJOzhr05dn',
        entities: {
          urls: [
            { url: 'https://t.co/YhfXRZuazN', expanded_url: 'https://github.com/SamuelZ12/research-sources' },
            { url: 'https://t.co/abc', expanded_url: 'https://example.com/a?b=1' },
          ],
          media: [{ url: 'https://t.co/QJOzhr05dn', type: 'video', media_url_https: 'https://pbs.twimg.com/x.jpg' }],
        },
      },
      ...author,
    };
    expect(mapTweetResult(result, 0)?.text).toBe(
      'see https://github.com/SamuelZ12/research-sources and https://example.com/a?b=1 https://t.co/QJOzhr05dn',
    );
  });

  // A t.co code that is a prefix of another must not rewrite the longer link.
  it('does not rewrite a longer t.co link that starts with a shorter one', () => {
    const result: GraphqlTweetResult = {
      rest_id: '1',
      legacy: {
        full_text: 'https://t.co/abcd https://t.co/abc',
        entities: { urls: [{ url: 'https://t.co/abc', expanded_url: 'https://example.com/' }] },
      },
      ...author,
    };
    expect(mapTweetResult(result, 0)?.text).toBe('https://t.co/abcd https://example.com/');
  });

  it('expands links in long posts from note_tweet entity_set.urls', () => {
    const result: GraphqlTweetResult = {
      rest_id: '1',
      legacy: { full_text: 'short https://t.co/s', entities: { urls: [] } },
      note_tweet: {
        note_tweet_results: {
          result: {
            text: 'long text https://t.co/n',
            entity_set: { urls: [{ url: 'https://t.co/n', expanded_url: 'https://example.org/long' }] },
          },
        },
      },
      ...author,
    };
    expect(mapTweetResult(result, 0)?.text).toBe('long text https://example.org/long');
  });

  it('expands links in quoted posts', () => {
    const result: GraphqlTweetResult = {
      rest_id: '1',
      legacy: { full_text: 'quote' },
      quoted_status_result: {
        result: {
          rest_id: '2',
          legacy: {
            full_text: 'inner https://t.co/q',
            entities: { urls: [{ url: 'https://t.co/q', expanded_url: 'https://example.net/' }] },
          },
          ...author,
        },
      },
      ...author,
    };
    expect(mapTweetResult(result, 1)?.quotedTweet?.text).toBe('inner https://example.net/');
  });
});

describe('view and quote counts in output', () => {
  // Requirement: the plain stats line shows quotes and views next to the other counts.
  it('adds quotes and views to the stats line when known', () => {
    const stats = { likeCount: 1, retweetCount: 2, replyCount: 3, quoteCount: 4, viewCount: 5000 };
    expect(formatStatsLine(stats, PLAIN)).toBe('likes: 1  retweets: 2  replies: 3  quotes: 4  views: 5000');
    expect(formatStatsLine(stats, TEXT)).toBe('Likes 1  Retweets 2  Replies 3  Quotes 4  Views 5000');
    expect(formatStatsLine(stats, EMOJI)).toBe('❤️ 1  🔁 2  💬 3  💭 4  📊 5000');
  });

  it('leaves unknown quotes and views out of the stats line', () => {
    expect(formatStatsLine({ likeCount: 1, quoteCount: 0 }, PLAIN)).toBe(
      'likes: 1  retweets: 0  replies: 0  quotes: 0',
    );
  });

  const tweet: TweetData = {
    id: '9',
    text: 'hello',
    author: { username: 'alice', name: 'Alice' },
    likeCount: 1,
    retweetCount: 2,
    replyCount: 3,
    quoteCount: 4,
    viewCount: 5000,
  };

  it('shows quotes and views in Markdown', () => {
    expect(formatTweetsMarkdown([tweet])).toContain('- Likes: 1 · Retweets: 2 · Replies: 3 · Quotes: 4 · Views: 5000');
  });

  it('writes quotes and views to the Obsidian frontmatter', () => {
    const doc = formatTweetsMarkdown([tweet], { obsidian: true });
    expect(doc).toContain('\nquotes: 4\n');
    expect(doc).toContain('\nviews: 5000\n');
  });
});
