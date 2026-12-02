import { lookUpStatus } from './delete-item-machine.js';
import type { TweetData } from './twitter-client-types.js';
import { unwrapTweetResult } from './twitter-client-utils.js';

export type DeleteAction = 'delete' | 'undo-repost';

/**
 * planned: selected; with --yes it will run.
 * done: X accepted the request.
 * skipped: excluded by a filter, or kept because undoing the user's repost of it failed; not an error.
 * failed: requested but cannot or did not run; the command exits 1.
 */
export type DeleteItemStatus = 'planned' | 'done' | 'skipped' | 'failed';

export interface DeleteItem {
  id: string;
  status: DeleteItemStatus;
  action?: DeleteAction;
  /** Original post ID; set only when action is 'undo-repost'. */
  sourceId?: string;
  createdAt?: string;
  text?: string;
  reason?: string;
}

/** Epoch milliseconds; both bounds are exclusive. */
export interface DeleteDateFilters {
  beforeMs?: number;
  afterMs?: number;
}

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
// A time of day must carry an explicit zone so the result does not depend on the machine's time zone.
const DATE_TIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

function isCalendarDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Parse --before/--after. Accepts YYYY-MM-DD (UTC midnight) or an ISO 8601 date-time with Z or an offset.
 */
export function parseDateFlag(
  raw: string | undefined,
  flagName: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  const match = DATE_ONLY_REGEX.exec(raw) ?? DATE_TIME_REGEX.exec(raw);
  const value = Date.parse(raw);
  if (!match || Number.isNaN(value) || !isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
    return {
      ok: false,
      error: `Invalid ${flagName} ${JSON.stringify(raw)}. Expected YYYY-MM-DD or an ISO 8601 date-time with a zone (e.g. 2024-01-31T18:00:00Z).`,
    };
  }
  return { ok: true, value };
}

function dateFilterReason(createdAt: string | undefined, filters: DeleteDateFilters): string | undefined {
  if (filters.beforeMs === undefined && filters.afterMs === undefined) {
    return undefined;
  }
  const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (Number.isNaN(createdMs)) {
    return 'creation date unknown, so the date filters cannot be checked';
  }
  if (filters.beforeMs !== undefined && createdMs >= filters.beforeMs) {
    return 'not created before --before';
  }
  if (filters.afterMs !== undefined && createdMs <= filters.afterMs) {
    return 'not created after --after';
  }
  return undefined;
}

/**
 * Decide what to do with one post. The tweet must carry `_raw` (fetch with includeRaw),
 * because only the raw result tells a repost from an own post.
 *
 * explicit: the user named this post. A post by another account is then a failure;
 * on the timeline it is only skipped.
 */
export function planDeleteItem(
  tweet: TweetData,
  options: { accountId: string; filters: DeleteDateFilters; explicit: boolean },
): DeleteItem {
  const base = { id: tweet.id, createdAt: tweet.createdAt, text: tweet.text };

  if (tweet.authorId !== options.accountId) {
    return {
      ...base,
      status: lookUpStatus(tweet.id, options.explicit ? 'LOOK_UP_FAILS' : 'FOUND_EXCLUDED'),
      reason: `not a post of the logged-in account (author @${tweet.author.username})`,
    };
  }

  const filterReason = dateFilterReason(tweet.createdAt, options.filters);
  if (filterReason) {
    return { ...base, status: lookUpStatus(tweet.id, 'FOUND_EXCLUDED'), reason: filterReason };
  }

  // _raw is the result as X sent it; a timeline may wrap it as TweetWithVisibilityResults ({ tweet: {...} }).
  const repostOf = unwrapTweetResult(tweet._raw)?.legacy?.retweeted_status_result;
  if (repostOf) {
    const sourceId = unwrapTweetResult(repostOf.result)?.rest_id;
    if (!sourceId) {
      return { ...base, status: lookUpStatus(tweet.id, 'LOOK_UP_FAILS'), reason: 'repost without an original post ID' };
    }
    return { ...base, status: lookUpStatus(tweet.id, 'FOUND_OWN'), action: 'undo-repost', sourceId };
  }

  return { ...base, status: lookUpStatus(tweet.id, 'FOUND_OWN'), action: 'delete' };
}
