import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const DEFAULT_CACHE_FILENAME = 'query-ids-cache.json';
const DEFAULT_TTL_MS: number = 24 * 60 * 60 * 1000;

const DISCOVERY_PAGES: string[] = [
  'https://x.com/?lang=en',
  'https://x.com/explore',
  'https://x.com/notifications',
  'https://x.com/settings/profile',
];

// Legacy responsive-web bundles. Since late 2026 x.com serves the x-web (Vite/Relay) app instead, but the
// responsive-web service is still deployed, and only these bundles carry query IDs that bird's GraphQL requests accept.
const BUNDLE_URL_REGEX = /https:\/\/abs\.twimg\.com\/responsive-web\/client-web(?:-legacy)?\/[A-Za-z0-9.-]+\.js/g;
// Entry module of the x-web app. Its Relay persisted query IDs belong to different query documents: sent with
// bird's variables they fail with HTTP 422 GRAPHQL_VALIDATION_FAILED (checked live 2026-12-02), so they are not used.
const X_WEB_ENTRY_REGEX = /https:\/\/abs\.twimg\.com\/x-web\/[A-Za-z0-9/_.-]+\.js/;
const QUERY_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

const OPERATION_PATTERNS = [
  {
    regex: /e\.exports=\{queryId\s*:\s*["']([^"']+)["']\s*,\s*operationName\s*:\s*["']([^"']+)["']/gs,
    operationGroup: 2,
    queryIdGroup: 1,
  },
  {
    regex: /e\.exports=\{operationName\s*:\s*["']([^"']+)["']\s*,\s*queryId\s*:\s*["']([^"']+)["']/gs,
    operationGroup: 1,
    queryIdGroup: 2,
  },
  {
    regex: /operationName\s*[:=]\s*["']([^"']+)["'](.{0,4000}?)queryId\s*[:=]\s*["']([^"']+)["']/gs,
    operationGroup: 1,
    queryIdGroup: 3,
  },
  {
    regex: /queryId\s*[:=]\s*["']([^"']+)["'](.{0,4000}?)operationName\s*[:=]\s*["']([^"']+)["']/gs,
    operationGroup: 3,
    queryIdGroup: 1,
  },
] as const;

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
  Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

/** Why one discovery page yielded no responsive-web client bundle. */
export type DiscoveryPageOutcome =
  | { readonly _tag: 'FetchFailed'; readonly page: string; readonly message: string }
  | { readonly _tag: 'ServesXWeb'; readonly page: string; readonly entry: string }
  | { readonly _tag: 'NoBundle'; readonly page: string };

function describePageOutcome(outcome: DiscoveryPageOutcome): string {
  switch (outcome._tag) {
    case 'FetchFailed':
      return outcome.message.includes(outcome.page) ? outcome.message : `${outcome.page}: ${outcome.message}`;
    case 'ServesXWeb':
      return `${outcome.page} serves the x-web app (${outcome.entry})`;
    case 'NoBundle':
      return `${outcome.page} links no client bundle`;
  }
}

/** Refreshing query IDs failed because no discovery page linked a client bundle that holds usable query IDs. */
export class QueryIdDiscoveryError extends Error {
  /** Stable tag for callers that branch on the failure kind. */
  readonly _tag = 'QueryIdDiscoveryError' as const;

  /**
   * @param pageOutcomes - Why each discovery page yielded no bundle.
   */
  constructor(readonly pageOutcomes: readonly DiscoveryPageOutcome[]) {
    const servesXWeb = pageOutcomes.some((outcome) => outcome._tag === 'ServesXWeb');
    super(
      `No responsive-web client bundles found on x.com discovery pages (${pageOutcomes.map(describePageOutcome).join('; ')}).${
        servesXWeb
          ? " The x-web app's Relay query IDs are not accepted by bird's GraphQL requests, so they are not used."
          : ''
      }`,
    );
    this.name = 'QueryIdDiscoveryError';
  }
}

export type RuntimeQueryIdSnapshot = {
  fetchedAt: string;
  ttlMs: number;
  ids: Record<string, string>;
  discovery: {
    pages: string[];
    bundles: string[];
  };
};

export type RuntimeQueryIdSnapshotInfo = {
  snapshot: RuntimeQueryIdSnapshot;
  cachePath: string;
  ageMs: number;
  isFresh: boolean;
};

/**
 * What a refresh did. Refreshed: the bundles held at least one requested operation and the cache was rewritten.
 * StillFresh: the cache was fresh and no refresh was forced. NothingFound: the bundles held none of the requested
 * operations; the cache is unchanged and info is the previous snapshot, or null when there is none.
 */
export type RuntimeQueryIdRefreshOutcome =
  | { readonly _tag: 'Refreshed'; readonly info: RuntimeQueryIdSnapshotInfo }
  | { readonly _tag: 'StillFresh'; readonly info: RuntimeQueryIdSnapshotInfo }
  | { readonly _tag: 'NothingFound'; readonly info: RuntimeQueryIdSnapshotInfo | null };

export type RuntimeQueryIdsOptions = {
  cachePath?: string;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
};

export type RuntimeQueryIdStore = {
  cachePath: string;
  ttlMs: number;
  getSnapshotInfo: () => Promise<RuntimeQueryIdSnapshotInfo | null>;
  getQueryId: (operationName: string) => Promise<string | null>;
  /** The snapshot after the refresh; when nothing was found, the previous snapshot (or null). */
  refresh: (operationNames: string[], opts?: { force?: boolean }) => Promise<RuntimeQueryIdSnapshotInfo | null>;
  /** Like refresh, but also says whether the bundles held any of the operations. */
  refreshWithOutcome: (operationNames: string[], opts?: { force?: boolean }) => Promise<RuntimeQueryIdRefreshOutcome>;
  clearMemory: () => void;
};

async function fetchText(fetchImpl: typeof fetch, url: string): Promise<string> {
  const response = await fetchImpl(url, { headers: HEADERS });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status} for ${url}: ${body.slice(0, 120)}`);
  }
  return response.text();
}

function resolveDefaultCachePath(): string {
  const override = process.env.BIRD_QUERY_IDS_CACHE;
  if (override && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(homedir(), '.config', 'bird', DEFAULT_CACHE_FILENAME);
}

function parseSnapshot(raw: unknown): RuntimeQueryIdSnapshot | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const fetchedAt = typeof record.fetchedAt === 'string' ? record.fetchedAt : null;
  const ttlMs = typeof record.ttlMs === 'number' && Number.isFinite(record.ttlMs) ? record.ttlMs : null;
  const ids = record.ids && typeof record.ids === 'object' ? (record.ids as Record<string, unknown>) : null;
  const discovery =
    record.discovery && typeof record.discovery === 'object' ? (record.discovery as Record<string, unknown>) : null;

  if (!fetchedAt || !ttlMs || !ids || !discovery) {
    return null;
  }
  const pages = Array.isArray(discovery.pages) ? discovery.pages : null;
  const bundles = Array.isArray(discovery.bundles) ? discovery.bundles : null;
  if (!pages || !bundles) {
    return null;
  }

  const normalizedIds: Record<string, string> = {};
  for (const [key, value] of Object.entries(ids)) {
    if (typeof value === 'string' && value.trim().length > 0) {
      normalizedIds[key] = value.trim();
    }
  }

  return {
    fetchedAt,
    ttlMs,
    ids: normalizedIds,
    discovery: {
      pages: pages.filter((p) => typeof p === 'string') as string[],
      bundles: bundles.filter((b) => typeof b === 'string') as string[],
    },
  };
}

async function readSnapshotFromDisk(cachePath: string): Promise<RuntimeQueryIdSnapshot | null> {
  try {
    const raw = await readFile(cachePath, 'utf8');
    return parseSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeSnapshotToDisk(cachePath: string, snapshot: RuntimeQueryIdSnapshot): Promise<void> {
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
}

async function discoverBundles(fetchImpl: typeof fetch): Promise<string[]> {
  const bundles = new Set<string>();
  const pageOutcomes: DiscoveryPageOutcome[] = [];
  for (const page of DISCOVERY_PAGES) {
    let html: string;
    try {
      html = await fetchText(fetchImpl, page);
    } catch (error) {
      // Other pages often work; the failure is reported only when no page yields bundles.
      pageOutcomes.push({ _tag: 'FetchFailed', page, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const before = bundles.size;
    for (const match of html.matchAll(BUNDLE_URL_REGEX)) {
      bundles.add(match[0]);
    }
    if (bundles.size === before) {
      const xWebEntry = X_WEB_ENTRY_REGEX.exec(html)?.[0];
      pageOutcomes.push(
        xWebEntry
          ? { _tag: 'ServesXWeb', page, entry: xWebEntry.split('/').at(-1) ?? xWebEntry }
          : { _tag: 'NoBundle', page },
      );
    }
  }
  const discovered = [...bundles];
  if (discovered.length === 0) {
    throw new QueryIdDiscoveryError(pageOutcomes);
  }
  return discovered;
}

function extractOperations(
  bundleContents: string,
  bundleLabel: string,
  targets: Set<string>,
  discovered: Map<string, { queryId: string; bundle: string }>,
): void {
  for (const pattern of OPERATION_PATTERNS) {
    pattern.regex.lastIndex = 0;
    while (true) {
      const match = pattern.regex.exec(bundleContents);
      if (match === null) {
        break;
      }
      const operationName = match[pattern.operationGroup];
      const queryId = match[pattern.queryIdGroup];
      if (!operationName || !queryId) {
        continue;
      }
      if (!targets.has(operationName)) {
        continue;
      }
      if (!QUERY_ID_REGEX.test(queryId)) {
        continue;
      }
      if (discovered.has(operationName)) {
        continue;
      }
      discovered.set(operationName, { queryId, bundle: bundleLabel });
      if (discovered.size === targets.size) {
        return;
      }
    }
  }
}

async function fetchAndExtract(
  fetchImpl: typeof fetch,
  bundleUrls: string[],
  targets: Set<string>,
): Promise<Map<string, { queryId: string; bundle: string }>> {
  const discovered = new Map<string, { queryId: string; bundle: string }>();
  const CONCURRENCY = 6;

  for (let i = 0; i < bundleUrls.length; i += CONCURRENCY) {
    const chunk = bundleUrls.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (url) => {
        if (discovered.size === targets.size) {
          return;
        }
        const label = url.split('/').at(-1) ?? url;
        try {
          const js = await fetchText(fetchImpl, url);
          extractOperations(js, label, targets, discovered);
        } catch {
          // ignore failed bundles
        }
      }),
    );
    if (discovered.size === targets.size) {
      break;
    }
  }

  return discovered;
}

export function createRuntimeQueryIdStore(options: RuntimeQueryIdsOptions = {}): RuntimeQueryIdStore {
  const fetchImpl = options.fetchImpl ?? fetch;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const cachePath = options.cachePath ? path.resolve(options.cachePath) : resolveDefaultCachePath();

  let memorySnapshot: RuntimeQueryIdSnapshot | null = null;
  let loadOnce: Promise<RuntimeQueryIdSnapshot | null> | null = null;
  // Refreshes run one after another against the shared cache, each judging the cache as the previous one left it.
  // A call joins a pending refresh only when it asks for the same work: the same operations and the same force.
  const pendingRefreshes = new Map<string, Promise<RuntimeQueryIdRefreshOutcome>>();
  let refreshQueue: Promise<unknown> = Promise.resolve();

  const loadSnapshot = async (): Promise<RuntimeQueryIdSnapshot | null> => {
    if (memorySnapshot) {
      return memorySnapshot;
    }
    if (!loadOnce) {
      loadOnce = (async () => {
        const fromDisk = await readSnapshotFromDisk(cachePath);
        memorySnapshot = fromDisk;
        return fromDisk;
      })();
    }
    return loadOnce;
  };

  const snapshotInfo = (snapshot: RuntimeQueryIdSnapshot): RuntimeQueryIdSnapshotInfo => {
    const fetchedAtMs = new Date(snapshot.fetchedAt).getTime();
    const ageMs = Number.isFinite(fetchedAtMs) ? Math.max(0, Date.now() - fetchedAtMs) : Number.POSITIVE_INFINITY;
    const effectiveTtl = Number.isFinite(snapshot.ttlMs) ? snapshot.ttlMs : ttlMs;
    const isFresh = ageMs <= effectiveTtl;
    return { snapshot, cachePath, ageMs, isFresh };
  };

  const getSnapshotInfo = async (): Promise<RuntimeQueryIdSnapshotInfo | null> => {
    const snapshot = await loadSnapshot();
    return snapshot ? snapshotInfo(snapshot) : null;
  };

  const getQueryId = async (operationName: string): Promise<string | null> => {
    const info = await getSnapshotInfo();
    if (!info) {
      return null;
    }
    return info.snapshot.ids[operationName] ?? null;
  };

  const runRefresh = async (operationNames: string[], force: boolean): Promise<RuntimeQueryIdRefreshOutcome> => {
    const current = await getSnapshotInfo();
    if (!force && current?.isFresh) {
      return { _tag: 'StillFresh', info: current };
    }

    const targets = new Set(operationNames);
    const bundleUrls = await discoverBundles(fetchImpl);
    const discovered = await fetchAndExtract(fetchImpl, bundleUrls, targets);
    if (discovered.size === 0) {
      return { _tag: 'NothingFound', info: current };
    }

    const ids: Record<string, string> = {};
    for (const name of operationNames) {
      const entry = discovered.get(name);
      if (entry?.queryId) {
        ids[name] = entry.queryId;
      }
    }

    const snapshot: RuntimeQueryIdSnapshot = {
      fetchedAt: new Date().toISOString(),
      ttlMs,
      ids,
      discovery: {
        pages: [...DISCOVERY_PAGES],
        bundles: bundleUrls.map((url) => url.split('/').at(-1) ?? url),
      },
    };

    await writeSnapshotToDisk(cachePath, snapshot);
    memorySnapshot = snapshot;

    return { _tag: 'Refreshed', info: snapshotInfo(snapshot) };
  };

  const refreshWithOutcome = async (
    operationNames: string[],
    opts: { force?: boolean } = {},
  ): Promise<RuntimeQueryIdRefreshOutcome> => {
    const force = opts.force ?? false;
    const key = JSON.stringify([force, [...new Set(operationNames)].sort((left, right) => left.localeCompare(right))]);
    const pending = pendingRefreshes.get(key);
    if (pending) {
      return pending;
    }
    const run = refreshQueue.then(() => runRefresh(operationNames, force));
    // A failed refresh does not stop the ones queued after it; its caller gets the error.
    refreshQueue = run.catch(() => undefined);
    const tracked = run.finally(() => {
      pendingRefreshes.delete(key);
    });
    pendingRefreshes.set(key, tracked);
    return tracked;
  };

  const refresh = async (
    operationNames: string[],
    opts: { force?: boolean } = {},
  ): Promise<RuntimeQueryIdSnapshotInfo | null> => (await refreshWithOutcome(operationNames, opts)).info;

  return {
    cachePath,
    ttlMs,
    getSnapshotInfo,
    getQueryId,
    refresh,
    refreshWithOutcome,
    clearMemory() {
      memorySnapshot = null;
      loadOnce = null;
    },
  };
}

export const runtimeQueryIds = createRuntimeQueryIdStore();
