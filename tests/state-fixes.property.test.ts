import { Command } from 'commander';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialTransition, transition } from 'xstate';
import type { CliContext } from '../src/cli/shared.js';
import { registerFollowCommands } from '../src/commands/follow.js';
import { deleteItemMachine, deletionStatus, lookUpStatus } from '../src/lib/delete-item-machine.js';
import type { DeleteItemStatus } from '../src/lib/delete-plan.js';
import { mergeRefreshedSnapshot, type RuntimeQueryIdSnapshot } from '../src/lib/runtime-query-ids.js';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

// Property tests for the state fixes of the review (F8). Each oracle is written here from the owner's decisions and
// the help text, not from the code under test.
const RUNS = { numRuns: 200, seed: 20261202 };
const ASYNC_RUNS = { numRuns: 60, seed: 20261202 };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('delete machine (property)', () => {
  type Event =
    | 'CONFIRM'
    | 'FOUND_OWN'
    | 'FOUND_EXCLUDED'
    | 'LOOK_UP_FAILS'
    | 'X_ACCEPTS'
    | 'X_REFUSES'
    | 'ITS_REPOST_STAYS';
  const EVENTS: readonly Event[] = [
    'CONFIRM',
    'FOUND_OWN',
    'FOUND_EXCLUDED',
    'LOOK_UP_FAILS',
    'X_ACCEPTS',
    'X_REFUSES',
    'ITS_REPOST_STAYS',
  ];
  const LOOK_UP_TARGET = { FOUND_OWN: 'planned', FOUND_EXCLUDED: 'skipped', LOOK_UP_FAILS: 'failed' } as const;

  // The oracle: a post is looked up once; only a real run (CONFIRM) sends a listed post to X; an end stays.
  const oracle = (state: { value: string; confirmed: boolean }, event: Event) => {
    if (state.value === 'selected') {
      if (event === 'CONFIRM') {
        return { ...state, confirmed: true };
      }
      if (event in LOOK_UP_TARGET) {
        return { ...state, value: LOOK_UP_TARGET[event as keyof typeof LOOK_UP_TARGET] };
      }
    }
    if (state.value === 'planned' && state.confirmed) {
      if (event === 'X_ACCEPTS') {
        return { ...state, value: 'done' };
      }
      if (event === 'X_REFUSES') {
        return { ...state, value: 'failed' };
      }
      // Owner decision 2026-12-02: a post whose repost could not be undone is kept.
      if (event === 'ITS_REPOST_STAYS') {
        return { ...state, value: 'skipped' };
      }
    }
    return state;
  };

  it('every sequence of events ends where the oracle says, with the same mode', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...EVENTS), { maxLength: 12 }), (events) => {
        let [snapshot] = initialTransition(deleteItemMachine);
        let expected = { value: 'selected', confirmed: false };
        for (const type of events) {
          [snapshot] = transition(deleteItemMachine, snapshot, { type });
          expected = oracle(expected, type);
          expect({ value: snapshot.value, confirmed: snapshot.context.confirmed }).toEqual(expected);
        }
      }),
      RUNS,
    );
  });

  it('lookUpStatus gives each look-up outcome its status, for any post', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^\d{1,19}$/),
        fc.constantFrom(...(Object.keys(LOOK_UP_TARGET) as Array<keyof typeof LOOK_UP_TARGET>)),
        (id, event) => {
          expect(lookUpStatus(id, event)).toBe(LOOK_UP_TARGET[event]);
        },
      ),
      RUNS,
    );
  });

  it('deletionStatus moves only a listed post of a real run, and refuses every other step', () => {
    const statuses: readonly DeleteItemStatus[] = ['planned', 'skipped', 'failed', 'done'];
    fc.assert(
      fc.property(
        fc.constantFrom(...statuses),
        fc.constantFrom('X_ACCEPTS' as const, 'X_REFUSES' as const),
        fc.boolean(),
        (from, event, confirmed) => {
          let outcome: string;
          try {
            outcome = deletionStatus('1', from, event, confirmed);
          } catch {
            outcome = 'refused';
          }
          const expected = from === 'planned' && confirmed ? (event === 'X_ACCEPTS' ? 'done' : 'failed') : 'refused';
          expect(outcome).toBe(expected);
        },
      ),
      RUNS,
    );
  });
});

describe('query-ID cache merge (property)', () => {
  const OPS = ['CreateTweet', 'HomeTimeline', 'TweetDetail', 'Likes', 'DestroyFriendship'] as const;
  const NOW = '2026-12-02T12:00:00.000Z';
  const timeArb = fc
    .integer({ min: Date.parse('2020-01-01T00:00:00.000Z'), max: Date.parse(NOW) })
    .map((ms) => new Date(ms).toISOString());
  const codeArb = fc.stringMatching(/^[A-Za-z0-9_-]{4,10}$/);
  const savedArb = fc.option(
    fc.dictionary(fc.constantFrom(...OPS), fc.tuple(codeArb, timeArb), { minKeys: 1 }).chain((entries) =>
      fc
        .tuple(fc.boolean(), fc.option(fc.subarray(Object.keys(entries)), { nil: undefined }))
        .map(([perCode, verified]): RuntimeQueryIdSnapshot => {
          const times = Object.values(entries).map(([, time]) => time);
          const oldest = times.reduce((min, time) => (time < min ? time : min));
          return {
            fetchedAt: oldest,
            ttlMs: 86_400_000,
            ids: Object.fromEntries(Object.entries(entries).map(([name, [code]]) => [name, code])),
            // Files of older bird versions have no per-code times: every code then dates from fetchedAt.
            ...(perCode
              ? {
                  fetchedAtByOperation: Object.fromEntries(
                    Object.entries(entries).map(([name, [, time]]) => [name, time]),
                  ),
                }
              : {}),
            // Files of older bird versions list no verified operations.
            ...(verified ? { verifiedOperations: verified } : {}),
            discovery: { pages: [], bundles: [] },
          };
        }),
    ),
    { nil: null },
  );
  const refreshArb = fc
    .subarray([...OPS], { minLength: 1 })
    .chain((requested) =>
      fc.tuple(fc.constant(requested), fc.dictionary(fc.constantFrom(...requested), codeArb, { minKeys: 1 })),
    );

  // Closure review F2: a found code is verified; a kept code stays verified only when the saved file listed it so.
  it('keeps every unrequested code with its own time and verification, drops requested codes not found, and dates the snapshot by its oldest code', () => {
    fc.assert(
      fc.property(savedArb, refreshArb, (saved, [requested, foundRecord]) => {
        const found = new Map(Object.entries(foundRecord));
        const merged = mergeRefreshedSnapshot(saved, requested, found, NOW, 86_400_000, { pages: [], bundles: [] });

        const savedTime = (name: string) => saved?.fetchedAtByOperation?.[name] ?? saved?.fetchedAt ?? '';
        const expectedIds: Record<string, string> = {};
        const expectedTimes: Record<string, string> = {};
        const expectedVerified: string[] = [];
        for (const name of OPS) {
          if (requested.includes(name)) {
            if (found.has(name)) {
              expectedIds[name] = found.get(name) as string;
              expectedTimes[name] = NOW;
              expectedVerified.push(name);
            }
          } else if (saved?.ids[name] !== undefined) {
            expectedIds[name] = saved.ids[name];
            expectedTimes[name] = savedTime(name);
            if (saved.verifiedOperations?.includes(name)) {
              expectedVerified.push(name);
            }
          }
        }
        expect(merged.ids).toEqual(expectedIds);
        expect(merged.fetchedAtByOperation).toEqual(expectedTimes);
        expect([...(merged.verifiedOperations ?? [])].sort()).toEqual(expectedVerified.sort());
        const oldest = Object.values(expectedTimes).reduce((min, time) =>
          Date.parse(time) < Date.parse(min) ? time : min,
        );
        expect(Date.parse(merged.fetchedAt)).toBe(Date.parse(oldest));
      }),
      RUNS,
    );
  });
});

describe('media polling (property)', () => {
  type Reply = 'in_progress' | 'succeeded' | 'failed' | 'missing';
  const replyArb = fc.constantFrom<Reply>('in_progress', 'succeeded', 'failed', 'missing');

  // The oracle: an upload is ready only when a STATUS reply within 20 checks says succeeded before any says failed.
  const expectedOutcome = (replies: readonly Reply[]) => {
    for (const [index, reply] of replies.slice(0, 20).entries()) {
      if (reply === 'succeeded') {
        return { success: true, checks: index + 1 };
      }
      if (reply === 'failed') {
        return { success: false, checks: index + 1, error: 'bad media' };
      }
    }
    return { success: false, checks: 20, error: 'did not finish' };
  };

  it('posts the media only after a succeeded reply within 20 checks', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(replyArb, { minLength: 20, maxLength: 24 }), async (replies) => {
        vi.restoreAllMocks();
        vi.spyOn(
          TwitterClient.prototype as unknown as { sleep: (ms: number) => Promise<void> },
          'sleep',
        ).mockResolvedValue(undefined);
        let statusChecks = 0;
        const fetchMock = vi.fn<(url: string | URL) => Promise<Response>>(async (url) => {
          const href = String(url);
          if (href.includes('command=STATUS')) {
            const reply = replies[statusChecks];
            statusChecks += 1;
            if (reply === 'missing') {
              return Response.json({});
            }
            return Response.json({
              processing_info: {
                state: reply,
                check_after_secs: 1,
                ...(reply === 'failed' ? { error: { message: 'bad media' } } : {}),
              },
            });
          }
          return fetchMock.mock.calls.length === 1
            ? Response.json({ media_id_string: '777' })
            : fetchMock.mock.calls.length === 2
              ? new Response('')
              : Response.json({ processing_info: { state: 'pending', check_after_secs: 1 } });
        });
        vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as unknown as typeof fetch);

        const client = new TwitterClient({ cookies: validCookies });
        const result = await client.uploadMedia({ data: new Uint8Array([1]), mimeType: 'video/mp4' });

        const expected = expectedOutcome(replies);
        expect({
          statusChecks,
          success: result.success,
          namesReason: expected.success || (result.error ?? '').includes(expected.error ?? ''),
        }).toEqual({ statusChecks: expected.checks, success: expected.success, namesReason: true });
      }),
      ASYNC_RUNS,
    );
  });
});

describe('follow argument classification (property)', () => {
  const ctx = {
    resolveTimeoutFromOptions: () => undefined,
    resolveCredentialsFromOptions: async () => ({
      cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
      warnings: [],
    }),
    p: () => '',
  } as unknown as CliContext;

  // The help: digits alone are a user ID; @ and digits is a user name.
  it('acts on digits as a user ID and on @digits as the user name', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.stringMatching(/^\d{1,19}$/).map((value) => ({ input: value, id: value, name: null })),
          fc.stringMatching(/^\d{1,15}$/).map((value) => ({ input: `@${value}`, id: '999', name: value })),
        ),
        fc.constantFrom('follow' as const, 'unfollow' as const),
        async ({ input, id, name }, command) => {
          vi.restoreAllMocks();
          const lookup = vi
            .spyOn(TwitterClient.prototype, 'getUserIdByUsername')
            .mockResolvedValue({ success: true, userId: '999', username: name ?? 'someone' });
          const act = vi.spyOn(TwitterClient.prototype, command).mockResolvedValue({ success: true });
          vi.spyOn(console, 'log').mockImplementation(() => undefined);
          const program = new Command();
          registerFollowCommands(program, ctx);

          await program.parseAsync(['node', 'bird', command, input]);

          expect(act).toHaveBeenCalledWith(id);
          expect(lookup.mock.calls).toEqual(name === null ? [] : [[name]]);
        },
      ),
      ASYNC_RUNS,
    );
  });
});
