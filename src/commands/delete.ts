import type { Command, CommanderError } from 'commander';
import type { CliContext } from '../cli/shared.js';
import { deletionStatus, lookUpStatus } from '../lib/delete-item-machine.js';
import { type DeleteItem, parseDateFlag, planDeleteItem } from '../lib/delete-plan.js';
import { TWEET_NOT_FOUND_ERROR } from '../lib/twitter-client-tweet-detail.js';
import { TwitterClient } from '../lib/twitter-client.js';

const TIMELINE_DEFAULT_COUNT = 20;
// Kept at 10 pages of 20 posts per run for delete, below the getUserTweetsPaged cap.
const TIMELINE_MAX_COUNT = 200;
const DEFAULT_DELAY_MS = 1000;
const TEXT_PREVIEW_LENGTH = 80;
const DIGITS_REGEX = /^\d+$/;
// Only x.com/twitter.com post URLs; the ID must be a whole path segment.
const POST_URL_REGEX =
  /^(?:https?:\/\/)?(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:i\/web|[A-Za-z0-9_]+)\/status\/(\d+)(?:[/?#].*)?$/i;
const USAGE_ERROR_EXIT_CODE = 2;
const WHITESPACE_REGEX = /\s+/;
const WHITESPACE_RUN_REGEX = /\s+/g;

type DeleteCmdOpts = {
  stdin?: boolean;
  timeline?: boolean;
  count?: string;
  cursor?: string;
  before?: string;
  after?: string;
  delay?: string;
  yes?: boolean;
  json?: boolean;
};

function parsePostReference(input: string): string | undefined {
  if (DIGITS_REGEX.test(input)) {
    return input;
  }
  return POST_URL_REGEX.exec(input)?.[1];
}

// Stricter than parseInt: "1.9", "1e6" or "10ms" are rejected instead of truncated.
function parseIntegerFlag(
  raw: string,
  flagName: string,
  min: number,
): { ok: true; value: number } | { ok: false; error: string } {
  if (!DIGITS_REGEX.test(raw) || Number(raw) < min) {
    return { ok: false, error: `Invalid ${flagName} ${JSON.stringify(raw)}. Expected an integer of at least ${min}.` };
  }
  return { ok: true, value: Number(raw) };
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function describeItem(item: DeleteItem): string {
  const target = item.action === 'undo-repost' ? `${item.id} (repost of ${item.sourceId})` : item.id;
  const date = item.createdAt ? ` [${item.createdAt}]` : '';
  const text = (item.text ?? '').replace(WHITESPACE_RUN_REGEX, ' ').trim();
  const preview = text.length > TEXT_PREVIEW_LENGTH ? `${text.slice(0, TEXT_PREVIEW_LENGTH - 1)}…` : text;
  return `${target}${date}${preview ? ` ${JSON.stringify(preview)}` : ''}`;
}

export function registerDeleteCommand(program: Command, ctx: CliContext): void {
  const formatExample = (cmd: string, desc: string): string =>
    `  ${ctx.colors.command(cmd)}\n    ${ctx.colors.muted(desc)}`;
  const formatLine = (text: string): string => `  ${ctx.colors.muted(text)}`;

  program
    .command('delete')
    .summary('Delete your posts, undo your reposts (dry run unless --yes)')
    .description(
      [
        'Delete your own posts and undo your own reposts. Without --yes it only prints the plan (a dry run).',
        'Login: needed. Deleting cannot be undone. See Risk in bird --help.',
      ].join('\n'),
    )
    .argument('[tweet-id-or-url...]', 'IDs or x.com/twitter.com URLs of your posts or reposts (no t.co links)')
    .option('--stdin', 'Also read post IDs or URLs from stdin, separated by spaces or newlines')
    .option('--timeline', 'Also select the most recent entries of your profile timeline (posts and reposts)')
    .option(
      '-n, --count <number>',
      `With --timeline: about how many entries to examine; whole pages are read (default: ${TIMELINE_DEFAULT_COUNT}, max: ${TIMELINE_MAX_COUNT})`,
    )
    .option('--cursor <string>', 'With --timeline: start after the entries of an earlier run (its printed nextCursor)')
    .option('--before <date>', 'Only posts created before this time (YYYY-MM-DD = UTC midnight, or ISO 8601 with zone)')
    .option('--after <date>', 'Only posts created after this time (YYYY-MM-DD = UTC midnight, or ISO 8601 with zone)')
    .option('--delay <ms>', 'Wait between deletions to avoid rate limits', String(DEFAULT_DELAY_MS))
    .option('--yes', 'Really delete. Without it, only print what would be deleted')
    .option('--json', 'Print one JSON report (fields: see "JSON report" below)')
    // Commander reports parse errors (unknown option, missing value) with exit 1; this command promises 2.
    .exitOverride((error: CommanderError) => {
      process.exit(error.exitCode === 0 ? 0 : USAGE_ERROR_EXIT_CODE);
    })
    .addHelpText(
      'after',
      () =>
        `\n${ctx.colors.section('Selecting posts')}\n${[
          formatLine('Combine any of these sources; duplicates are removed:'),
          formatLine('- IDs or URLs as arguments: posts you already know.'),
          formatLine('- --stdin: many IDs, e.g. piped from jq or a file.'),
          formatLine('- --timeline [-n N]: about N entries of your profile timeline, newest first.'),
          formatLine('  It is the "Posts" tab: your posts and reposts. Most replies are missing; delete them by ID.'),
          formatLine('  A run reads at most N/20 pages (rounded up) and keeps every entry of each page it reads,'),
          formatLine('  so it can examine a few more or fewer than N. It starts at your newest entry,'),
          formatLine('  unless you pass --cursor. When X offers older entries, the run prints the next cursor'),
          formatLine('  (JSON: nextCursor). Pass it with --cursor to continue with older entries. You need it'),
          formatLine('  after a dry run, and when the filters matched nothing in the entries that were read.'),
          formatLine('  X can offer a cursor at the end of the timeline. A run that prints no cursor reached the end.'),
          formatLine('--before/--after filter every selected post. Both bounds are exclusive.'),
          formatLine('Posts older than the timeline reaches (it stops after a few hundred to about 3200 entries):'),
          formatLine(
            'list their IDs with X search and pipe them in, as in the last example. Search leaves out reposts.',
          ),
        ].join('\n')}\n\n${ctx.colors.section('What happens to each post')}\n${[
          formatLine('- Your own post: deleted.'),
          formatLine('- Your own repost: the repost is undone; the original post stays.'),
          formatLine('- A post by another account: never touched. A requested one counts as failed.'),
          formatLine('- A requested post that X cannot find (for example, already deleted): skipped, not failed.'),
          formatLine('  So a rerun with the same IDs after a partly failed run is safe and exits 0 when all is done.'),
          formatLine('Ownership is checked against the logged-in account (see "bird whoami") before any change.'),
        ].join('\n')}\n\n${ctx.colors.section('Safety and exit codes')}\n${[
          formatLine('Without --yes this is a dry run: it lists the plan and changes nothing.'),
          formatLine('Deletion cannot be undone. Run the dry run first and check the list.'),
          formatLine('A real run chooses its posts again: with --timeline it can find posts the dry run did not list.'),
          formatLine('To delete exactly the listed posts, pass their IDs to the real run:'),
          formatLine(
            '  bird delete --timeline --json | jq -r \'.items[] | select(.status == "planned") | .id\' > ids.txt',
          ),
          formatLine('  bird delete --stdin --yes < ids.txt'),
          formatLine('In one run, reposts are undone before posts are deleted.'),
          formatLine('When undoing your repost of a post fails, that post is kept (skipped); the others are deleted.'),
          formatLine('Exit 0: every requested post was handled.'),
          formatLine('Exit 1: a post failed, or the account or timeline could not be read.'),
          formatLine('Exit 2: invalid arguments or delete options; nothing was read or changed.'),
          formatLine('A malformed global option (e.g. --timeout without a value) exits 1, as for every bird command.'),
        ].join('\n')}\n\n${ctx.colors.section('JSON report (--json)')}\n${[
          formatLine('{ dryRun, account: { id, username }, items: [...], nextCursor?, error? }'),
          formatLine('nextCursor: set when X offers older --timeline entries; pass it with --cursor.'),
          formatLine('error: set when the timeline could not be read; then nothing was changed.'),
          formatLine('Each item: { id, status, action?, sourceId?, createdAt?, text?, reason? }'),
          formatLine('  status: planned (dry run), done, skipped (not selected, see reason), failed (see reason).'),
          formatLine('  action: delete, or undo-repost with sourceId = the original post ID.'),
        ].join('\n')}\n\n${ctx.colors.section('Command Examples')}\n${[
          formatExample('bird delete 1234567890123456789', 'Dry run for one post'),
          formatExample('bird delete 1234567890123456789 https://x.com/me/status/987 --yes', 'Delete two posts'),
          formatExample('bird delete --timeline -n 50', 'Dry run for about your 50 most recent posts and reposts'),
          formatExample(
            'bird delete --timeline -n 200 --before 2024-01-01 --yes',
            'Of about your 200 newest entries, delete those from before 2024',
          ),
          formatExample('bird delete --stdin < ids.txt', 'Dry run for IDs or URLs listed in a file'),
          formatExample('bird delete --timeline -n 200 --cursor "DAAHCgAB..."', 'Continue with the next older entries'),
          formatExample('bird delete --timeline --json', 'Machine-readable plan'),
          formatExample(
            "bird user-tweets <your-handle> --until 2024-01-01 -n 2000 --json | jq -r '.tweets[].id' | bird delete --stdin",
            'Dry run for up to 2000 of your posts from before 2024, found with X search',
          ),
        ].join('\n')}`,
    )
    .action(async (inputs: string[], cmdOpts: DeleteCmdOpts) => {
      const exitWithError = (message: string, code: number): never => {
        console.error(`${ctx.p('err')}${message}`);
        return process.exit(code);
      };

      const before = parseDateFlag(cmdOpts.before, '--before');
      if (!before.ok) {
        return exitWithError(before.error, 2);
      }
      const after = parseDateFlag(cmdOpts.after, '--after');
      if (!after.ok) {
        return exitWithError(after.error, 2);
      }
      if (before.value !== undefined && after.value !== undefined && after.value >= before.value) {
        return exitWithError('Invalid --after/--before. --after must be earlier than --before.', 2);
      }
      const delay = parseIntegerFlag(cmdOpts.delay ?? String(DEFAULT_DELAY_MS), '--delay', 0);
      if (!delay.ok) {
        return exitWithError(delay.error, 2);
      }
      if (cmdOpts.count !== undefined && !cmdOpts.timeline) {
        return exitWithError('--count requires --timeline.', 2);
      }
      const countParsed = parseIntegerFlag(cmdOpts.count ?? String(TIMELINE_DEFAULT_COUNT), '--count', 1);
      if (!countParsed.ok) {
        return exitWithError(countParsed.error, 2);
      }
      const count = countParsed.value;
      if (cmdOpts.cursor !== undefined && !cmdOpts.timeline) {
        return exitWithError('--cursor requires --timeline.', 2);
      }
      if (cmdOpts.cursor !== undefined && cmdOpts.cursor.trim() === '') {
        return exitWithError('Invalid --cursor "". Pass the nextCursor value of an earlier run.', 2);
      }
      if (count > TIMELINE_MAX_COUNT) {
        return exitWithError(
          `Invalid --count ${count}. Max ${TIMELINE_MAX_COUNT} per run; run again to continue with older posts.`,
          2,
        );
      }

      const rawInputs = [...inputs];
      if (cmdOpts.stdin) {
        rawInputs.push(...(await readStdinText()).split(WHITESPACE_REGEX).filter((value) => value.length > 0));
      }
      const requestedIds: string[] = [];
      for (const input of rawInputs) {
        const id = parsePostReference(input);
        if (id === undefined) {
          return exitWithError(
            `Invalid post ID or URL: ${JSON.stringify(input)}. Expected digits or https://x.com/<user>/status/<id>.`,
            2,
          );
        }
        if (!requestedIds.includes(id)) {
          requestedIds.push(id);
        }
      }
      if (requestedIds.length === 0 && !cmdOpts.timeline) {
        return exitWithError('Nothing to delete: pass post IDs or URLs, --stdin, or --timeline.', 2);
      }
      if (cmdOpts.yes && cmdOpts.timeline) {
        console.error(
          `${ctx.p('warn')}--yes with --timeline chooses the posts again: it can delete posts that a dry run did not list. To delete only the listed posts, pass their IDs (see --help).`,
        );
      }

      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);
      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }
      if (!cookies.authToken || !cookies.ct0) {
        return exitWithError('Missing required credentials', 1);
      }

      const client = new TwitterClient({ cookies, timeoutMs });
      const current = await client.getCurrentUser();
      if (!current.success || !current.user) {
        return exitWithError(`Could not identify the logged-in account: ${current.error ?? 'no user in response'}`, 1);
      }
      const account = { id: current.user.id, username: current.user.username };
      const filters = { beforeMs: before.value, afterMs: after.value };

      const items: DeleteItem[] = [];
      const seen = new Set<string>();
      for (const id of requestedIds) {
        seen.add(id);
        const result = await client.getTweet(id, { includeRaw: true });
        if (!result.success && result.error === TWEET_NOT_FOUND_ERROR) {
          // Usually deleted by an earlier run; nothing is left to do.
          items.push({
            id,
            status: lookUpStatus(id, 'FOUND_EXCLUDED'),
            reason: 'not found: deleted already, or the ID does not exist',
          });
          continue;
        }
        if (!result.success || !result.tweet) {
          items.push({
            id,
            status: lookUpStatus(id, 'LOOK_UP_FAILS'),
            reason: `could not read post: ${result.error ?? 'no post in response'}`,
          });
          continue;
        }
        if (result.tweet.id !== id) {
          // Only the requested post may be deleted: an answer about another post is never planned.
          items.push({
            id,
            status: lookUpStatus(id, 'LOOK_UP_FAILS'),
            reason: `could not read post: X answered with post ${result.tweet.id}`,
          });
          continue;
        }
        items.push(planDeleteItem(result.tweet, { accountId: account.id, filters, explicit: true }));
      }

      // A fatal error stops the run before any change, but the JSON report is still printed.
      let fatalError: string | undefined;
      let nextCursor: string | undefined;
      if (cmdOpts.timeline) {
        // Whole pages, so that nextCursor skips no entry.
        const timeline = await client.getUserTweetsPaged(account.id, count, {
          includeRaw: true,
          wholePages: true,
          ...(cmdOpts.cursor === undefined ? {} : { cursor: cmdOpts.cursor }),
        });
        if (timeline.success) {
          nextCursor = timeline.nextCursor;
        } else {
          fatalError = `Failed to read your timeline: ${timeline.error}. Nothing was changed.`;
        }
        for (const tweet of timeline.success ? timeline.tweets : []) {
          if (seen.has(tweet.id)) {
            continue;
          }
          seen.add(tweet.id);
          items.push(planDeleteItem(tweet, { accountId: account.id, filters, explicit: false }));
        }
      }

      const json = Boolean(cmdOpts.json);
      const dryRun = !cmdOpts.yes;
      const planned = items.filter((item) => item.status === 'planned');

      if (!json) {
        for (const item of items) {
          if (item.status === 'failed') {
            console.error(`${ctx.p('err')}Cannot handle ${item.id}: ${item.reason}`);
          }
        }
      }

      if (fatalError !== undefined) {
        if (!json) {
          console.error(`${ctx.p('err')}${fatalError}`);
        }
      } else if (dryRun) {
        if (!json) {
          for (const item of planned) {
            const verb = item.action === 'undo-repost' ? 'Would undo repost' : 'Would delete';
            console.log(`${verb} ${describeItem(item)}`);
          }
        }
      } else {
        // Reposts first: undoing a repost after its original was deleted in the same run may fail.
        const order = [
          ...planned.filter((item) => item.action === 'undo-repost'),
          ...planned.filter((item) => item.action !== 'undo-repost'),
        ];
        // Original post ID -> the repost whose undo failed. Such an original is kept (owner decision 2026-12-02).
        const repostsLeft = new Map<string, string>();
        for (const [index, item] of order.entries()) {
          const repostLeft = item.action === 'delete' ? repostsLeft.get(item.id) : undefined;
          if (repostLeft !== undefined) {
            item.status = deletionStatus(item.id, item.status, 'ITS_REPOST_STAYS', !dryRun);
            item.reason = `kept: undoing your repost ${repostLeft} of it failed`;
            if (!json) {
              console.error(`${ctx.p('warn')}Kept ${item.id}: undoing your repost ${repostLeft} of it failed`);
            }
            continue;
          }
          if (index > 0 && delay.value > 0) {
            await new Promise((resolve) => setTimeout(resolve, delay.value));
          }
          const isRepost = item.action === 'undo-repost';
          // sourceId is always set for 'undo-repost' items (see planDeleteItem).
          const result = isRepost ? await client.unretweet(item.sourceId as string) : await client.deleteTweet(item.id);
          if (result.success) {
            item.status = deletionStatus(item.id, item.status, 'X_ACCEPTS', !dryRun);
            if (!json) {
              console.log(`${ctx.p('ok')}${isRepost ? 'Undid repost' : 'Deleted'} ${describeItem(item)}`);
            }
          } else {
            item.status = deletionStatus(item.id, item.status, 'X_REFUSES', !dryRun);
            item.reason = result.error;
            if (isRepost) {
              repostsLeft.set(item.sourceId as string, item.id);
            }
            if (!json) {
              console.error(
                `${ctx.p('err')}Failed to ${isRepost ? 'undo repost' : 'delete'} ${item.id}: ${result.error}`,
              );
            }
          }
        }
      }

      const countOf = (status: DeleteItem['status']) => items.filter((item) => item.status === status).length;
      if (json) {
        const report = {
          dryRun,
          account,
          items,
          ...(nextCursor === undefined ? {} : { nextCursor }),
          ...(fatalError === undefined ? {} : { error: fatalError }),
        };
        console.log(JSON.stringify(report, null, 2));
      } else if (fatalError === undefined && dryRun) {
        console.error(
          `${ctx.p('info')}Dry run for @${account.username}: ${planned.length} to change, ${countOf('skipped')} skipped, ${countOf('failed')} failed. Nothing was changed; add --yes to apply.`,
        );
      } else if (fatalError === undefined) {
        console.error(
          `${ctx.p('info')}@${account.username}: ${countOf('done')} done, ${countOf('skipped')} skipped, ${countOf('failed')} failed.`,
        );
      }
      if (!json && nextCursor !== undefined) {
        console.error(
          `${ctx.p('info')}X offers older timeline entries. To continue with them, add --cursor "${nextCursor}".`,
        );
      }

      if (fatalError !== undefined || countOf('failed') > 0) {
        // exitCode instead of process.exit(): exit() can cut off a large report piped to stdout.
        process.exitCode = 1;
      }
    });
}
