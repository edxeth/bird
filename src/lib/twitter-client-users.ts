import type { AbstractConstructor, Mixin, TwitterClientBase } from './twitter-client-base.js';
import {
  SETTINGS_JSON_STRING_REGEX,
  SETTINGS_NAME_REGEX,
  SETTINGS_SCREEN_NAME_REGEX,
  SETTINGS_USER_ID_REGEX,
  SETTINGS_VIEWER_ID_REGEX,
  SETTINGS_VIEWER_SCREEN_NAME_REGEX,
  TWITTER_API_BASE,
} from './twitter-client-constants.js';
import { buildFollowingFeatures } from './twitter-client-features.js';
import type { CurrentUserResult, FollowingResult, TwitterUser } from './twitter-client-types.js';
import { extractCursorFromInstructions, parseUsersFromInstructions } from './twitter-client-utils.js';

type RestUser = {
  id_str?: string;
  id?: string | number;
  screen_name?: string;
  name?: string;
  description?: string;
  followers_count?: number;
  friends_count?: number;
  verified?: boolean;
  profile_image_url_https?: string;
  created_at?: string;
};

// account/settings.json: field types are checked where they are read.
type AccountSettingsResponse = {
  screen_name?: unknown;
  name?: unknown;
  user_id?: unknown;
  user_id_str?: unknown;
  user?: { screen_name?: unknown; name?: unknown; id_str?: unknown; id?: unknown };
} | null;

export interface TwitterClientUserMethods {
  getCurrentUser(): Promise<CurrentUserResult>;
  getFollowing(userId: string, count?: number, cursor?: string): Promise<FollowingResult>;
  getFollowers(userId: string, count?: number, cursor?: string): Promise<FollowingResult>;
}

/** Parse JSON text; undefined when it is not valid JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// How many JSON-in-a-string layers (a string whose whole content is JSON) are decoded below a page string literal.
const MAX_JSON_STRING_DEPTH = 3;

/**
 * The JSON value a page string literal holds: a string whose whole content is JSON is decoded, and again while the
 * result is such a string, up to MAX_JSON_STRING_DEPTH layers (Relay data is embedded as JSON in a JSON string).
 * String fields inside the decoded objects are not decoded: they are data, such as other people's bios.
 */
function decodeEnvelopes(literal: string): unknown {
  let value: unknown = literal;
  for (let depth = 0; depth < MAX_JSON_STRING_DEPTH && typeof value === 'string'; depth += 1) {
    const decoded = parseJson(value);
    if (decoded === undefined) {
      return undefined;
    }
    value = decoded;
  }
  return typeof value === 'string' ? undefined : value;
}

type ViewerNameSearch = { viewer?: string; other?: string };

/**
 * The string `name` of user records in a decoded Relay value whose `screen_name` is screenName (case-insensitive, as
 * X handles are), whatever the field order and the fields around them. `viewer` is a match inside a `viewer` field,
 * the viewer's own record; `other` is a match elsewhere.
 */
function findViewerName(value: unknown, screenName: string, inViewer: boolean, found: ViewerNameSearch): void {
  if (typeof value !== 'object' || value === null || found.viewer !== undefined) {
    return;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.screen_name === 'string' &&
    record.screen_name.toLowerCase() === screenName.toLowerCase() &&
    typeof record.name === 'string'
  ) {
    if (inViewer) {
      found.viewer = record.name;
      return;
    }
    found.other ??= record.name;
  }
  for (const [key, child] of Object.entries(record)) {
    findViewerName(child, screenName, inViewer || key === 'viewer', found);
  }
}

/**
 * The display name of the user with this screen name in the Relay JSON of a settings page. The page holds that JSON
 * in JSON string literals; each literal that mentions screen_name is decoded as JSON (only whole-string layers, see
 * decodeEnvelopes). The viewer's own record (under a `viewer` field) wins over another record with the same handle.
 */
function relayDisplayName(html: string, screenName: string): string | undefined {
  const found: ViewerNameSearch = {};
  for (const match of html.matchAll(SETTINGS_JSON_STRING_REGEX)) {
    if (!match[1].includes('screen_name')) {
      continue;
    }
    const literal = parseJson(`"${match[1]}"`);
    if (typeof literal === 'string') {
      findViewerName(decodeEnvelopes(literal), screenName, false, found);
    }
    if (found.viewer !== undefined) {
      return found.viewer;
    }
  }
  return found.other;
}

/**
 * Current user from the x.com/settings/account HTML. The 2026 page has plain viewerId/viewerScreenName and the display
 * name only in Relay JSON held in a JSON string; older pages had plain "user_id"/"screen_name"/"name".
 */
export function parseSettingsPageUser(html: string): { id: string; username: string; name?: string } | undefined {
  const viewerId = SETTINGS_VIEWER_ID_REGEX.exec(html)?.[1];
  const viewerScreenName = SETTINGS_VIEWER_SCREEN_NAME_REGEX.exec(html)?.[1];
  if (viewerId && viewerScreenName) {
    const name = relayDisplayName(html, viewerScreenName);
    return name === undefined
      ? { id: viewerId, username: viewerScreenName }
      : { id: viewerId, username: viewerScreenName, name };
  }

  const username = SETTINGS_SCREEN_NAME_REGEX.exec(html)?.[1];
  const id = SETTINGS_USER_ID_REGEX.exec(html)?.[1];
  if (!username || !id) {
    return undefined;
  }
  return { id, username, name: SETTINGS_NAME_REGEX.exec(html)?.[1]?.replace(/\\"/g, '"') };
}

export function withUsers<TBase extends AbstractConstructor<TwitterClientBase>>(
  Base: TBase,
): Mixin<TBase, TwitterClientUserMethods> {
  abstract class TwitterClientUsers extends Base {
    private async getFollowingQueryIds(): Promise<string[]> {
      const primary = await this.getQueryId('Following');
      return Array.from(new Set([primary, 'BEkNpEt5pNETESoqMsTEGA']));
    }

    private async getFollowersQueryIds(): Promise<string[]> {
      const primary = await this.getQueryId('Followers');
      return Array.from(new Set([primary, 'kuFUYP9eV1FPoEy4N-pi7w']));
    }

    private parseUsersFromRestResponse(users: RestUser[] | undefined): TwitterUser[] {
      return (users ?? [])
        .map((u) => {
          const id = typeof u.id_str === 'string' ? u.id_str : typeof u.id === 'number' ? String(u.id) : null;
          const username = typeof u.screen_name === 'string' ? u.screen_name : null;
          if (!id || !username) {
            return null;
          }
          return {
            id,
            username,
            name: typeof u.name === 'string' && u.name.length > 0 ? u.name : username,
            description: typeof u.description === 'string' ? u.description : undefined,
            followersCount: typeof u.followers_count === 'number' ? u.followers_count : undefined,
            followingCount: typeof u.friends_count === 'number' ? u.friends_count : undefined,
            isBlueVerified: typeof u.verified === 'boolean' ? u.verified : undefined,
            profileImageUrl: typeof u.profile_image_url_https === 'string' ? u.profile_image_url_https : undefined,
            createdAt: typeof u.created_at === 'string' ? u.created_at : undefined,
          };
        })
        .filter((u) => u !== null);
    }

    private async getFollowersViaRest(userId: string, count: number, cursor?: string): Promise<FollowingResult> {
      const params = new URLSearchParams({
        user_id: userId,
        count: String(count),
        skip_status: 'true',
        include_user_entities: 'false',
      });

      if (cursor) {
        params.set('cursor', cursor);
      }

      const urls = [
        `https://x.com/i/api/1.1/followers/list.json?${params.toString()}`,
        `https://api.twitter.com/1.1/followers/list.json?${params.toString()}`,
      ];

      let lastError: string | undefined;

      for (const url of urls) {
        try {
          const response = await this.fetchWithTimeout(url, {
            method: 'GET',
            headers: this.getHeaders(),
          });

          if (!response.ok) {
            const text = await response.text();
            lastError = `HTTP ${response.status}: ${text.slice(0, 200)}`;
            continue;
          }

          const data = (await response.json()) as {
            users?: RestUser[];
            next_cursor_str?: string;
          };

          const users = this.parseUsersFromRestResponse(data.users);
          const nextCursor = data.next_cursor_str && data.next_cursor_str !== '0' ? data.next_cursor_str : undefined;

          return { success: true, users, nextCursor };
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }

      return { success: false, error: lastError ?? 'Unknown error fetching followers' };
    }

    private async getFollowingViaRest(userId: string, count: number, cursor?: string): Promise<FollowingResult> {
      const params = new URLSearchParams({
        user_id: userId,
        count: String(count),
        skip_status: 'true',
        include_user_entities: 'false',
      });

      if (cursor) {
        params.set('cursor', cursor);
      }

      const urls = [
        `https://x.com/i/api/1.1/friends/list.json?${params.toString()}`,
        `https://api.twitter.com/1.1/friends/list.json?${params.toString()}`,
      ];

      let lastError: string | undefined;

      for (const url of urls) {
        try {
          const response = await this.fetchWithTimeout(url, {
            method: 'GET',
            headers: this.getHeaders(),
          });

          if (!response.ok) {
            const text = await response.text();
            lastError = `HTTP ${response.status}: ${text.slice(0, 200)}`;
            continue;
          }

          const data = (await response.json()) as {
            users?: RestUser[];
            next_cursor_str?: string;
          };

          const users = this.parseUsersFromRestResponse(data.users);
          const nextCursor = data.next_cursor_str && data.next_cursor_str !== '0' ? data.next_cursor_str : undefined;

          return { success: true, users, nextCursor };
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }

      return { success: false, error: lastError ?? 'Unknown error fetching following' };
    }

    /**
     * Fetch the account associated with the current cookies
     */
    async getCurrentUser(): Promise<CurrentUserResult> {
      const candidateUrls = [
        'https://x.com/i/api/account/settings.json',
        'https://api.twitter.com/1.1/account/settings.json',
        'https://x.com/i/api/account/verify_credentials.json?skip_status=true&include_entities=false',
        'https://api.twitter.com/1.1/account/verify_credentials.json?skip_status=true&include_entities=false',
      ];

      let lastError: string | undefined;

      for (const url of candidateUrls) {
        try {
          const response = await this.fetchWithTimeout(url, {
            method: 'GET',
            headers: this.getHeaders(),
          });

          if (!response.ok) {
            const text = await response.text();
            lastError = `HTTP ${response.status}: ${text.slice(0, 200)}`;
            continue;
          }

          let data: AccountSettingsResponse;
          try {
            data = (await response.json()) as AccountSettingsResponse;
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
            continue;
          }

          const username =
            typeof data?.screen_name === 'string'
              ? data.screen_name
              : typeof data?.user?.screen_name === 'string'
                ? data.user.screen_name
                : null;

          const name =
            typeof data?.name === 'string'
              ? data.name
              : typeof data?.user?.name === 'string'
                ? data.user.name
                : (username ?? '');

          const userId =
            typeof data?.user_id === 'string'
              ? data.user_id
              : typeof data?.user_id_str === 'string'
                ? data.user_id_str
                : typeof data?.user?.id_str === 'string'
                  ? data.user.id_str
                  : typeof data?.user?.id === 'string'
                    ? data.user.id
                    : null;

          if (username && userId) {
            this.clientUserId = userId;
            return {
              success: true,
              user: {
                id: userId,
                username,
                name: name || username,
              },
            };
          }

          lastError = 'Could not determine current user from response';
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }

      // Fallback: scrape the authenticated settings page (HTML) for screen_name/user_id
      const profilePages = ['https://x.com/settings/account', 'https://twitter.com/settings/account'];
      for (const page of profilePages) {
        try {
          const response = await this.fetchWithTimeout(page, {
            headers: {
              cookie: this.cookieHeader,
              'user-agent': this.userAgent,
            },
          });

          if (!response.ok) {
            lastError = `HTTP ${response.status} (settings page)`;
            continue;
          }

          const html = await response.text();
          const user = parseSettingsPageUser(html);
          const username = user?.username;
          const userId = user?.id;
          const name = user?.name;

          if (username && userId) {
            this.clientUserId = userId;
            return {
              success: true,
              user: {
                id: userId,
                username,
                name: name || username,
              },
            };
          }

          lastError = 'Could not parse settings page for user info';
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }

      return {
        success: false,
        error: lastError ?? 'Unknown error fetching current user',
      };
    }

    /**
     * Get users that a user is following
     */
    async getFollowing(userId: string, count = 20, cursor?: string): Promise<FollowingResult> {
      const variables: Record<string, unknown> = {
        userId,
        count,
        includePromotedContent: false,
      };

      if (cursor) {
        variables.cursor = cursor;
      }

      const features = buildFollowingFeatures();

      const params = new URLSearchParams({
        variables: JSON.stringify(variables),
        features: JSON.stringify(features),
      });

      const tryOnce = async () => {
        let lastError: string | undefined;
        let had404 = false;
        const queryIds = await this.getFollowingQueryIds();

        for (const queryId of queryIds) {
          const url = `${TWITTER_API_BASE}/${queryId}/Following?${params.toString()}`;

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
                        instructions?: Array<{ type?: string; entries?: Array<unknown> }>;
                      };
                    };
                  };
                };
              };
              errors?: Array<{ message: string }>;
            };

            if (data.errors && data.errors.length > 0) {
              return { success: false as const, error: data.errors.map((e) => e.message).join(', '), had404 };
            }

            const instructions = data.data?.user?.result?.timeline?.timeline?.instructions;
            const users = parseUsersFromInstructions(instructions);
            const nextCursor = extractCursorFromInstructions(
              instructions as Array<{ entries?: Array<{ content?: unknown }> }> | undefined,
            );

            return { success: true as const, users, nextCursor, had404 };
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
        }

        return { success: false as const, error: lastError ?? 'Unknown error fetching following', had404 };
      };

      const { result, refreshed } = await this.withRefreshedQueryIdsOn404(tryOnce);
      if (result.success) {
        return { success: true, users: result.users, nextCursor: result.nextCursor };
      }

      if (refreshed) {
        // GraphQL Following can also return 404 (queryId churn / endpoint flakiness).
        // Fallback to the internal v1.1 REST endpoint used by the web client (cookie-auth; no dev API key).
        const restAttempt = await this.getFollowingViaRest(userId, count, cursor);
        if (restAttempt.success) {
          return restAttempt;
        }
      }

      return { success: false, error: result.error };
    }

    /**
     * Get users that follow a user
     */
    async getFollowers(userId: string, count = 20, cursor?: string): Promise<FollowingResult> {
      const variables: Record<string, unknown> = {
        userId,
        count,
        includePromotedContent: false,
      };

      if (cursor) {
        variables.cursor = cursor;
      }

      const features = buildFollowingFeatures();

      const params = new URLSearchParams({
        variables: JSON.stringify(variables),
        features: JSON.stringify(features),
      });

      const tryOnce = async () => {
        let lastError: string | undefined;
        let had404 = false;
        const queryIds = await this.getFollowersQueryIds();

        for (const queryId of queryIds) {
          const url = `${TWITTER_API_BASE}/${queryId}/Followers?${params.toString()}`;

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
                        instructions?: Array<{ type?: string; entries?: Array<unknown> }>;
                      };
                    };
                  };
                };
              };
              errors?: Array<{ message: string }>;
            };

            if (data.errors && data.errors.length > 0) {
              return { success: false as const, error: data.errors.map((e) => e.message).join(', '), had404 };
            }

            const instructions = data.data?.user?.result?.timeline?.timeline?.instructions;
            const users = parseUsersFromInstructions(instructions);
            const nextCursor = extractCursorFromInstructions(
              instructions as Array<{ entries?: Array<{ content?: unknown }> }> | undefined,
            );

            return { success: true as const, users, nextCursor, had404 };
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
        }

        return { success: false as const, error: lastError ?? 'Unknown error fetching followers', had404 };
      };

      const { result, refreshed } = await this.withRefreshedQueryIdsOn404(tryOnce);
      if (result.success) {
        return { success: true, users: result.users, nextCursor: result.nextCursor };
      }

      if (refreshed) {
        // GraphQL Followers regularly returns 404 (queryId churn / endpoint flakiness).
        // Fallback to the internal v1.1 REST endpoint used by the web client (cookie-auth; no dev API key).
        const restAttempt = await this.getFollowersViaRest(userId, count, cursor);
        if (restAttempt.success) {
          return restAttempt;
        }
      }

      return { success: false, error: result.error };
    }
  }

  return TwitterClientUsers;
}
