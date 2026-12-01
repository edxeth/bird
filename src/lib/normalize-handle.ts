const HANDLE_REGEX = /^[A-Za-z0-9_]{1,15}$/;
const USER_ID_REGEX = /^\d+$/;
// x.com/twitter.com profile URL: the handle must be the whole first path segment (no /status/... after it).
const PROFILE_URL_REGEX = /^(?:https?:\/\/)?(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/([^/?#]+)\/?(?:[?#].*)?$/i;
const USER_ID_URL_REGEX = /^(?:https?:\/\/)?(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/i\/user\/(\d+)\/?(?:[?#].*)?$/i;
// First path segments of x.com pages that are not profiles.
const RESERVED_PATHS = new Set(['home', 'explore', 'search', 'notifications', 'messages', 'settings', 'i', 'compose']);

export function normalizeHandle(input?: string | null): string | null {
  const raw = (input ?? '').trim();
  if (!raw) {
    return null;
  }

  const withoutAt = raw.startsWith('@') ? raw.slice(1) : raw;
  const handle = withoutAt.trim();
  if (!handle) {
    return null;
  }

  // X/Twitter handles are traditionally max 15 chars; keep strict to avoid surprising queries.
  if (!HANDLE_REGEX.test(handle)) {
    return null;
  }

  return handle;
}

export type UserReference = { kind: 'id'; userId: string } | { kind: 'handle'; handle: string };

/**
 * Parse a user given as a numeric user ID, @handle, handle, or x.com/twitter.com profile URL.
 * A bare all-digit value is a user ID (handles can be all digits too; write @12345 for such a handle).
 * Returns null when the input is none of these.
 */
export function parseUserReference(input: string): UserReference | null {
  const raw = input.trim();
  if (USER_ID_REGEX.test(raw)) {
    return { kind: 'id', userId: raw };
  }
  const userIdUrl = USER_ID_URL_REGEX.exec(raw);
  if (userIdUrl?.[1]) {
    return { kind: 'id', userId: userIdUrl[1] };
  }
  const profileUrl = PROFILE_URL_REGEX.exec(raw);
  const candidate = profileUrl ? profileUrl[1] : raw;
  if (profileUrl && RESERVED_PATHS.has(candidate.toLowerCase())) {
    return null;
  }
  const handle = normalizeHandle(candidate);
  return handle ? { kind: 'handle', handle } : null;
}

export function mentionsQueryFromUserOption(userOption?: string | null): {
  query: string | null;
  error: string | null;
} {
  if (typeof userOption === 'undefined') {
    return { query: null, error: null };
  }

  const handle = normalizeHandle(userOption);
  if (!handle) {
    return {
      query: null,
      error: 'Invalid --user handle. Expected something like @steipete (letters, digits, underscore; max 15).',
    };
  }

  return { query: `@${handle}`, error: null };
}
