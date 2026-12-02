/**
 * Read-only client for the public FxTwitter API (https://api.fxtwitter.com), which serves public posts without an X
 * login. It sends no cookies and no personal data, only a bird User-Agent (FxTwitter answers 401 without one).
 * Results have the shapes of TwitterClient's, so the CLI prints them through the same code.
 */
import { type FxRawPost, type FxTweetData, asRecord, mapFxPost } from './fxtwitter-post.js';
import { normalizeHandle } from './normalize-handle.js';
import { createCursorTrail, paginateCursor, parseRunLimits, takePageItems } from './paginate-cursor.js';
import type { GetTweetResult, SearchResult } from './twitter-client-types.js';
import type { UserLookupResult } from './twitter-client-user-lookup.js';
import { USER_TWEETS_MAX_PAGES } from './twitter-client-user-tweets.js';
import { normalizeQuoteDepth } from './twitter-client-utils.js';
import { resolvePackageVersion } from './version.js';

/** FxTwitter's API host. */
const FXTWITTER_API_BASE = 'https://api.fxtwitter.com';

/** Profile lookups by screen name: FxTwitter at times answers "User not found" for existing accounts. */
const PROFILE_LOOKUP_ATTEMPTS = 3;
const PROFILE_RETRY_DELAY_MS = 1000;

/** Options of FxTwitterClient. */
export interface FxTwitterClientOptions {
  /** Abort each request after this many milliseconds. */
  timeoutMs?: number;
  /** Levels of quoted posts to map (default 1; 0 disables). */
  quoteDepth?: number;
  /** User-Agent header; defaults to bird's name, version and project URL. */
  userAgent?: string;
  /** fetch implementation (tests pass a fake). */
  fetch?: typeof fetch;
  /** Wait between pages and retries (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>;
}

/** Options of a single read. */
export interface FxFetchOptions {
  /** Put the FxTwitter post object in `_raw`. */
  includeRaw?: boolean;
}

/** Options of a paged conversation read; like TwitterClient's TweetDetailPaginationOptions. */
export interface FxConversationPagingOptions extends FxFetchOptions {
  /** Stop after this many pages. */
  maxPages?: number;
  /** Start from a cursor of an earlier FxTwitter conversation read. */
  cursor?: string;
  /** Wait between pages in milliseconds (default 1000). */
  pageDelayMs?: number;
}

/** Options of a profile timeline read; like TwitterClient's UserTweetsPaginationOptions. */
export interface FxTimelinePagingOptions extends FxFetchOptions {
  /** Stop after this many pages (default and cap: USER_TWEETS_MAX_PAGES). */
  maxPages?: number;
  /** Start from a cursor of an earlier FxTwitter timeline read. */
  cursor?: string;
  /** Wait between pages in milliseconds (default 1000). */
  pageDelayMs?: number;
}

/**
 * Why a conversation read that reached FxTwitter's last page may be incomplete. FxTwitter cuts large conversations
 * short, and X's reply count (`expected`) also counts replies FxTwitter does not show, so it is approximate:
 * - `fewer-replies`: fewer direct replies to `postId` were received than its reply count;
 * - `resumed`: the read started from a cursor, so the replies of earlier runs are unknown and nothing can be checked.
 */
export type ConversationShortfall =
  | { readonly kind: 'fewer-replies'; readonly postId: string; readonly received: number; readonly expected: number }
  | { readonly kind: 'resumed'; readonly postId: string };

/** A conversation read; `partialConversation` is set when the read ended and may be incomplete. */
export type FxConversationResult = SearchResult<FxRawPost> & {
  partialConversation?: ConversationShortfall;
};

type FxResponse = { ok: true; body: FxRawPost } | { ok: false; status?: number; error: string };

/** One /2/conversation page: the requested post, the posts above it (root first) and its replies, flattened. */
type ConversationPage = {
  focal: FxTweetData;
  ancestors: FxTweetData[];
  replies: FxTweetData[];
  /** Reply entries FxTwitter sent, readable or not; 0 marks FxTwitter's last page. */
  replyEntries: number;
  cursor?: string;
};

/** Safety cap on extra page reads to find a conversation root; FxTwitter's thread list normally holds the root. */
const MAX_ROOT_LOOKUPS = 10;

/** The error message for a non-200 FxTwitter answer about `what` (such as "post 123"). */
function describeFxError(status: number, body: FxRawPost | undefined, what: string): string {
  const message = typeof body?.message === 'string' ? body.message : typeof body?.error === 'string' ? body.error : '';
  const detail = message ? `: ${message}` : '';
  switch (status) {
    case 400:
      return `FxTwitter rejected the request for ${what} (HTTP 400)${detail}`;
    case 401:
    case 403:
      return `FxTwitter cannot show ${what}: private or unavailable (HTTP ${status})${detail}`;
    case 404:
      return `FxTwitter found no ${what} (HTTP 404)${detail}`;
    case 429:
      return `FxTwitter rate limit reached while reading ${what} (HTTP 429; documented limit 1000 requests per minute per IP). Wait and retry.`;
    case 503:
      return `FxTwitter cannot serve ${what} right now (HTTP 503)${detail}`;
    default:
      return `FxTwitter answered HTTP ${status} for ${what}${detail}`;
  }
}

function describeRedirect(response: Response, what: string): string {
  const location = response.headers.get('location');
  let origin = 'an unknown location';
  if (location) {
    try {
      origin = new URL(location, FXTWITTER_API_BASE).origin;
    } catch {
      origin = 'an invalid location';
    }
  }
  return `FxTwitter redirected the request for ${what} to ${origin} (HTTP ${response.status}); bird does not follow redirects from FxTwitter`;
}

function sortByCreatedAt(tweets: FxTweetData[]): FxTweetData[] {
  const time = (tweet: FxTweetData) => (tweet.createdAt ? Date.parse(tweet.createdAt) : 0) || 0;
  return tweets.slice().sort((a, b) => time(a) - time(b));
}

/** Reads public posts, conversations and profile timelines from FxTwitter. */
export class FxTwitterClient {
  private readonly timeoutMs?: number;
  private readonly quoteDepth: number;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  /** Creates a client; no request is made until a method is called. */
  constructor(options: FxTwitterClientOptions = {}) {
    this.timeoutMs = options.timeoutMs;
    this.quoteDepth = normalizeQuoteDepth(options.quoteDepth);
    this.userAgent =
      options.userAgent ?? `bird/${resolvePackageVersion(import.meta.url)} (+https://github.com/steipete/bird)`;
    this.fetchImpl = options.fetch ?? fetch;
    this.sleep = options.sleep ?? (async (ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async request(path: string, what: string): Promise<FxResponse> {
    const controller = this.timeoutMs && this.timeoutMs > 0 ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : undefined;
    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(`${FXTWITTER_API_BASE}${path}`, {
        method: 'GET',
        headers: { 'user-agent': this.userAgent, accept: 'application/json' },
        // Never follow a redirect: it could lead outside FxTwitter (such as to x.com).
        redirect: 'manual',
        signal: controller?.signal,
      });
      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        return { ok: false, status: response.status, error: describeRedirect(response, what) };
      }
      text = await response.text();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { ok: false, error: `FxTwitter request for ${what} failed: ${reason}` };
    } finally {
      clearTimeout(timer);
    }
    let body: FxRawPost | undefined;
    try {
      body = asRecord(JSON.parse(text));
    } catch {
      body = undefined;
    }
    // The body's code mirrors the HTTP status; trust whichever reports a failure.
    const status = response.ok && typeof body?.code === 'number' && body.code !== 200 ? body.code : response.status;
    if (status !== 200 || !response.ok) {
      return { ok: false, status, error: describeFxError(status, body, what) };
    }
    if (!body) {
      return { ok: false, status, error: `FxTwitter sent no JSON object for ${what}: ${text.slice(0, 200)}` };
    }
    return { ok: true, body };
  }

  private mapPost(value: unknown, includeRaw: boolean): FxTweetData | undefined {
    return mapFxPost(value, { quoteDepth: this.quoteDepth, includeRaw });
  }

  /** Reads one post (`/2/status/{id}`). */
  async getTweet(tweetId: string, options: FxFetchOptions = {}): Promise<GetTweetResult<FxRawPost>> {
    const what = `post ${tweetId}`;
    const response = await this.request(`/2/status/${encodeURIComponent(tweetId)}`, what);
    if (!response.ok) {
      return { success: false, error: response.error };
    }
    const tweet = this.mapPost(response.body.status, options.includeRaw ?? false);
    if (!tweet) {
      const status = asRecord(response.body.status);
      const reason = typeof status?.message === 'string' ? `: ${status.message}` : '';
      return { success: false, error: `FxTwitter returned no readable ${what}${reason}` };
    }
    return { success: true, tweet };
  }

  /**
   * Reads one `/2/conversation/{id}` page. A page without the post, or whose thread or replies are not lists, is an
   * error naming the conversation: treating it as empty would end the read as if it were complete.
   */
  private async fetchConversationPage(
    postId: string,
    cursor: string | undefined,
    includeRaw: boolean,
  ): Promise<{ ok: true; page: ConversationPage } | { ok: false; error: string }> {
    const what = `conversation of post ${postId}`;
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const response = await this.request(`/2/conversation/${encodeURIComponent(postId)}${query}`, what);
    if (!response.ok) {
      return response;
    }
    const { body } = response;
    for (const field of ['thread', 'replies'] as const) {
      if (!Array.isArray(body[field])) {
        return { ok: false, error: `FxTwitter sent a malformed page for ${what}: "${field}" is not a list` };
      }
    }
    const thread = body.thread as unknown[]; // SAFETY: checked with Array.isArray above.
    const replies = body.replies as unknown[]; // SAFETY: checked with Array.isArray above.
    const focal = this.mapPost(body.status, includeRaw);
    if (!focal) {
      const status = asRecord(body.status);
      const reason = typeof status?.message === 'string' ? `: ${status.message}` : '';
      return { ok: false, error: `FxTwitter returned no readable post ${postId} in its conversation${reason}` };
    }
    if (focal.id !== postId) {
      return { ok: false, error: `FxTwitter sent post ${focal.id} for ${what}` };
    }
    const pageCursor = asRecord(body.cursor)?.bottom;
    return {
      ok: true,
      page: {
        focal,
        ancestors: thread
          .flatMap((entry) => this.mapPost(entry, includeRaw) ?? [])
          .filter((post) => post.id !== focal.id),
        replies: replies.flatMap((entry) => this.mapPost(entry, includeRaw) ?? []),
        replyEntries: replies.length,
        cursor: typeof pageCursor === 'string' && pageCursor.length > 0 ? pageCursor : undefined,
      },
    };
  }

  /**
   * Finds the root of the conversation that holds `postId` by following parent links (replying_to) through every post
   * the pages list, in any order: the root is the first post without a parent. A parent missing from the pages read
   * so far is looked up with its own conversation page; when that fails, the read fails naming the post (a reply is
   * never taken as the root). Returns the posts between the root and `postId` (`postId` included, root excluded) and
   * the root's first page when it was read along the way (so it is not fetched twice).
   */
  private async findConversationRoot(
    postId: string,
    includeRaw: boolean,
  ): Promise<
    { ok: true; rootId: string; below: FxTweetData[]; rootPage?: ConversationPage } | { ok: false; error: string }
  > {
    const known = new Map<string, FxTweetData>();
    const pages = new Map<string, ConversationPage>();
    const read = async (id: string) => {
      const opened = await this.fetchConversationPage(id, undefined, includeRaw);
      if (opened.ok) {
        pages.set(id, opened.page);
        for (const post of [...opened.page.ancestors, opened.page.focal]) {
          known.set(post.id, post);
        }
      }
      return opened;
    };
    const first = await read(postId);
    if (!first.ok) {
      return first;
    }
    for (let lookups = 0; ; lookups += 1) {
      const chain: FxTweetData[] = [];
      let current = known.get(postId);
      while (current?.inReplyToStatusId && !chain.includes(current)) {
        chain.push(current);
        current = known.get(current.inReplyToStatusId);
      }
      if (current && !current.inReplyToStatusId) {
        const below = chain.filter((post) => post.id !== current.id);
        return { ok: true, rootId: current.id, below, rootPage: pages.get(current.id) };
      }
      const missingChild = chain[chain.length - 1];
      const parentId = missingChild?.inReplyToStatusId;
      if (!missingChild || !parentId || current) {
        return {
          ok: false,
          error: `FxTwitter: the replies above post ${postId} form a loop; no conversation root found`,
        };
      }
      if (lookups >= MAX_ROOT_LOOKUPS) {
        return {
          ok: false,
          error: `FxTwitter: no conversation root found above post ${postId} within ${MAX_ROOT_LOOKUPS} extra lookups`,
        };
      }
      const parent = await read(parentId);
      if (!parent.ok) {
        return {
          ok: false,
          error: `FxTwitter: cannot find post ${parentId}, the parent of post ${missingChild.id}, to read its whole conversation: ${parent.error}`,
        };
      }
    }
  }

  /**
   * Reads `/2/conversation/{id}` pages. `thread`: the whole conversation: bird first finds its root (a thread opened
   * at a reply reads the root's conversation, so other branches are included), then lists the root, the posts down
   * to the requested one and every reply FxTwitter lists (nested replies come flattened). `replies`: only direct
   * replies to the post. Cursors belong to the conversation read (the root's for `thread`). The posts above the
   * replies come only with a read that starts without a cursor, as with the cookies backend. A page without replies
   * ends the read: FxTwitter then keeps handing out new cursors for empty pages.
   */
  private async readConversation(
    tweetId: string,
    select: 'thread' | 'replies',
    options: FxConversationPagingOptions,
  ): Promise<FxConversationResult> {
    const includeRaw = options.includeRaw ?? false;
    let target = tweetId;
    let lead: FxTweetData[] = [];
    let cachedFirstPage: ConversationPage | undefined;
    if (select === 'thread') {
      const root = await this.findConversationRoot(tweetId, includeRaw);
      if (!root.ok) {
        return { success: false, error: root.error };
      }
      target = root.rootId;
      lead = root.below;
      cachedFirstPage = root.rootPage;
    }

    let expectedReplies: number | undefined;
    const directReplyIds = new Set<string>();
    const result = await paginateCursor<FxTweetData>({
      cursor: options.cursor,
      maxPages: options.maxPages,
      pageDelayMs: options.pageDelayMs ?? 1000,
      sleep: this.sleep,
      getKey: (tweet) => tweet.id,
      fetchPage: async (cursor) => {
        let page = cursor === undefined ? cachedFirstPage : undefined;
        if (!page) {
          const response = await this.fetchConversationPage(target, cursor, includeRaw);
          if (!response.ok) {
            return { success: false, error: response.error };
          }
          page = response.page;
        }
        expectedReplies ??= page.focal.replyCount;
        const direct = page.replies.filter((reply) => reply.inReplyToStatusId === target);
        // Count every direct reply the run returns: page replies, and on the first page the opened chain (lead).
        for (const reply of [...direct, ...(cursor ? [] : lead.filter((post) => post.inReplyToStatusId === target))]) {
          directReplyIds.add(reply.id);
        }
        const conversationId = page.ancestors[0]?.id ?? page.focal.id;
        const items =
          select === 'replies'
            ? direct
            : [...(cursor ? [] : [...page.ancestors, page.focal, ...lead]), ...page.replies];
        for (const item of items) {
          item.conversationId = conversationId;
        }
        return { success: true, items, cursor: page.replyEntries > 0 ? page.cursor : undefined };
      },
    });

    if (!result.success) {
      return result.items
        ? { success: false, error: result.error, tweets: result.items, nextCursor: result.nextCursor }
        : { success: false, error: result.error };
    }
    const tweets = select === 'thread' ? sortByCreatedAt(result.items) : result.items;
    if (result.nextCursor === undefined) {
      if (options.cursor !== undefined) {
        return { success: true, tweets, partialConversation: { kind: 'resumed', postId: target } };
      }
      if (expectedReplies !== undefined && directReplyIds.size < expectedReplies) {
        return {
          success: true,
          tweets,
          partialConversation: {
            kind: 'fewer-replies',
            postId: target,
            received: directReplyIds.size,
            expected: expectedReplies,
          },
        };
      }
    }
    return { success: true, tweets, nextCursor: result.nextCursor };
  }

  /** The conversation containing the post (first page); see readConversation. */
  async getThread(tweetId: string, options: FxFetchOptions = {}): Promise<FxConversationResult> {
    return this.readConversation(tweetId, 'thread', { includeRaw: options.includeRaw, maxPages: 1 });
  }

  /** The conversation containing the post, paged with FxTwitter cursors. */
  async getThreadPaged(tweetId: string, options: FxConversationPagingOptions = {}): Promise<FxConversationResult> {
    return this.readConversation(tweetId, 'thread', options);
  }

  /** Direct replies to the post (first page). */
  async getReplies(tweetId: string, options: FxFetchOptions = {}): Promise<FxConversationResult> {
    return this.readConversation(tweetId, 'replies', { includeRaw: options.includeRaw, maxPages: 1 });
  }

  /** Direct replies to the post, paged with FxTwitter cursors. */
  async getRepliesPaged(tweetId: string, options: FxConversationPagingOptions = {}): Promise<FxConversationResult> {
    return this.readConversation(tweetId, 'replies', options);
  }

  /**
   * Looks up a profile by screen name (`/2/profile/{handle}`). FxTwitter at times answers "User not found" for an
   * existing account, so a 404 is retried up to PROFILE_LOOKUP_ATTEMPTS times, a second apart.
   */
  async getUserIdByUsername(username: string): Promise<UserLookupResult> {
    const handle = normalizeHandle(username);
    if (!handle) {
      return { success: false, error: `Invalid username: ${username}` };
    }
    let response: FxResponse | undefined;
    for (let attempt = 1; attempt <= PROFILE_LOOKUP_ATTEMPTS; attempt += 1) {
      if (attempt > 1) {
        await this.sleep(PROFILE_RETRY_DELAY_MS);
      }
      response = await this.request(`/2/profile/${encodeURIComponent(handle)}`, `profile @${handle}`);
      if (response.ok || response.status !== 404) {
        break;
      }
    }
    if (!response?.ok) {
      const error = response?.error ?? `FxTwitter lookup of @${handle} failed`;
      const flaky =
        response?.status === 404
          ? ` (${PROFILE_LOOKUP_ATTEMPTS} tries). FxTwitter sometimes answers this for existing accounts; retry in a minute or use --backend cookies.`
          : '';
      return { success: false, error: `${error}${flaky}` };
    }
    const user = asRecord(response.body.user);
    const userId = typeof user?.id === 'string' && /^\d+$/.test(user.id) ? user.id : undefined;
    if (!user || !userId) {
      return { success: false, error: `FxTwitter returned no user ID for @${handle}` };
    }
    return {
      success: true,
      userId,
      username: typeof user.screen_name === 'string' ? user.screen_name : handle,
      name: typeof user.name === 'string' ? user.name : undefined,
    };
  }

  private async fetchTimelinePage(
    userId: string,
    cursor: string | undefined,
    includeRaw: boolean,
  ): Promise<{ ok: true; tweets: FxTweetData[]; cursor?: string } | { ok: false; error: string }> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const path = `/2/profile/id:${encodeURIComponent(userId)}/statuses${query}`;
    const what = `timeline of user ID ${userId}`;
    let response = await this.request(path, what);
    if (!response.ok && response.status === 404) {
      // The same false "User not found" as profile lookups; one more try.
      await this.sleep(PROFILE_RETRY_DELAY_MS);
      response = await this.request(path, what);
    }
    if (!response.ok) {
      return response;
    }
    const { results } = response.body;
    if (!Array.isArray(results)) {
      return { ok: false, error: `FxTwitter sent a malformed page for ${what}: "results" is not a list` };
    }
    const tweets = results.flatMap((entry) => this.mapPost(entry, includeRaw) ?? []);
    const pageCursor = asRecord(response.body.cursor)?.bottom;
    const next = typeof pageCursor === 'string' && pageCursor.length > 0 && results.length > 0 ? pageCursor : undefined;
    return { ok: true, tweets, cursor: next };
  }

  /**
   * Profile timeline posts (`/2/profile/id:{userId}/statuses`), at most `limit`, like
   * TwitterClient.getUserTweetsPaged. FxTwitter ignores page sizes (about 20 per page) and pages overlap by a post,
   * so pages are read until `limit` and posts de-duplicated by ID. When the limit cuts a page, nextCursor fetches that
   * page again. Reposts come as the original post (its author, not the profile owner).
   */
  async getUserTweetsPaged(
    userId: string,
    limit: number,
    options: FxTimelinePagingOptions = {},
  ): Promise<SearchResult<FxRawPost>> {
    const limits = parseRunLimits(limit, options.maxPages, { limit: 'limit', maxPages: 'maxPages' });
    if (!limits.ok) {
      return { success: false, error: limits.error };
    }
    const { includeRaw = false, pageDelayMs = 1000 } = options;
    const maxPages = Math.min(USER_TWEETS_MAX_PAGES, options.maxPages ?? USER_TWEETS_MAX_PAGES);
    const seen = new Set<string>();
    const tweets: FxTweetData[] = [];
    let cursor = options.cursor;
    const trail = createCursorTrail(cursor);
    let nextCursor: string | undefined;
    let pagesFetched = 0;

    while (tweets.length < limit) {
      if (pagesFetched > 0 && pageDelayMs > 0) {
        await this.sleep(pageDelayMs);
      }
      const page = await this.fetchTimelinePage(userId, cursor, includeRaw);
      if (!page.ok) {
        return { success: false, error: page.error };
      }
      pagesFetched += 1;
      const { added, cut } = takePageItems(page.tweets, tweets, seen, limit, (tweet) => tweet.id);
      if (cut) {
        return { success: true, tweets, nextCursor: cursor, limitCutPage: true };
      }
      const step = trail.advance(page.cursor, added);
      if (step.done) {
        nextCursor = undefined;
        break;
      }
      nextCursor = step.cursor;
      if (step.stalled || pagesFetched >= maxPages) {
        break;
      }
      cursor = step.cursor;
    }
    return { success: true, tweets, nextCursor };
  }
}
