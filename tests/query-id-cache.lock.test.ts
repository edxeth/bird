// Closure review F4: the cache lock is owned exclusively. Two bird processes are two stores in this test; file-system
// calls are scheduled through a wrapper of node:fs/promises, as in the reviewer's repro stale-takeover.ts.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type * as FsPromises from 'node:fs/promises';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeQueryIdStore } from '../src/lib/runtime-query-ids.js';

type Hooks = {
  /** Runs before a tagged caller removes or moves the lock file. */
  beforeLockRemoval?: (who: string) => Promise<void>;
  /** Runs after a tagged caller that holds the lock has read the cache file. */
  afterCacheRead?: (who: string) => Promise<void>;
};

const scheduling = vi.hoisted(() => ({
  hooks: {} as Hooks,
  cachePath: '',
  acquired: new Set<string>(),
  who: undefined as undefined | (() => string | undefined),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>();
  const lockPath = () => `${scheduling.cachePath}.lock`;
  const who = () => scheduling.who?.();
  const removing = async (target: unknown) => {
    const caller = who();
    if (caller && target === lockPath() && scheduling.hooks.beforeLockRemoval) {
      await scheduling.hooks.beforeLockRemoval(caller);
    }
  };
  const acquiredBy = (target: unknown) => {
    const caller = who();
    if (caller && target === lockPath()) {
      scheduling.acquired.add(caller);
    }
  };
  const wrapped = {
    rm: async (...args: Parameters<typeof real.rm>) => {
      await removing(args[0]);
      return real.rm(...args);
    },
    unlink: async (...args: Parameters<typeof real.unlink>) => {
      await removing(args[0]);
      return real.unlink(...args);
    },
    rename: async (...args: Parameters<typeof real.rename>) => {
      await removing(args[0]);
      return real.rename(...args);
    },
    link: async (...args: Parameters<typeof real.link>) => {
      await real.link(...args);
      acquiredBy(args[1]);
    },
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args);
      if (args[1] === 'wx') {
        acquiredBy(args[0]);
      }
      return handle;
    },
    readFile: (async (...args: Parameters<typeof real.readFile>) => {
      const contents = await real.readFile(...args);
      const caller = who();
      if (caller && args[0] === scheduling.cachePath && scheduling.acquired.has(caller)) {
        await scheduling.hooks.afterCacheRead?.(caller);
      }
      return contents;
    }) as typeof real.readFile,
  };
  return { ...real, ...wrapped, default: { ...real, ...wrapped } };
});

const tag = new AsyncLocalStorage<string>();
scheduling.who = () => tag.getStore();

const OLD_SNAPSHOT = {
  fetchedAt: '2000-01-01T00:00:00.000Z',
  ttlMs: 86_400_000,
  ids: { Old: 'OLD' },
  discovery: { pages: [], bundles: [] },
};
const PAGE = '<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>';
const serving = (operation: string, code: string) =>
  (async (url: string | URL) =>
    new Response(
      String(url).startsWith('https://x.com/') ? PAGE : `e.exports={queryId:"${code}",operationName:"${operation}"}`,
    )) as typeof fetch;

function gate(): { wait: Promise<void>; open: () => void } {
  let open = () => undefined as void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A cache with OLD saved in it and a lock file with the given owner, last changed a minute ago. */
async function cacheWithLock(owner: { pid: number; host: string; token: string }): Promise<string> {
  const cachePath = path.join(os.tmpdir(), `bird-lock-${randomUUID()}`, 'query-ids.json');
  scheduling.cachePath = cachePath;
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(OLD_SNAPSHOT));
  await writeFile(`${cachePath}.lock`, JSON.stringify(owner));
  const minuteAgo = new Date(Date.now() - 60_000);
  await utimes(`${cachePath}.lock`, minuteAgo, minuteAgo);
  return cachePath;
}

/** The pid of a process that has exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '0']);
  return child.pid;
}

const savedIds = async (cachePath: string) =>
  (JSON.parse(await readFile(cachePath, 'utf8')) as { ids: Record<string, string> }).ids;

afterEach(async () => {
  scheduling.hooks = {};
  scheduling.acquired.clear();
  if (scheduling.cachePath) {
    await rm(path.dirname(scheduling.cachePath), { recursive: true, force: true });
  }
});

describe('query ID cache lock', () => {
  // Repro stale-takeover.ts: A judges the dead owner's lock stale and pauses; B takes the lock over and reads the
  // cache; A resumes. A must not take B's live lock, so both codes end up in the file.
  it('two processes that take over one dead lock do not both enter the read-merge-write', async () => {
    const cachePath = await cacheWithLock({ pid: deadPid(), host: os.hostname(), token: 'dead' });
    const aPaused = gate();
    const resumeA = gate();
    const bRead = gate();
    const resumeB = gate();
    let pausedA = false;
    let pausedB = false;
    scheduling.hooks = {
      beforeLockRemoval: async (who) => {
        if (who === 'A' && !pausedA && !scheduling.acquired.has('A')) {
          pausedA = true;
          aPaused.open();
          await resumeA.wait;
        }
      },
      afterCacheRead: async (who) => {
        if (who === 'B' && !pausedB) {
          pausedB = true;
          bRead.open();
          await resumeB.wait;
        }
      },
    };
    const a = createRuntimeQueryIdStore({ cachePath, fetchImpl: serving('CreateTweet', 'AAA') });
    const b = createRuntimeQueryIdStore({ cachePath, fetchImpl: serving('HomeTimeline', 'BBB') });

    const runA = tag.run('A', () => a.refreshWithOutcome(['CreateTweet'], { force: true }));
    await aPaused.wait;
    const runB = tag.run('B', () => b.refreshWithOutcome(['HomeTimeline'], { force: true }));
    await bRead.wait;
    resumeA.open();
    await sleep(200);
    resumeB.open();
    await Promise.all([runA, runB]);

    expect(await savedIds(cachePath)).toEqual({ Old: 'OLD', CreateTweet: 'AAA', HomeTimeline: 'BBB' });
  });

  // A lock older than any timeout is still owned while its owner lives, and an owner on another host cannot be
  // checked, so it is never taken over: the refresh waits until the owner removes the lock.
  it.each([
    ['a live process on this host', { pid: process.pid, host: os.hostname(), token: 'live' }],
    ['a process on another host', { pid: 1, host: `not-${os.hostname()}`, token: 'remote' }],
  ])('waits for a lock held by %s, however old', async (_label, owner) => {
    const cachePath = await cacheWithLock(owner);
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: serving('CreateTweet', 'NEW') });

    const refresh = store.refreshWithOutcome(['CreateTweet'], { force: true });
    await sleep(300);
    expect(await savedIds(cachePath)).toEqual({ Old: 'OLD' });
    expect(JSON.parse(await readFile(`${cachePath}.lock`, 'utf8'))).toEqual(owner);

    await rm(`${cachePath}.lock`);
    await refresh;
    expect(await savedIds(cachePath)).toEqual({ Old: 'OLD', CreateTweet: 'NEW' });
  });

  // An earlier holder never removes a lock that is no longer its own.
  it('a holder whose lock was replaced leaves the new lock in place', async () => {
    const cachePath = await cacheWithLock({ pid: deadPid(), host: os.hostname(), token: 'dead' });
    await rm(`${cachePath}.lock`);
    const successor = { pid: process.pid, host: os.hostname(), token: 'successor' };
    scheduling.hooks = {
      afterCacheRead: async (who) => {
        if (who === 'A') {
          await writeFile(`${cachePath}.lock`, JSON.stringify(successor));
        }
      },
    };
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: serving('CreateTweet', 'NEW') });

    await tag.run('A', () => store.refreshWithOutcome(['CreateTweet'], { force: true }));

    expect(JSON.parse(await readFile(`${cachePath}.lock`, 'utf8'))).toEqual(successor);
  });
});
