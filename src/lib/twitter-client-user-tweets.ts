import { normalizeHandle } from './normalize-handle.js';
import { createCursorTrail, parseRunLimits, takePageItems } from './paginate-cursor.js';
import type { AbstractConstructor, Mixin, TwitterClientBase } from './twitter-client-base.js';
import { TWITTER_API_BASE } from './twitter-client-constants.js';
import { buildUserTweetsFeatures } from './twitter-client-features.js';
import type { TwitterClientSearchMethods } from './twitter-client-search.js';
import type { GraphqlTweetResult, SearchResult, TweetData } from './twitter-client-types.js';
import { extractCursorFromInstructions, parseTweetsFromInstructions } from './twitter-client-utils.js';

/** Safety cap on pages per run (20 posts each, so about 2000 posts). Use the returned cursor to read on. */
export const USER_TWEETS_MAX_PAGES = 100;
const USER_TWEETS_PAGE_SIZE = 20;
const SEARCH_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Date bounds with X search operator semantics: `since` is inclusive, `until` is exclusive, both YYYY-MM-DD in UTC. */
export interface UserTweetsDateRange {
  since?: string;
  until?: string;
}

function isSearchDate(value: string): boolean {
  const match = SEARCH_DATE_REGEX.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0–99 to 1900–1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Returns an error message naming the bad value, or null when the range is valid. */
export function userTweetsDateRangeError(
  range: UserTweetsDateRange,
  labels: { since: string; until: string } = { since: 'since', until: 'until' },
): string | null {
  for (const key of ['since', 'until'] as const) {
    const value = range[key];
    if (value !== undefined && !isSearchDate(value)) {
      return `Invalid ${labels[key]} ${JSON.stringify(value)}. Expected a date as YYYY-MM-DD (UTC).`;
    }
  }
  // ISO dates of equal length compare correctly as strings.
  if (range.since !== undefined && range.until !== undefined && range.since >= range.until) {
    return `Invalid date range: ${labels.since} ${range.since} must be before ${labels.until} ${range.until} (${labels.until} is exclusive).`;
  }
  return null;
}

/** Options for user tweets fetch methods */
export interface UserTweetsFetchOptions {
  /** Include raw GraphQL response in `_raw` field */
  includeRaw?: boolean;
}

/** Options for paginated user tweets fetch */
export interface UserTweetsPaginationOptions extends UserTweetsFetchOptions {
  /** Maximum number of pages to fetch (default: 1) */
  maxPages?: number;
  /** Starting cursor for pagination (resume from previous fetch) */
  cursor?: string;
  /** Delay in milliseconds between page fetches (default: 1000) */
  pageDelayMs?: number;
  /**
   * Return every tweet of each fetched page instead of cutting the last page at `limit`;
   * `limit` then only decides when to stop fetching pages, and nextCursor always points after the last page.
   * X often returns more tweets than requested.
   */
  wholePages?: boolean;
}

/** Options for searchUserTweets: date bounds plus pagination. `cursor` must come from a search with the same bounds. */
export interface UserTweetsSearchOptions extends UserTweetsDateRange, UserTweetsFetchOptions {
  /** Maximum number of pages to fetch (default and cap: USER_TWEETS_MAX_PAGES) */
  maxPages?: number;
  /** Starting search cursor (resume from a previous searchUserTweets call) */
  cursor?: string;
  /** Delay in milliseconds between page fetches (default: 1000) */
  pageDelayMs?: number;
}

export interface TwitterClientUserTweetsMethods {
  getUserTweets(userId: string, count?: number, options?: UserTweetsFetchOptions): Promise<SearchResult>;
  /**
   * Profile timeline posts, at most `limit` (unless `wholePages`). When the limit cuts a page, nextCursor fetches that
   * page again, so resuming may repeat posts but skips none; see SearchResult.limitCutPage.
   */
  getUserTweetsPaged(userId: string, limit: number, options?: UserTweetsPaginationOptions): Promise<SearchResult>;
  /**
   * Posts by a user via X search (`from:handle since:... until:...`), newest first.
   * Reaches dates that the profile timeline does not page back to. Search results differ from the
   * profile timeline: replies are included, reposts are not. Returns at most `limit` posts; like getUserTweetsPaged,
   * a cut page is fetched again on resume (see SearchResult.limitCutPage).
   */
  searchUserTweets(username: string, limit: number, options?: UserTweetsSearchOptions): Promise<SearchResult>;
}

export function withUserTweets<TBase extends AbstractConstructor<TwitterClientBase>>(
  Base: TBase,
): Mixin<TBase, TwitterClientUserTweetsMethods> {
  abstract class TwitterClientUserTweets extends Base {
    // biome-ignore lint/complexity/noUselessConstructor lint/suspicious/noExplicitAny: TS mixin constructor requirement.
    constructor(...args: any[]) {
      super(...args);
    }

    private async getUserTweetsQueryIds(): Promise<string[]> {
      const primary = await this.getQueryId('UserTweets');
      // Fallback query ID observed from web client
      return Array.from(new Set([primary, 'Wms1GvIiHXAPBaCr9KblaA']));
    }

    /**
     * Get tweets from a user's profile timeline (single page).
     */
    async getUserTweets(userId: string, count = 20, options: UserTweetsFetchOptions = {}): Promise<SearchResult> {
      return this.getUserTweetsPaged(userId, count, options);
    }

    /**
     * Get tweets from a user's profile timeline with pagination support.
     */
    async getUserTweetsPaged(
      userId: string,
      limit: number,
      options: UserTweetsPaginationOptions = {},
    ): Promise<SearchResult> {
      const { includeRaw = false, maxPages, pageDelayMs = 1000, wholePages = false } = options;
      const limits = parseRunLimits(limit, maxPages, { limit: 'limit', maxPages: 'maxPages' });
      if (!limits.ok) {
        return { success: false, error: limits.error };
      }
      const features = buildUserTweetsFeatures();
      const pageSize = USER_TWEETS_PAGE_SIZE;
      const seen = new Set<string>();
      const tweets: TweetData[] = [];
      let cursor: string | undefined = options.cursor;
      const trail = createCursorTrail(cursor);
      let nextCursor: string | undefined;
      let pagesFetched = 0;
      const computedMaxPages = Math.max(1, Math.ceil(limit / pageSize));
      const effectiveMaxPages = Math.min(USER_TWEETS_MAX_PAGES, maxPages ?? computedMaxPages);

      const fetchPage = async (pageCount: number, pageCursor?: string) => {
        let lastError: string | undefined;
        let had404 = false;
        const queryIds = await this.getUserTweetsQueryIds();

        const variables = {
          userId,
          count: pageCount,
          includePromotedContent: false, // Filter out ads
          withQuickPromoteEligibilityTweetFields: true,
          withVoice: true,
          ...(pageCursor ? { cursor: pageCursor } : {}),
        };

        const fieldToggles = {
          withArticlePlainText: false,
        };

        const params = new URLSearchParams({
          variables: JSON.stringify(variables),
          features: JSON.stringify(features),
          fieldToggles: JSON.stringify(fieldToggles),
        });

        for (const queryId of queryIds) {
          const url = `${TWITTER_API_BASE}/${queryId}/UserTweets?${params.toString()}`;

          try {
            const response = await this.fetchWithTimeout(url, {
              method: 'GET',
              headers: this.getHeaders(),
            });

            if (response.status === 404) {
              had404 = true;
              lastError = `HTTP ${response.status}`;
              continue;
            }

            if (!response.ok) {
              const text = await response.text();
              return { success: false as const, error: `HTTP ${response.status}: ${text.slice(0, 200)}`, had404 };
            }

            const data = (await response.json()) as {
              data?: {
                user?: {
                  result?: {
                    timeline?: {
                      timeline?: {
                        instructions?: Array<{
                          type?: string;
                          entries?: Array<{
                            content?: {
                              itemContent?: {
                                tweet_results?: {
                                  result?: GraphqlTweetResult;
                                };
                              };
                              item?: {
                                itemContent?: {
                                  tweet_results?: {
                                    result?: GraphqlTweetResult;
                                  };
                                };
                              };
                              items?: Array<{
                                item?: {
                                  itemContent?: {
                                    tweet_results?: {
                                      result?: GraphqlTweetResult;
                                    };
                                  };
                                };
                                itemContent?: {
                                  tweet_results?: {
                                    result?: GraphqlTweetResult;
                                  };
                                };
                                content?: {
                                  itemContent?: {
                                    tweet_results?: {
                                      result?: GraphqlTweetResult;
                                    };
                                  };
                                };
                              }>;
                              cursorType?: string;
                              value?: string;
                            };
                          }>;
                        }>;
                      };
                    };
                  };
                };
              };
              errors?: Array<{ message: string }>;
            };

            if (data.errors && data.errors.length > 0) {
              // Check for common errors
              const errorMsg = data.errors.map((e) => e.message).join(', ');
              if (errorMsg.includes('User has been suspended') || errorMsg.includes('User not found')) {
                return { success: false as const, error: errorMsg, had404 };
              }
              // Some errors are non-fatal if we got data
              if (!data.data?.user?.result?.timeline?.timeline?.instructions) {
                return { success: false as const, error: errorMsg, had404 };
              }
            }

            const instructions = data.data?.user?.result?.timeline?.timeline?.instructions;
            const pageTweets = parseTweetsFromInstructions(instructions, { quoteDepth: this.quoteDepth, includeRaw });
            const pageCursorValue = extractCursorFromInstructions(instructions);

            return { success: true as const, tweets: pageTweets, cursor: pageCursorValue, had404 };
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
        }

        return { success: false as const, error: lastError ?? 'Unknown error fetching user tweets', had404 };
      };

      const fetchWithRefresh = async (pageCount: number, pageCursor?: string) => {
        const firstAttempt = await fetchPage(pageCount, pageCursor);
        if (firstAttempt.success) {
          return firstAttempt;
        }
        if (firstAttempt.had404) {
          await this.refreshQueryIds();
          const secondAttempt = await fetchPage(pageCount, pageCursor);
          if (secondAttempt.success) {
            return secondAttempt;
          }
          return { success: false as const, error: secondAttempt.error };
        }
        return { success: false as const, error: firstAttempt.error };
      };

      while (tweets.length < limit) {
        // Add delay between pages (but not before the first page)
        if (pagesFetched > 0 && pageDelayMs > 0) {
          await this.sleep(pageDelayMs);
        }

        const remaining = limit - tweets.length;
        const pageCount = Math.min(pageSize, remaining);
        const page = await fetchWithRefresh(pageCount, cursor);
        if (!page.success) {
          return { success: false, error: page.error };
        }
        pagesFetched += 1;

        const { added, cut } = takePageItems(
          page.tweets,
          tweets,
          seen,
          wholePages ? Number.POSITIVE_INFINITY : limit,
          (tweet) => tweet.id,
        );
        if (cut) {
          // Resume from the cursor that fetched this page; none when it was the first page from the start.
          return { success: true, tweets, nextCursor: cursor, limitCutPage: true };
        }

        const step = trail.advance(page.cursor, added);
        if (step.done) {
          nextCursor = undefined;
          break;
        }
        nextCursor = step.cursor;
        if (step.stalled || pagesFetched >= effectiveMaxPages) {
          break;
        }
        cursor = step.cursor;
      }

      return { success: true, tweets, nextCursor };
    }

    async searchUserTweets(
      username: string,
      limit: number,
      options: UserTweetsSearchOptions = {},
    ): Promise<SearchResult> {
      const limits = parseRunLimits(limit, options.maxPages, { limit: 'limit', maxPages: 'maxPages' });
      if (!limits.ok) {
        return { success: false, error: limits.error };
      }
      const handle = normalizeHandle(username);
      if (!handle) {
        return { success: false, error: `Invalid username: ${username}` };
      }
      const rangeError = userTweetsDateRangeError(options);
      if (rangeError) {
        return { success: false, error: rangeError };
      }
      // The search mixin is applied to TwitterClient; the mixin types do not carry it here.
      const search = (this as unknown as Partial<TwitterClientSearchMethods>).getAllSearchResults;
      if (typeof search !== 'function') {
        return { success: false, error: 'searchUserTweets needs a client with search support' };
      }

      const { includeRaw = false, maxPages, pageDelayMs = 1000, since, until } = options;
      const query = [`from:${handle}`, since ? `since:${since}` : '', until ? `until:${until}` : '']
        .filter(Boolean)
        .join(' ');
      // Search pages often hold fewer than 20 posts, so read on until `limit` instead of a page count derived from it.
      const effectiveMaxPages = Math.min(USER_TWEETS_MAX_PAGES, maxPages ?? USER_TWEETS_MAX_PAGES);
      const seen = new Set<string>();
      const tweets: TweetData[] = [];
      let cursor = options.cursor;
      const trail = createCursorTrail(cursor);
      let nextCursor: string | undefined;
      let pagesFetched = 0;

      while (tweets.length < limit) {
        if (pagesFetched > 0 && pageDelayMs > 0) {
          await this.sleep(pageDelayMs);
        }
        // One page per call, so the delay above runs between pages.
        const page = await search.call(this, query, { includeRaw, maxPages: 1, cursor });
        if (!page.success) {
          return { success: false, error: page.error };
        }
        pagesFetched += 1;

        const { added, cut } = takePageItems(page.tweets ?? [], tweets, seen, limit, (tweet) => tweet.id);
        if (cut) {
          // Resume from the cursor that fetched this page; none when it was the first page from the start.
          return { success: true, tweets, nextCursor: cursor, limitCutPage: true };
        }

        const step = trail.advance(page.nextCursor, added);
        if (step.done) {
          nextCursor = undefined;
          break;
        }
        nextCursor = step.cursor;
        if (step.stalled || pagesFetched >= effectiveMaxPages) {
          break;
        }
        cursor = step.cursor;
      }

      return { success: true, tweets, nextCursor };
    }
  }

  return TwitterClientUserTweets;
}
