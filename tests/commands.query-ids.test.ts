import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerQueryIdsCommand } from '../src/commands/query-ids.js';
import { clearFeatureOverridesCache } from '../src/lib/runtime-features.js';
import { type RuntimeQueryIdSnapshotInfo, runtimeQueryIds } from '../src/lib/runtime-query-ids.js';

const ctx = { p: (kind: string) => `[${kind}] ` } as unknown as CliContext;
const FEATURE_FAILURE_REGEX = /\[err\] Refreshing feature overrides failed: .*\/dev\/null/;

function snapshotInfo(fetchedAt: string, ids: Record<string, string>): RuntimeQueryIdSnapshotInfo {
  return {
    cachePath: '/tmp/bird-query-ids-test.json',
    ageMs: 0,
    isFresh: true,
    snapshot: { fetchedAt, ttlMs: 60_000, ids, discovery: { pages: ['https://x.com/?lang=en'], bundles: ['main.js'] } },
  };
}

async function runQueryIdsFresh(): Promise<string> {
  const stderr: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    stderr.push(args.map(String).join(' '));
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const program = new Command();
  registerQueryIdsCommand(program, ctx);
  await program.parseAsync(['node', 'bird', 'query-ids', '--fresh']);
  return stderr.join('\n');
}

describe('query-ids --fresh', () => {
  beforeEach(() => {
    process.env.BIRD_FEATURES_CACHE = path.join(os.tmpdir(), `bird-features-${randomUUID()}.json`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    delete process.env.BIRD_FEATURES_CACHE;
    clearFeatureOverridesCache();
  });

  // Regression: a discovery failure crashed the command with an uncaught error and a stack trace.
  // (The command asks the store for refreshWithOutcome; refresh is its compatible wrapper.)
  it('reports a failed refresh with its cause on stderr and exits 1 instead of throwing', async () => {
    vi.spyOn(runtimeQueryIds, 'refreshWithOutcome').mockRejectedValue(
      new Error(
        'No responsive-web client bundles found on x.com discovery pages (HTTP 500 for https://x.com/?lang=en)',
      ),
    );
    vi.spyOn(runtimeQueryIds, 'getSnapshotInfo').mockResolvedValue(null);

    const stderr = await runQueryIdsFresh();

    expect(process.exitCode).toBe(1);
    expect(stderr).toContain('[err] Refreshing GraphQL query IDs for CreateTweet,');
    expect(stderr).toContain('failed: No responsive-web client bundles found on x.com discovery pages (HTTP 500');
  });

  it('exits 1 when the bundles held none of the requested operations and the cache stayed unchanged', async () => {
    const previous = snapshotInfo(new Date(0).toISOString(), { CreateTweet: 'OLD' });
    vi.spyOn(runtimeQueryIds, 'refreshWithOutcome').mockResolvedValue({ _tag: 'NothingFound', info: previous });
    vi.spyOn(runtimeQueryIds, 'getSnapshotInfo').mockResolvedValue(previous);

    const stderr = await runQueryIdsFresh();

    expect(process.exitCode).toBe(1);
    expect(stderr).toContain('none of these operations were found in the client bundles; the cache is unchanged.');
  });

  // Review F9: the status comes from what discovery found, not from clock times; an unchanged cache dated in the
  // future (after a clock correction) is still a failure. refresh is mocked too, with what the store returns for it.
  it('exits 1 when nothing was found even though the unchanged cache is dated in the future', async () => {
    const future = snapshotInfo(new Date(Date.now() + 3_600_000).toISOString(), { Bookmarks: 'cached' });
    vi.spyOn(runtimeQueryIds, 'refreshWithOutcome').mockResolvedValue({ _tag: 'NothingFound', info: future });
    vi.spyOn(runtimeQueryIds, 'refresh').mockResolvedValue(future);
    vi.spyOn(runtimeQueryIds, 'getSnapshotInfo').mockResolvedValue(future);

    const stderr = await runQueryIdsFresh();

    expect(process.exitCode).toBe(1);
    expect(stderr).toContain('none of these operations were found in the client bundles; the cache is unchanged.');
  });

  // Review F8: a failing feature-cache write must not hide the discovery failure or escape as a stack trace.
  it('reports both a discovery failure and a feature-cache failure and exits 1 without throwing', async () => {
    process.env.BIRD_FEATURES_CACHE = '/dev/null/bird-features.json';
    const discoveryError = new Error('No responsive-web client bundles found on x.com discovery pages (no bundle)');
    vi.spyOn(runtimeQueryIds, 'refreshWithOutcome').mockRejectedValue(discoveryError);
    vi.spyOn(runtimeQueryIds, 'refresh').mockRejectedValue(discoveryError);
    vi.spyOn(runtimeQueryIds, 'getSnapshotInfo').mockResolvedValue(null);

    const stderr = await runQueryIdsFresh();

    expect(process.exitCode).toBe(1);
    expect(stderr).toContain('failed: No responsive-web client bundles found on x.com discovery pages (no bundle)');
    expect(stderr).toMatch(FEATURE_FAILURE_REGEX);
    expect(stderr).not.toContain('    at ');
  });

  it('names the requested operations that the refresh did not find', async () => {
    const ids = {
      CreateTweet: 'A',
      CreateRetweet: 'B',
      FavoriteTweet: 'C',
      TweetDetail: 'D',
      SearchTimeline: 'E',
      UserArticlesTweets: 'F',
      Following: 'G',
      Followers: 'H',
    };
    const refreshed = snapshotInfo(new Date(Date.now() + 1000).toISOString(), ids);
    vi.spyOn(runtimeQueryIds, 'refreshWithOutcome').mockResolvedValue({ _tag: 'Refreshed', info: refreshed });
    vi.spyOn(runtimeQueryIds, 'getSnapshotInfo').mockResolvedValue(refreshed);

    const stderr = await runQueryIdsFresh();

    expect(process.exitCode).toBeUndefined();
    expect(stderr).toContain('[warn] Not found in the client bundles: Bookmarks, Likes;');
  });
});
