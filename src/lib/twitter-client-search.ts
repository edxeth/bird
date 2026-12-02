import { ALL_ITEMS, createCursorTrail, type ItemLimit, parseRunLimits, takePageItems } from './paginate-cursor.js';
import type { AbstractConstructor, Mixin, TwitterClientBase } from './twitter-client-base.js';
import { TWITTER_API_BASE } from './twitter-client-constants.js';
import { buildSearchFeatures } from './twitter-client-features.js';
import type { SearchResult, SearchUsersResult, TweetData, TwitterUser } from './twitter-client-types.js';
import {
  extractCursorFromInstructions,
  parseTweetsFromInstructions,
  parseUsersFromInstructions,
} from './twitter-client-utils.js';

const RAW_QUERY_MISSING_REGEX = /must be defined/i;

/**
 * Search result types, named after the X web search tabs (Top, Latest, People, Media).
 * `photos`/`videos` narrow the Media tab. `people` returns user profiles, the rest tweets.
 */
export const SEARCH_RESULT_TYPES = ['top', 'latest', 'people', 'media', 'photos', 'videos'] as const;
export type SearchResultType = (typeof SEARCH_RESULT_TYPES)[number];
/** Search result types that return tweets */
export type SearchTweetType = Exclude<SearchResultType, 'people'>;

/**
 * GraphQL SearchTimeline `product` per result type, as the X web client sends it per tab.
 * The web client has no Photos/Videos tab (the 2023 `Photos`/`Videos` products are not confirmed to work),
 * so those use the Media tab narrowed with X's `filter:images` / `filter:videos` search operators.
 */
const SEARCH_PRODUCTS: Record<SearchResultType, { product: string; queryFilter?: string }> = {
  top: { product: 'Top' },
  latest: { product: 'Latest' },
  people: { product: 'People' },
  media: { product: 'Media' },
  photos: { product: 'Media', queryFilter: 'filter:images' },
  videos: { product: 'Media', queryFilter: 'filter:videos' },
};

function searchRequestFor(query: string, type: SearchResultType): { rawQuery: string; product: string } {
  const entry = SEARCH_PRODUCTS[type];
  if (!entry) {
    throw new Error(`Unknown search type "${String(type)}". Expected one of: ${SEARCH_RESULT_TYPES.join(', ')}.`);
  }
  const { product, queryFilter } = entry;
  return { rawQuery: queryFilter ? `${query} ${queryFilter}` : query, product };
}

/** Options for search methods */
export interface SearchFetchOptions {
  /** Include raw GraphQL response in `_raw` field */
  includeRaw?: boolean;
  /** Which tweet results to return (default: `latest`) */
  type?: SearchTweetType;
}

/** Options for paged search methods */
export interface SearchPaginationOptions extends SearchFetchOptions {
  /** Stop after this many pages (a positive integer) */
  maxPages?: number;
  /** Starting cursor for pagination (resume from previous fetch) */
  cursor?: string;
}

/** Options for paged people search */
export interface SearchUsersPaginationOptions {
  /** Stop after this many pages (a positive integer) */
  maxPages?: number;
  /** Starting cursor for pagination (resume from previous fetch) */
  cursor?: string;
}

export interface TwitterClientSearchMethods {
  /**
   * At most `count` results (a positive integer), from `options.cursor` when given; when `count` cuts a page,
   * nextCursor fetches it again (see SearchResult.limitCutPage).
   */
  search(query: string, count?: number, options?: SearchPaginationOptions): Promise<SearchResult>;
  getAllSearchResults(query: string, options?: SearchPaginationOptions): Promise<SearchResult>;
  /** Search for user profiles (the "People" tab): at most `count`, from `options.cursor` when given */
  searchUsers(query: string, count?: number, options?: SearchUsersPaginationOptions): Promise<SearchUsersResult>;
  getAllSearchUsers(query: string, options?: SearchUsersPaginationOptions): Promise<SearchUsersResult>;
}

type SearchInstruction = {
  type?: string;
  entries?: Array<{ content?: unknown }>;
  entry?: { content?: unknown };
  moduleItems?: Array<{ entryId?: string; item?: unknown }>;
};

type PagedItems<T> =
  | { success: true; items: T[]; nextCursor?: string; limitCutPage?: boolean }
  | { success: false; error: string };

/**
 * Bring later-page instruction shapes into the `entries` shape the shared parsers read:
 * - `TimelineAddToModule.moduleItems` (photos/videos grid pages) become one module entry with those items;
 * - `TimelineReplaceEntry.entry` (cursor replacements on later pages) becomes a one-entry list.
 */
function normalizeSearchInstructions(instructions: SearchInstruction[] | undefined): Array<{
  entries?: Array<{ content?: unknown }>;
}> {
  return (instructions ?? []).map((instruction) => {
    if (instruction.entries) {
      return instruction;
    }
    if (instruction.moduleItems) {
      return { entries: [{ content: { items: instruction.moduleItems } }] };
    }
    if (instruction.entry) {
      return { entries: [instruction.entry] };
    }
    return instruction;
  });
}

function isQueryIdMismatch(payload: string): boolean {
  try {
    const parsed = JSON.parse(payload) as {
      errors?: Array<{ message?: string; path?: string[]; extensions?: { code?: string } }>;
    };
    return (
      parsed.errors?.some((error) => {
        if (error?.extensions?.code === 'GRAPHQL_VALIDATION_FAILED') {
          return true;
        }
        if (error?.path?.includes('rawQuery') && RAW_QUERY_MISSING_REGEX.test(error.message ?? '')) {
          return true;
        }
        return false;
      }) ?? false
    );
  } catch {
    return false;
  }
}

export function withSearch<TBase extends AbstractConstructor<TwitterClientBase>>(
  Base: TBase,
): Mixin<TBase, TwitterClientSearchMethods> {
  abstract class TwitterClientSearch extends Base {
    // biome-ignore lint/complexity/noUselessConstructor lint/suspicious/noExplicitAny: TS mixin constructor requirement.
    constructor(...args: any[]) {
      super(...args);
    }

    /**
     * Search for tweets matching a query
     */
    async search(query: string, count = 20, options: SearchPaginationOptions = {}): Promise<SearchResult> {
      return this.searchTweetsPaged(query, count, options);
    }

    /**
     * Get all search results (paged)
     */
    async getAllSearchResults(query: string, options?: SearchPaginationOptions): Promise<SearchResult> {
      return this.searchTweetsPaged(query, ALL_ITEMS, options);
    }

    /**
     * Search for user profiles matching a query (the "People" tab)
     */
    async searchUsers(
      query: string,
      count = 20,
      options: SearchUsersPaginationOptions = {},
    ): Promise<SearchUsersResult> {
      return this.searchUsersPaged(query, count, options);
    }

    /**
     * Get all people search results (paged)
     */
    async getAllSearchUsers(query: string, options: SearchUsersPaginationOptions = {}): Promise<SearchUsersResult> {
      return this.searchUsersPaged(query, ALL_ITEMS, options);
    }

    private async searchTweetsPaged(
      query: string,
      limit: ItemLimit,
      options: SearchPaginationOptions = {},
    ): Promise<SearchResult> {
      const { includeRaw = false, type = 'latest', maxPages, cursor } = options;
      const result = await this.searchTimelinePaged<TweetData>(searchRequestFor(query, type), limit, {
        maxPages,
        cursor,
        parseItems: (instructions) =>
          parseTweetsFromInstructions(instructions as Parameters<typeof parseTweetsFromInstructions>[0], {
            quoteDepth: this.quoteDepth,
            includeRaw,
          }),
      });
      if (!result.success) {
        return result;
      }
      return { success: true, tweets: result.items, nextCursor: result.nextCursor, limitCutPage: result.limitCutPage };
    }

    private async searchUsersPaged(
      query: string,
      limit: ItemLimit,
      options: SearchUsersPaginationOptions,
    ): Promise<SearchUsersResult> {
      const result = await this.searchTimelinePaged<TwitterUser>(searchRequestFor(query, 'people'), limit, {
        ...options,
        parseItems: (instructions) => parseUsersFromInstructions(instructions),
      });
      if (!result.success) {
        return result;
      }
      return { success: true, users: result.items, nextCursor: result.nextCursor, limitCutPage: result.limitCutPage };
    }

    private async searchTimelinePaged<T extends { id: string }>(
      request: { rawQuery: string; product: string },
      itemLimit: ItemLimit,
      options: {
        maxPages?: number;
        cursor?: string;
        parseItems: (instructions: Array<{ entries?: Array<{ content?: unknown }> }>) => T[];
      },
    ): Promise<PagedItems<T>> {
      const features = buildSearchFeatures();
      const pageSize = 20;
      const seen = new Set<string>();
      const items: T[] = [];
      let cursor: string | undefined = options.cursor;
      let nextCursor: string | undefined;
      let pagesFetched = 0;
      const { maxPages, parseItems } = options;
      const limits = parseRunLimits(itemLimit, maxPages);
      if (!limits.ok) {
        return { success: false, error: limits.error };
      }
      const { limit } = limits;
      const trail = createCursorTrail(cursor);

      const fetchPage = async (pageCount: number, pageCursor?: string) => {
        let lastError: string | undefined;
        let had404 = false;
        const queryIds = await this.getSearchTimelineQueryIds();

        for (const queryId of queryIds) {
          const variables = {
            rawQuery: request.rawQuery,
            count: pageCount,
            querySource: 'typed_query',
            product: request.product,
            ...(pageCursor ? { cursor: pageCursor } : {}),
          };

          const params = new URLSearchParams({
            variables: JSON.stringify(variables),
          });

          const url = `${TWITTER_API_BASE}/${queryId}/SearchTimeline?${params.toString()}`;

          try {
            const response = await this.fetchWithTimeout(url, {
              method: 'POST',
              headers: this.getHeaders(),
              body: JSON.stringify({ features, queryId }),
            });

            if (response.status === 404) {
              had404 = true;
              lastError = `HTTP ${response.status}`;
              continue;
            }

            if (!response.ok) {
              const text = await response.text();
              const shouldRefreshQueryIds =
                (response.status === 400 || response.status === 422) && isQueryIdMismatch(text);
              return {
                success: false as const,
                error: `HTTP ${response.status}: ${text.slice(0, 200)}`,
                had404: had404 || shouldRefreshQueryIds,
              };
            }

            const data = (await response.json()) as {
              data?: {
                search_by_raw_query?: {
                  search_timeline?: {
                    timeline?: {
                      instructions?: SearchInstruction[];
                    };
                  };
                };
              };
              errors?: Array<{ message: string; extensions?: { code?: string } }>;
            };

            if (data.errors && data.errors.length > 0) {
              const shouldRefreshQueryIds = data.errors.some(
                (error) => error?.extensions?.code === 'GRAPHQL_VALIDATION_FAILED',
              );
              return {
                success: false as const,
                error: data.errors.map((e) => e.message).join(', '),
                had404: had404 || shouldRefreshQueryIds,
              };
            }

            const instructions = normalizeSearchInstructions(
              data.data?.search_by_raw_query?.search_timeline?.timeline?.instructions,
            );
            const pageItems = parseItems(instructions);
            const nextCursor = extractCursorFromInstructions(instructions);

            return { success: true as const, items: pageItems, cursor: nextCursor, had404 };
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
        }

        return { success: false as const, error: lastError ?? 'Unknown error fetching search results', had404 };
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

      while (items.length < limit) {
        const pageCount = Math.min(pageSize, limit - items.length);
        const page = await fetchWithRefresh(pageCount, cursor);
        if (!page.success) {
          return { success: false, error: page.error };
        }
        pagesFetched += 1;

        const { added, cut } = takePageItems(page.items, items, seen, limit, (item) => item.id);
        if (cut) {
          // Resume from the cursor that fetched this page; none when it was the first page from the start.
          return { success: true, items, nextCursor: cursor, limitCutPage: true };
        }

        const step = trail.advance(page.cursor, added);
        if (step.done) {
          nextCursor = undefined;
          break;
        }
        nextCursor = step.cursor;
        if (step.stalled || (maxPages !== undefined && pagesFetched >= maxPages)) {
          break;
        }
        cursor = step.cursor;
      }

      return { success: true, items, nextCursor };
    }
  }

  return TwitterClientSearch;
}
