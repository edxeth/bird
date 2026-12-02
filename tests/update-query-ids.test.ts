// The maintenance updater (scripts/update-query-ids.ts) writes the built-in codes in src/lib/query-ids.json. It runs
// here as a child process in a temporary folder, with fetch replaced by a local fake bundle; X is never contacted.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO = path.resolve(import.meta.dirname, '..');
const TSX = path.join(REPO, 'node_modules', '.bin', 'tsx');
const SCRIPT = path.join(REPO, 'scripts', 'update-query-ids.ts');
const PAGE = '<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>';

let sandbox: string | undefined;

afterEach(async () => {
  if (sandbox) {
    await rm(sandbox, { recursive: true, force: true });
    sandbox = undefined;
  }
});

/** Runs the updater against one fake bundle and returns the query-ids.json it wrote. */
async function runUpdater(bundle: string, existing: Record<string, string>): Promise<Record<string, string>> {
  sandbox = await mkdtemp(path.join(os.tmpdir(), 'bird-updater-'));
  const idsPath = path.join(sandbox, 'src', 'lib', 'query-ids.json');
  await mkdir(path.dirname(idsPath), { recursive: true });
  await writeFile(idsPath, JSON.stringify(existing));
  const fakeFetch = path.join(sandbox, 'fake-fetch.mjs');
  await writeFile(
    fakeFetch,
    `globalThis.fetch = async (url) => new Response(String(url).startsWith('https://x.com/') ? ${JSON.stringify(PAGE)} : ${JSON.stringify(bundle)});\n`,
  );
  const run = spawnSync(TSX, ['--import', pathToFileURL(fakeFetch).href, SCRIPT], { cwd: sandbox, encoding: 'utf8' });
  if (run.status !== 0) {
    throw new Error(`update-query-ids exited with ${run.status}: ${run.stderr}`);
  }
  return JSON.parse(await readFile(idsPath, 'utf8')) as Record<string, string>;
}

describe('update-query-ids', () => {
  // Closure review F2 (repro updater-follow.ts): the updater pairs a name only with the code of its own object, so
  // the built-in unfollow code never becomes the follow code of the next object.
  it('does not give the unfollow operation the code of a neighbouring object', async () => {
    const bundle =
      'var meta=[{operationName:"DestroyFriendship"},{queryId:"ROTATED_FOLLOW_CODE",operationName:"CreateFriendship"}];' +
      'e.exports={queryId:"OLDER_FOLLOW_CODE",operationName:"CreateFriendship"};';

    const ids = await runUpdater(bundle, { DestroyFriendship: 'KEPT_UNFOLLOW', CreateFriendship: 'KEPT_FOLLOW' });

    expect(ids.DestroyFriendship).toBe('KEPT_UNFOLLOW');
    expect(ids.CreateFriendship).toBe('OLDER_FOLLOW_CODE');
  });
});
