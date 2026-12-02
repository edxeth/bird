import type { Command } from 'commander';
import { type CliContext, commandHelpText } from '../cli/shared.js';
import {
  type FeatureOverrides,
  getFeatureOverridesSnapshot,
  refreshFeatureOverridesCache,
} from '../lib/runtime-features.js';
import { type RuntimeQueryIdRefreshOutcome, runtimeQueryIds } from '../lib/runtime-query-ids.js';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
    .summary('Show or refresh the cached X GraphQL query IDs')
    .description(
      [
        'X addresses each GraphQL operation by a query ID that changes over time. bird ships IDs, caches newer ones (it refreshes them by itself after an HTTP 404) and shows the cache here.',
        'Run --fresh when cookie commands keep failing with 404 errors. Login: not needed.',
        '--fresh exits 1 when the refresh fails; bird then keeps its cached or built-in IDs.',
      ].join('\n'),
    )
    .option('--json', 'Output as a JSON object (cachePath, fetchedAt, isFresh, ids, ...)')
    .option('--fresh', 'Force refresh (downloads X client bundles)', false)
    .addHelpText('after', () => commandHelpText(ctx, [], [['bird query-ids --json', 'The cached IDs as JSON']]))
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
        let outcome: RuntimeQueryIdRefreshOutcome | undefined;
        let queryIdFailure: string | undefined;
        try {
          outcome = await runtimeQueryIds.refreshWithOutcome(operations, { force: true });
          if (outcome._tag === 'NothingFound') {
            queryIdFailure = 'none of these operations were found in the client bundles; the cache is unchanged.';
          }
        } catch (error) {
          queryIdFailure = errorMessage(error);
        }
        // The feature-override refresh is independent: its failure is reported next to a query ID failure, not
        // instead of it.
        console.error(`${ctx.p('info')}Refreshing feature overrides…`);
        let featureFailure: string | undefined;
        try {
          await refreshFeatureOverridesCache();
        } catch (error) {
          featureFailure = errorMessage(error);
        }

        if (queryIdFailure === undefined) {
          const ids = outcome?.info?.snapshot.ids ?? {};
          const missing = operations.filter((name) => !ids[name]);
          if (missing.length > 0) {
            console.error(
              `${ctx.p('warn')}Not found in the client bundles: ${missing.join(', ')}; bird uses its baked-in query IDs for these.`,
            );
          }
        } else {
          console.error(
            `${ctx.p('err')}Refreshing GraphQL query IDs for ${operations.join(', ')} failed: ${queryIdFailure}`,
          );
          console.error(`${ctx.p('info')}bird keeps using its cached or baked-in query IDs.`);
        }
        if (featureFailure !== undefined) {
          console.error(`${ctx.p('err')}Refreshing feature overrides failed: ${featureFailure}`);
        }
        if (queryIdFailure !== undefined || featureFailure !== undefined) {
          process.exitCode = 1;
          return;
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
