import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('TwitterClient getCurrentUser', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it('returns mapped user details when present', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        user_id: '12345',
        screen_name: 'tester',
        name: 'Test User',
      }),
    });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result.success).toBe(true);
    expect(result.user).toEqual({ id: '12345', username: 'tester', name: 'Test User' });
    expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining('account/settings'), expect.any(Object));
  });

  it('returns error when response lacks identifiers', async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ language: 'en' }),
      text: async () => '{"language":"en"}',
    }));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result.success).toBe(false);
    expect(result.error).toContain('Could not');
  });

  it('surfaces HTTP errors', async () => {
    mockFetch.mockImplementation(async () => ({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized',
    }));

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 401');
  });

  it('uses HTML fallback when API endpoints 404', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => '<html>"screen_name":"fallback","user_id":"999"</html>',
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result.success).toBe(true);
    expect(result.user?.username).toBe('fallback');
    expect(result.user?.id).toBe('999');
    expect(mockFetch).toHaveBeenCalledTimes(5);
  });

  // X's settings page (2026) no longer has plain "screen_name"/"user_id" JSON; it exposes viewerId/viewerScreenName
  // and the viewer's name only inside escaped Relay JSON.
  it('reads the current user from the viewerId/viewerScreenName settings page format', async () => {
    // The Relay payload sits in the page as a JSON string inside JSON, so it is escaped twice.
    const relay = JSON.stringify({
      data: {
        viewer: {
          user_results: {
            result: {
              core: { created_at_ms: 1, name: 'Page "Q" User é', screen_name: 'page_user' },
              rest_id: '834242',
            },
          },
        },
      },
    });
    const html =
      '<html><script>window.__INITIAL_DATA__={"followingCount":77,"viewerId":"834242","viewerScreenName":"page_user",' +
      `"xchatEmbedManifestUrl":"https://abs.twimg.com/x"}</script><script>{"payload":${JSON.stringify(relay)}}</script></html>`;
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => html });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result).toEqual({
      success: true,
      user: { id: '834242', username: 'page_user', name: 'Page "Q" User é' },
    });
  });

  // Review F12: the name is matched to the viewer object by screen_name, not by field order or adjacency; another
  // user's object earlier in the payload is not the viewer.
  it('reads the viewer display name whatever the Relay field order, with other users in the payload', async () => {
    const relay = JSON.stringify({
      data: {
        suggested: [{ core: { name: 'Someone Else', screen_name: 'other_user' } }],
        viewer: { core: { screen_name: 'page_user', created_at_ms: 1, name: 'Actual \\ "Name"' } },
      },
    });
    const html = `<html><script>{"viewerId":"834242","viewerScreenName":"page_user","payload":${JSON.stringify(relay)}}</script></html>`;
    for (let i = 0; i < 4; i += 1) {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' });
    }
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, text: async () => html });

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result).toEqual({
      success: true,
      user: { id: '834242', username: 'page_user', name: 'Actual \\ "Name"' },
    });
  });

  // Review round 2 F19: another person's bio that holds JSON text with the viewer's handle is text, not a user record;
  // only whole-string JSON layers are decoded, and the viewer's own record is read.
  it.each([
    ['under data.viewer', (core: object) => ({ viewer: { user_results: { result: { core, rest_id: '834242' } } } })],
    ['without a viewer field', (core: object) => ({ user: { result: { core, rest_id: '834242' } } })],
  ])('ignores a JSON-shaped bio with the viewer handle (%s)', async (_label, viewerAt) => {
    const bio = JSON.stringify({ name: 'Other', screen_name: 'page_user' });
    const relay = JSON.stringify({
      data: {
        suggested: [{ core: { name: 'Someone', screen_name: 'beta' }, legacy: { description: bio } }],
        ...viewerAt({ name: 'Real', screen_name: 'page_user' }),
      },
    });
    const html = `<html><script>{"viewerId":"834242","viewerScreenName":"page_user","payload":${JSON.stringify(relay)}}</script></html>`;
    for (let i = 0; i < 4; i += 1) {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' });
    }
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, text: async () => html });

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result).toEqual({ success: true, user: { id: '834242', username: 'page_user', name: 'Real' } });
  });

  it('skips an endpoint when JSON parsing fails', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error('bad json');
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          user_id: '12345',
          screen_name: 'tester',
          name: 'Test User',
        }),
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result.success).toBe(true);
    expect(result.user).toEqual({ id: '12345', username: 'tester', name: 'Test User' });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('continues on fetch errors and still succeeds via HTML fallback', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'not found' })
      .mockRejectedValueOnce(new Error('settings boom'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => '<html>"screen_name":"fallback","user_id":"999"</html>',
      });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.getCurrentUser();

    expect(result.success).toBe(true);
    expect(result.user?.username).toBe('fallback');
    expect(result.user?.id).toBe('999');
  });
});
