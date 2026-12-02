import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { withFileLock } from './file-lock.js';
import { collectTargetQueryIds } from './query-id-extract.js';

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
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
  Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

/** Why one discovery page yielded no responsive-web client bundle. */
type DiscoveryPageOutcome =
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
class QueryIdDiscoveryError extends Error {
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
  /** When the oldest code in ids was fetched, so that the snapshot is fresh only when every code is. */
  fetchedAt: string;
  ttlMs: number;
  ids: Record<string, string>;
  /**
   * When each code was fetched. Files of older bird versions lack it; then every code dates from fetchedAt. Older
   * versions ignore it and read fetchedAt, the oldest time, so they never take an old code for a fresh one.
   */
  fetchedAtByOperation?: Record<string, string>;
  /**
   * The operations whose code was paired with the operation inside one object literal (query-id-extract.ts). Codes
   * kept from files of older bird versions, whose discovery could pair a name with a neighbour's code, are not listed.
   */
  verifiedOperations?: string[];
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
  /** The cached code of the operation only when it is listed in verifiedOperations; otherwise null. */
  getVerifiedQueryId: (operationName: string) => Promise<string | null>;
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

  const byOperation =
    record.fetchedAtByOperation && typeof record.fetchedAtByOperation === 'object'
      ? (record.fetchedAtByOperation as Record<string, unknown>)
      : {};
  const fetchedAtByOperation: Record<string, string> = {};
  for (const name of Object.keys(normalizedIds)) {
    const value = byOperation[name];
    if (typeof value === 'string') {
      fetchedAtByOperation[name] = value;
    }
  }

  const verifiedOperations = Array.isArray(record.verifiedOperations)
    ? record.verifiedOperations.filter((name): name is string => typeof name === 'string' && name in normalizedIds)
    : [];

  return {
    fetchedAt,
    ttlMs,
    ids: normalizedIds,
    ...(Object.keys(fetchedAtByOperation).length > 0 ? { fetchedAtByOperation } : {}),
    ...(verifiedOperations.length > 0 ? { verifiedOperations } : {}),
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
  // Write a new file and rename it over the old one, so that a reader never sees half a file.
  const tempPath = `${cachePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    await rename(tempPath, cachePath);
  } finally {
    await rm(tempPath, { force: true });
  }
}

const MAX_SYMLINKS = 40;

/**
 * The file a cache path stands for: symlinks are followed, also a last link whose target does not exist yet, so that
 * every alias of one cache shares its lock and the atomic replace updates the target instead of the link.
 */
async function resolveCacheFile(cachePath: string): Promise<string> {
  let current = cachePath;
  for (let hops = 0; hops < MAX_SYMLINKS; hops += 1) {
    let isLink: boolean;
    try {
      isLink = (await lstat(current)).isSymbolicLink();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
      // The file does not exist yet: resolve the folder it will be created in.
      const parent = path.dirname(current);
      return parent === current ? current : path.join(await resolveCacheFile(parent), path.basename(current));
    }
    if (!isLink) {
      return realpath(current);
    }
    current = path.resolve(path.dirname(current), await readlink(current));
  }
  throw new Error(`Too many symbolic links resolving the query ID cache path ${cachePath}`);
}

const timeOrOldest = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
};

/**
 * The snapshot a refresh writes: the codes found for the requested operations, dated fetchedAt (when their discovery
 * started) and verified, and the saved codes of the operations it was not asked for, each with its own fetch time and
 * verified only when the saved file listed it so. A requested operation that was not found loses its saved code:
 * bird then uses its baked-in code, as the query-ids command says.
 */
export function mergeRefreshedSnapshot(
  saved: RuntimeQueryIdSnapshot | null,
  requested: readonly string[],
  found: ReadonlyMap<string, string>,
  fetchedAt: string,
  ttlMs: number,
  discovery: RuntimeQueryIdSnapshot['discovery'],
): RuntimeQueryIdSnapshot {
  const targets = new Set(requested);
  const ids: Record<string, string> = {};
  const fetchedAtByOperation: Record<string, string> = {};
  const verifiedOperations: string[] = [];
  for (const [name, queryId] of Object.entries(saved?.ids ?? {})) {
    if (!targets.has(name) && saved) {
      ids[name] = queryId;
      fetchedAtByOperation[name] = saved.fetchedAtByOperation?.[name] ?? saved.fetchedAt;
      if (saved.verifiedOperations?.includes(name)) {
        verifiedOperations.push(name);
      }
    }
  }
  for (const name of requested) {
    const queryId = found.get(name);
    if (queryId) {
      ids[name] = queryId;
      fetchedAtByOperation[name] = fetchedAt;
      verifiedOperations.push(name);
    }
  }
  const oldest = Object.values(fetchedAtByOperation).reduce(
    (min, time) => (timeOrOldest(time) < timeOrOldest(min) ? time : min),
    fetchedAt,
  );
  return { fetchedAt: oldest, ttlMs, ids, fetchedAtByOperation, verifiedOperations, discovery };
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

async function fetchAndExtract(
  fetchImpl: typeof fetch,
  bundleUrls: string[],
  targets: Set<string>,
): Promise<Map<string, string>> {
  const discovered = new Map<string, string>();
  const CONCURRENCY = 6;

  for (let i = 0; i < bundleUrls.length; i += CONCURRENCY) {
    const chunk = bundleUrls.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (url) => {
        if (discovered.size === targets.size) {
          return;
        }
        try {
          const js = await fetchText(fetchImpl, url);
          collectTargetQueryIds(js, targets, discovered);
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

  const getVerifiedQueryId = async (operationName: string): Promise<string | null> => {
    const snapshot = await loadSnapshot();
    return snapshot?.verifiedOperations?.includes(operationName) ? (snapshot.ids[operationName] ?? null) : null;
  };

  const runRefresh = async (operationNames: string[], force: boolean): Promise<RuntimeQueryIdRefreshOutcome> => {
    const current = await getSnapshotInfo();
    if (!force && current?.isFresh) {
      return { _tag: 'StillFresh', info: current };
    }

    // Every code found below was fetched after this moment; dating them from it never makes an old code look fresh.
    const discoveryStartedAt = new Date().toISOString();
    const targets = new Set(operationNames);
    const bundleUrls = await discoverBundles(fetchImpl);
    const discovered = await fetchAndExtract(fetchImpl, bundleUrls, targets);
    if (discovered.size === 0) {
      return { _tag: 'NothingFound', info: current };
    }

    const discovery = {
      pages: [...DISCOVERY_PAGES],
      bundles: bundleUrls.map((url) => url.split('/').at(-1) ?? url),
    };
    // Another bird process may have saved codes since this one loaded the cache: merge with the file as it is now,
    // under the lock, so that no process writes over codes it did not refresh.
    const cacheFile = await resolveCacheFile(cachePath);
    await mkdir(path.dirname(cacheFile), { recursive: true });
    const snapshot = await withFileLock(`${cacheFile}.lock`, async () => {
      const latest = await readSnapshotFromDisk(cacheFile);
      const merged = mergeRefreshedSnapshot(latest, operationNames, discovered, discoveryStartedAt, ttlMs, discovery);
      await writeSnapshotToDisk(cacheFile, merged);
      return merged;
    });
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
    getVerifiedQueryId,
    refresh,
    refreshWithOutcome,
    clearMemory() {
      memorySnapshot = null;
      loadOnce = null;
    },
  };
}

export const runtimeQueryIds = createRuntimeQueryIdStore();
