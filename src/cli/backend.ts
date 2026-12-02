import { InvalidArgumentError } from 'commander';
import { isCookiesNotFoundNotice } from '../lib/cookies.js';
import { type FxConversationResult, FxTwitterClient } from '../lib/fxtwitter-client.js';
import type { SearchResult } from '../lib/twitter-client-types.js';
import { TwitterClient } from '../lib/twitter-client.js';
import type { CliContext } from './shared.js';

/** The read backends: `--backend` values and the `backend` config key. */
const BACKENDS = ['auto', 'cookies', 'fxtwitter'] as const;

/** A read backend: auto (cookies when found, else FxTwitter), cookies (X GraphQL) or fxtwitter (no login). */
export type Backend = (typeof BACKENDS)[number];

/** Commands the FxTwitter backend serves (the `bird <id-or-url>` shorthand runs read). */
const FXTWITTER_COMMANDS: ReadonlySet<string> = new Set(['read', 'thread', 'replies', 'user-tweets']);

function isBackend(value: unknown): value is Backend {
  return typeof value === 'string' && (BACKENDS as readonly string[]).includes(value);
}

/** commander argParser for `--backend`: rejects anything but auto, cookies or fxtwitter, naming the value. */
export function parseBackendArg(value: string): Backend {
  const normalized = value.trim().toLowerCase();
  if (!isBackend(normalized)) {
    throw new InvalidArgumentError(`Allowed: ${BACKENDS.join(', ')}. Got "${value}".`);
  }
  return normalized;
}

/**
 * The backend from the global options: `--backend` (already parsed) or, as its default, the config key `backend`
 * (not parsed yet); auto when neither is set.
 */
function backendFromOptions(opts: {
  backend?: unknown;
}): { ok: true; backend: Backend } | { ok: false; error: string } {
  if (opts.backend === undefined) {
    return { ok: true, backend: 'auto' };
  }
  const normalized = typeof opts.backend === 'string' ? opts.backend.trim().toLowerCase() : opts.backend;
  if (!isBackend(normalized)) {
    return {
      ok: false,
      error: `Invalid backend ${JSON.stringify(opts.backend)} (config key "backend"). Allowed: ${BACKENDS.join(', ')}.`,
    };
  }
  return { ok: true, backend: normalized };
}

/**
 * The error for running `command` with `--backend fxtwitter` when FxTwitter cannot serve it, or for an invalid
 * backend setting; undefined when the command may run. Checked before the command's action, so before any request.
 */
export function backendCommandError(command: string, opts: { backend?: unknown }): string | undefined {
  if (command === 'help') {
    return undefined;
  }
  const parsed = backendFromOptions(opts);
  if (!parsed.ok) {
    return parsed.error;
  }
  if (parsed.backend === 'fxtwitter' && !FXTWITTER_COMMANDS.has(command)) {
    return `"${command}" needs --backend cookies (or --backend auto with X cookies): the FxTwitter backend serves only ${[...FXTWITTER_COMMANDS].join(', ')}.`;
  }
  return undefined;
}

/** The client a read command uses: TwitterClient with cookies, or FxTwitterClient without login. */
export type ReadBackend =
  | { readonly kind: 'cookies'; readonly client: TwitterClient }
  | { readonly kind: 'fxtwitter'; readonly client: FxTwitterClient };

type ReadBackendOptions = {
  timeoutMs: number | undefined;
  quoteDepth: number | undefined;
  /** Set when this run needs the cookies backend (e.g. "--since/--until use X search"): FxTwitter is then an error. */
  cookiesOnlyReason?: string;
};

/**
 * Picks the backend of a read command (read, thread, replies, user-tweets) and builds its client; prints the error and
 * exits when it cannot. fxtwitter reads no cookies. cookies requires them, as before. auto uses cookies when
 * auth_token and ct0 are found, else FxTwitter, and says so in one info line on stderr (stdout stays clean for JSON),
 * after any real cookie extraction failure (printed as warnings; plain "not found" notices are not).
 * There is no fallback after this choice: a request that fails on one backend is not retried on the other.
 */
export async function resolveReadBackendOrExit(
  ctx: Pick<CliContext, 'resolveCredentialsFromOptions' | 'p'>,
  opts: Parameters<CliContext['resolveCredentialsFromOptions']>[0] & { backend?: unknown },
  options: ReadBackendOptions,
): Promise<ReadBackend> {
  const parsed = backendFromOptions(opts);
  if (!parsed.ok) {
    console.error(`${ctx.p('err')}${parsed.error}`);
    process.exit(2);
  }
  const fxtwitter = (): ReadBackend => {
    if (options.cookiesOnlyReason) {
      const why = parsed.backend === 'auto' ? 'No X cookies found, and ' : '';
      console.error(
        `${ctx.p('err')}${why}${options.cookiesOnlyReason}, which the FxTwitter backend cannot do. Use --backend cookies.`,
      );
      process.exit(2);
    }
    return {
      kind: 'fxtwitter',
      client: new FxTwitterClient({ timeoutMs: options.timeoutMs, quoteDepth: options.quoteDepth }),
    };
  };
  if (parsed.backend === 'fxtwitter') {
    return fxtwitter();
  }

  const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);
  if (cookies.authToken && cookies.ct0) {
    for (const warning of warnings) {
      console.error(`${ctx.p('warn')}${warning}`);
    }
    return {
      kind: 'cookies',
      client: new TwitterClient({ cookies, timeoutMs: options.timeoutMs, quoteDepth: options.quoteDepth }),
    };
  }
  if (parsed.backend === 'cookies') {
    for (const warning of warnings) {
      console.error(`${ctx.p('warn')}${warning}`);
    }
    console.error(`${ctx.p('err')}Missing required credentials`);
    process.exit(1);
  }
  // Auto without cookies: notices that cookies are absent are summed up by the info line below; a real extraction
  // failure (permission, keyring) is printed, since it may be why a logged-in user's read went to FxTwitter.
  for (const warning of warnings.filter((entry) => !isCookiesNotFoundNotice(entry))) {
    console.error(`${ctx.p('warn')}${warning}`);
  }
  const backend = fxtwitter();
  console.error(
    `${ctx.p('info')}No X cookies found, so reading public posts via FxTwitter (no login). Use --backend cookies to require login.`,
  );
  return backend;
}

/** Prints the stderr note for a conversation read that may be incomplete (see FxConversationResult). */
export function printPartialConversationNote(
  ctx: Pick<CliContext, 'p'>,
  result: SearchResult<unknown> | FxConversationResult,
): void {
  if (!('partialConversation' in result) || !result.partialConversation) {
    return;
  }
  const shortfall = result.partialConversation;
  const message =
    shortfall.kind === 'fewer-replies'
      ? `FxTwitter returned ${shortfall.received} of about ${shortfall.expected} replies to post ${shortfall.postId}; the conversation may be incomplete (X's count also includes replies FxTwitter does not show). Use --backend cookies to compare.`
      : `This run resumed from --cursor and reached FxTwitter's last page; bird cannot check whether FxTwitter returned every reply to post ${shortfall.postId}.`;
  console.error(`${ctx.p('info')}${message}`);
}
