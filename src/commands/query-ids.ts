import type { Command } from 'commander';
import type { CliContext } from '../cli/shared.js';
import {
  type FeatureOverrides,
  getFeatureOverridesSnapshot,
  refreshFeatureOverridesCache,
} from '../lib/runtime-features.js';
import { runtimeQueryIds } from '../lib/runtime-query-ids.js';

function countFeatureOverrides(overrides: FeatureOverrides): number {
  let count = 0;
  if (overrides.global) {
    count += Object.keys(overrides.global).length;
  }
  if (overrides.sets) {
    for (const setOverrides of Object.values(overrides.sets)) {
      count += Object.keys(setOverrides).length;
    }
  }
  return count;
}

export function registerQueryIdsCommand(program: Command, ctx: CliContext): void {
  program
    .command('query-ids')
    .description('Show or refresh cached Twitter GraphQL query IDs')
    .option('--json', 'Output as JSON')
    .option('--fresh', 'Force refresh (downloads X client bundles)', false)
    .action(async (cmdOpts: { json?: boolean; fresh?: boolean }) => {
      const operations = [
        'CreateTweet',
        'CreateRetweet',
        'FavoriteTweet',
        'TweetDetail',
        'SearchTimeline',
        'UserArticlesTweets',
        'Bookmarks',
        'Following',
        'Followers',
        'Likes',
      ];

      if (cmdOpts.fresh) {
        console.error(`${ctx.p('info')}Refreshing GraphQL query IDs…`);
        const startedAtMs = Date.now();
        let refreshed: Awaited<ReturnType<typeof runtimeQueryIds.refresh>> = null;
        let refreshError: string | null = null;
        try {
          refreshed = await runtimeQueryIds.refresh(operations, { force: true });
        } catch (error) {
          refreshError = error instanceof Error ? error.message : String(error);
        }
        console.error(`${ctx.p('info')}Refreshing feature overrides…`);
        await refreshFeatureOverridesCache();

        let failure = refreshError;
        if (failure === null && (!refreshed || Date.parse(refreshed.snapshot.fetchedAt) < startedAtMs)) {
          // refresh() returns the previous snapshot (or null) when the bundles held none of the operations.
          failure = 'none of these operations were found in the client bundles; the cache is unchanged.';
        }
        if (failure !== null) {
          console.error(`${ctx.p('err')}Refreshing GraphQL query IDs for ${operations.join(', ')} failed: ${failure}`);
          console.error(`${ctx.p('info')}bird keeps using its cached or baked-in query IDs.`);
          process.exitCode = 1;
          return;
        }
        const missing = operations.filter((name) => !refreshed?.snapshot.ids[name]);
        if (missing.length > 0) {
          console.error(
            `${ctx.p('warn')}Not found in the client bundles: ${missing.join(', ')}; bird uses its baked-in query IDs for these.`,
          );
        }
      }

      const featureSnapshot = getFeatureOverridesSnapshot();
      const info = await runtimeQueryIds.getSnapshotInfo();
      if (!info) {
        if (cmdOpts.json) {
          console.log(
            JSON.stringify(
              {
                cached: false,
                cachePath: runtimeQueryIds.cachePath,
                featuresPath: featureSnapshot.cachePath,
                features: featureSnapshot.overrides,
              },
              null,
              2,
            ),
          );
          return;
        }
        console.log(`${ctx.p('warn')}No cached query IDs yet.`);
        console.log(`${ctx.p('info')}Run: bird query-ids --fresh`);
        console.log(`features_path: ${featureSnapshot.cachePath}`);
        return;
      }

      if (cmdOpts.json) {
        console.log(
          JSON.stringify(
            {
              cached: true,
              cachePath: info.cachePath,
              fetchedAt: info.snapshot.fetchedAt,
              isFresh: info.isFresh,
              ageMs: info.ageMs,
              ids: info.snapshot.ids,
              discovery: info.snapshot.discovery,
              featuresPath: featureSnapshot.cachePath,
              features: featureSnapshot.overrides,
            },
            null,
            2,
          ),
        );
        return;
      }

      console.log(`${ctx.p('ok')}GraphQL query IDs cached`);
      console.log(`path: ${info.cachePath}`);
      console.log(`fetched_at: ${info.snapshot.fetchedAt}`);
      console.log(`fresh: ${info.isFresh ? 'yes' : 'no'}`);
      console.log(`ops: ${Object.keys(info.snapshot.ids).length}`);
      console.log(`features_path: ${featureSnapshot.cachePath}`);
      console.log(`features: ${countFeatureOverrides(featureSnapshot.overrides)}`);
    });
}
