import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeQueryIdStore } from '../src/lib/runtime-query-ids.js';

// Discovery-page shape served by x.com since late 2026 (x-web app, no responsive-web bundles); copied from the live page.
const X_WEB_PAGE_HTML = `<!DOCTYPE html><html><head><script nonce="n">!function(){var stylesheetHref="https://abs.twimg.com/x-web/x-web/assets/styles-CVTCtt1E.css",entryHref="https://abs.twimg.com/x-web/x-web/entry-client-logged-out-E9koUlFE.js";function inject(){}}();</script></head><body></body></html>`;

describe('runtime-query-ids', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BIRD_QUERY_IDS_CACHE;
  });

  it('refreshes IDs by scanning discovered bundles and persists cache', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const html = `
      <html>
        <script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>
      </html>
    `;
    const js = [
      `e.exports={queryId:"AAA",operationName:"CreateTweet"}`,
      `e.exports={queryId:"BBB",operationName:"CreateRetweet"}`,
      `e.exports={queryId:"CCC",operationName:"FavoriteTweet"}`,
      `e.exports={queryId:"DDD",operationName:"TweetDetail"}`,
      `e.exports={queryId:"EEE",operationName:"SearchTimeline"}`,
      `e.exports={queryId:"FFF",operationName:"UserArticlesTweets"}`,
    ].join('\n');

    const fetchMock = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
      const asString = String(url);
      if (asString.startsWith('https://x.com/')) {
        return new Response(html, { status: 200 });
      }
      if (asString.startsWith('https://abs.twimg.com/')) {
        return new Response(js, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const store = createRuntimeQueryIdStore({
      cachePath,
      ttlMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const info = await store.refresh(
      ['CreateTweet', 'CreateRetweet', 'FavoriteTweet', 'TweetDetail', 'SearchTimeline', 'UserArticlesTweets'],
      { force: true },
    );

    expect(info?.snapshot.ids.CreateTweet).toBe('AAA');
    expect(info?.snapshot.ids.TweetDetail).toBe('DDD');
    expect(info?.cachePath).toBe(cachePath);

    const raw = await readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as { ids?: Record<string, string> };
    expect(parsed.ids?.SearchTimeline).toBe('EEE');
  });

  it('uses env cache path override and returns fresh snapshot without refreshing', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids-cache.json');
    process.env.BIRD_QUERY_IDS_CACHE = cachePath;

    const snapshot = {
      fetchedAt: new Date().toISOString(),
      ttlMs: 60_000,
      ids: { CreateTweet: 'AAA' },
      discovery: { pages: ['https://x.com/'], bundles: ['main.js'] },
    };
    await writeFile(cachePath, JSON.stringify(snapshot), 'utf8');

    const fetchMock = vi.fn<typeof fetch>();
    const store = createRuntimeQueryIdStore({ fetchImpl: fetchMock as unknown as typeof fetch });
    const info = await store.refresh(['CreateTweet']);

    expect(store.cachePath).toBe(cachePath);
    expect(info?.snapshot.ids.CreateTweet).toBe('AAA');
    expect(fetchMock).not.toHaveBeenCalled();

    store.clearMemory();
  });

  it('returns current snapshot when refresh finds no matching operations', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const snapshot = {
      fetchedAt: new Date(0).toISOString(),
      ttlMs: 1,
      ids: { CreateTweet: 'AAA' },
      discovery: { pages: ['https://x.com/'], bundles: ['main.test.js'] },
    };
    await writeFile(cachePath, JSON.stringify(snapshot), 'utf8');

    const html = `<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>`;
    const js = 'console.log("no ops here")';

    const fetchMock = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
      const asString = String(url);
      if (asString.startsWith('https://x.com/')) {
        return new Response(html, { status: 200 });
      }
      if (asString.startsWith('https://abs.twimg.com/')) {
        return new Response(js, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const store = createRuntimeQueryIdStore({
      cachePath,
      ttlMs: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const info = await store.refresh(['CreateTweet']);
    expect(info?.snapshot.ids.CreateTweet).toBe('AAA');
  });

  // Review F9: callers learn whether discovery found anything from the store, not from comparing fetchedAt with a clock.
  it('refreshWithOutcome tells a found refresh from one that found nothing, whatever the cache date', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');
    const future = {
      fetchedAt: new Date(Date.now() + 3_600_000).toISOString(),
      ttlMs: 1000,
      ids: { Bookmarks: 'cached' },
      discovery: { pages: [], bundles: [] },
    };
    await writeFile(cachePath, JSON.stringify(future), 'utf8');
    let bundle = 'console.log("no ops here")';
    const fetchMock = vi.fn<(url: string | URL) => Promise<Response>>(async (url) =>
      String(url).startsWith('https://abs.twimg.com/')
        ? new Response(bundle, { status: 200 })
        : new Response('<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>'),
    );
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchMock as unknown as typeof fetch });

    const nothing = await store.refreshWithOutcome(['Bookmarks'], { force: true });
    expect(nothing._tag).toBe('NothingFound');
    expect(nothing.info?.snapshot).toEqual(future);
    expect(JSON.parse(await readFile(cachePath, 'utf8'))).toEqual(future);

    bundle = 'e.exports={queryId:"NEW",operationName:"Bookmarks"}';
    const found = await store.refreshWithOutcome(['Bookmarks'], { force: true });
    expect(found._tag).toBe('Refreshed');
    expect(found.info?.snapshot.ids).toEqual({ Bookmarks: 'NEW' });
    // Review round 2 F23: compare the saved snapshot, not ages computed at two moments (here the clock ticks between).
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now++);
    try {
      const again = await store.refresh(['Bookmarks']);
      expect(again?.snapshot).toEqual((await store.getSnapshotInfo())?.snapshot);
      expect(again?.snapshot).toEqual(found.info?.snapshot);
    } finally {
      clock.mockRestore();
    }
  });

  // Review round 2 F17: concurrent refreshes each report their own outcome. Different work runs one after another
  // against the shared cache; only the same operations with the same force share one refresh.
  describe('concurrent refreshes', () => {
    const bundleWithOnlyA = () => {
      let discoveries = 0;
      const fetchImpl = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
        if (String(url).startsWith('https://abs.twimg.com/')) {
          return new Response('e.exports={queryId:"OK",operationName:"A"}');
        }
        if (String(url) === 'https://x.com/?lang=en') {
          discoveries += 1;
        }
        return new Response('<script src="https://abs.twimg.com/responsive-web/client-web/a.js"></script>');
      });
      const cachePath = path.join(os.tmpdir(), `bird-test-${randomUUID()}`, 'query-ids.json');
      const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchImpl as unknown as typeof fetch });
      return { store, discoveries: () => discoveries };
    };

    it('reports Refreshed for the operation found and NothingFound for the other', async () => {
      const { store } = bundleWithOnlyA();
      const [a, b] = await Promise.all([
        store.refreshWithOutcome(['A'], { force: true }),
        store.refreshWithOutcome(['B'], { force: true }),
      ]);
      expect(a._tag).toBe('Refreshed');
      expect(a.info?.snapshot.ids).toEqual({ A: 'OK' });
      expect(b._tag).toBe('NothingFound');
      expect(b.info?.snapshot.ids).toEqual({ A: 'OK' });
    });

    it('does not answer a forced refresh with the StillFresh of a concurrent unforced one', async () => {
      const { store, discoveries } = bundleWithOnlyA();
      await store.refreshWithOutcome(['A'], { force: true });
      const [unforced, forced] = await Promise.all([
        store.refreshWithOutcome(['A']),
        store.refreshWithOutcome(['A'], { force: true }),
      ]);
      expect(unforced._tag).toBe('StillFresh');
      expect(forced._tag).toBe('Refreshed');
      expect(discoveries()).toBe(2);
    });

    it('shares one refresh between calls for the same operations and force', async () => {
      const { store, discoveries } = bundleWithOnlyA();
      const outcomes = await Promise.all([
        store.refreshWithOutcome(['A', 'B'], { force: true }),
        store.refreshWithOutcome(['B', 'A', 'A'], { force: true }),
      ]);
      expect(discoveries()).toBe(1);
      expect(outcomes[1]).toBe(outcomes[0]);
    });

    it('runs the refreshes queued after a failed one', async () => {
      // The first refresh fails on all four discovery pages; later ones succeed.
      let calls = 0;
      const fetchImpl = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
        calls += 1;
        if (calls <= 4) {
          throw new TypeError('fetch failed');
        }
        return String(url).startsWith('https://abs.twimg.com/')
          ? new Response('e.exports={queryId:"OK",operationName:"A"}')
          : new Response('<script src="https://abs.twimg.com/responsive-web/client-web/a.js"></script>');
      });
      const cachePath = path.join(os.tmpdir(), `bird-test-${randomUUID()}`, 'query-ids.json');
      const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchImpl as unknown as typeof fetch });
      const failing = store.refreshWithOutcome(['A'], { force: true });
      const next = store.refreshWithOutcome(['B'], { force: true });
      const after = store.refreshWithOutcome(['A']);
      await expect(failing).rejects.toThrow('fetch failed');
      await expect(next).resolves.toMatchObject({ _tag: 'NothingFound' });
      await expect(after).resolves.toMatchObject({ _tag: 'Refreshed' });
    });
  });

  it('throws when no bundles can be discovered', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const fetchMock = vi.fn<typeof fetch>(async () => new Response('nope', { status: 500 }));

    const store = createRuntimeQueryIdStore({
      cachePath,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(store.refresh(['CreateTweet'], { force: true })).rejects.toThrow(
      'No responsive-web client bundles found on x.com discovery pages (HTTP 500 for https://x.com/?lang=en: nope;',
    );
  });

  it('names the discovery page when its fetch fails without an HTTP response', async () => {
    const cachePath = path.join(os.tmpdir(), `bird-test-${randomUUID()}`, 'query-ids.json');
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed');
    });

    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(store.refresh(['CreateTweet'], { force: true })).rejects.toThrow(
      'https://x.com/?lang=en: fetch failed; https://x.com/explore: fetch failed;',
    );
  });

  it('names the x-web entry each page serves when no page links responsive-web bundles', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const fetchMock = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
      if (String(url).startsWith('https://x.com/')) {
        return new Response(X_WEB_PAGE_HTML, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchMock as unknown as typeof fetch });

    const refresh = store.refresh(['TweetDetail'], { force: true });
    await expect(refresh).rejects.toThrow(
      'https://x.com/explore serves the x-web app (entry-client-logged-out-E9koUlFE.js)',
    );
    await expect(refresh).rejects.toThrow(
      "The x-web app's Relay query IDs are not accepted by bird's GraphQL requests",
    );
    // The x-web chunks hold no usable IDs, so discovery must not download them.
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('https://x.com/'))).toBe(true);
  });
});
