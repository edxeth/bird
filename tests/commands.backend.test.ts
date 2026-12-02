import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../src/cli/program.js';
import { createCliContext } from '../src/cli/shared.js';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { fakeFxFetch, fxFixture } from './fxtwitter-fake.js';

const FOLLOW_UP_ID = '2126342727529074950';
const ROOT_ID = '2126342689159344501';
const NO_COOKIES = { authToken: null, ct0: null, cookieHeader: null, source: null };
const COOKIES = { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth_token=auth; ct0=ct0', source: 'test' };

type Cookies = typeof NO_COOKIES | typeof COOKIES;

// What resolveCredentials reports on a machine without X cookies (sweet-cookie and bird's own notices).
const NOT_FOUND_NOTICES = [
  'Firefox cookies database not found.',
  'No Twitter cookies found in Firefox. Make sure you are logged into x.com in Firefox and the profile exists.',
  'Missing auth_token - provide via --auth-token, AUTH_TOKEN env var, or login to x.com in Safari/Chrome/Firefox',
  'Missing ct0 - provide via --ct0, CT0 env var, or login to x.com in Safari/Chrome/Firefox',
];

/**
 * Runs the real CLI program with a fake network (FxTwitter answers from fixtures) and given browser cookies.
 * Returns stdout and stderr lines, the exit code, the requests and whether cookies were read.
 */
async function runCli(
  args: string[],
  options: {
    cookies?: Cookies;
    warnings?: string[];
    configBackend?: string;
    routes?: Parameters<typeof fakeFxFetch>[0];
  } = {},
) {
  const fake = fakeFxFetch(options.routes ?? {});
  vi.stubGlobal('fetch', fake.fetch);
  const ctx = createCliContext([]);
  ctx.config.backend = options.configBackend;
  let cookieReads = 0;
  ctx.resolveCredentialsFromOptions = async () => {
    cookieReads += 1;
    return { cookies: options.cookies ?? NO_COOKIES, warnings: options.warnings ?? NOT_FOUND_NOTICES };
  };
  const program = createProgram(ctx);
  program.exitOverride();
  program.configureOutput({ writeErr: () => undefined, writeOut: () => undefined });
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    stdout.push(parts.join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    stderr.push(parts.join(' '));
  });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  let exitCode = 0;
  try {
    await program.parseAsync(['node', 'bird', '--plain', ...args]);
  } catch (error) {
    const match = /^exit (\d+)$/.exec(error instanceof Error ? error.message : '');
    const commanderCode = (error as { exitCode?: number }).exitCode;
    exitCode = match ? Number(match[1]) : (commanderCode ?? -1);
  }
  return {
    stdout: stdout.join('\n'),
    stderr: stderr.join('\n'),
    exitCode,
    requests: fake.requests,
    cookieReads: () => cookieReads,
  };
}

const statusRoute = {
  [`/2/status/${FOLLOW_UP_ID}`]: {
    status: 200,
    body: { code: 200, status: fxFixture('conversation-v2-reply.json').status },
  },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('--backend', () => {
  // Requirement: --backend fxtwitter fails a command FxTwitter cannot serve before any request, naming the command.
  it('rejects a cookies-only command with fxtwitter before any request', async () => {
    const run = await runCli(['--backend', 'fxtwitter', 'bookmarks']);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('"bookmarks" needs --backend cookies');
    expect(run.requests).toHaveLength(0);
    expect(run.cookieReads()).toBe(0);
  });

  // Requirement: fxtwitter never reads cookies; read maps /2/status/{id}, t.co links already expanded.
  it('reads a post from FxTwitter without reading cookies', async () => {
    const run = await runCli(['--backend', 'fxtwitter', 'read', FOLLOW_UP_ID, '--json'], {
      cookies: COOKIES,
      routes: statusRoute,
    });
    expect(run.exitCode).toBe(0);
    expect(run.cookieReads()).toBe(0);
    expect(run.requests.map((request) => request.url)).toEqual([`https://api.fxtwitter.com/2/status/${FOLLOW_UP_ID}`]);
    expect(JSON.parse(run.stdout)).toMatchObject({
      id: FOLLOW_UP_ID,
      text: 'https://github.com/SamuelZ12/research-sources',
      viewCount: 10075,
      quoteCount: 0,
    });
    expect(run.stderr).toBe('');
  });

  // Requirement: auto without cookies uses FxTwitter and says so in one stderr line; stdout stays clean JSON.
  it('auto falls back to FxTwitter when no cookies are found, with one info line on stderr', async () => {
    const run = await runCli(['read', FOLLOW_UP_ID, '--json'], { routes: statusRoute });
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ id: FOLLOW_UP_ID });
    expect(run.stderr).toBe(
      '[info] No X cookies found, so reading public posts via FxTwitter (no login). Use --backend cookies to require login.',
    );
  });

  // Review F4: auto keeps the one info line for "no cookies", but a real extraction failure is printed as a warning.
  it('auto prints cookie extraction failures before falling back to FxTwitter', async () => {
    const failures = [
      'Failed to copy Firefox cookie DB: EACCES: permission denied',
      'Failed to read Linux keyring via secret-tool; v11 cookies may be unavailable.',
      // Closure review F4: Chrome's cookie store exists, but its decryption key file is missing (Windows).
      'Chrome Local State file not found.',
    ];
    const run = await runCli(['read', FOLLOW_UP_ID, '--json'], {
      routes: statusRoute,
      warnings: [...NOT_FOUND_NOTICES, ...failures],
    });
    expect(run.exitCode).toBe(0);
    expect(run.stderr.split('\n')).toEqual([
      `[warn] ${failures[0]}`,
      `[warn] ${failures[1]}`,
      `[warn] ${failures[2]}`,
      '[info] No X cookies found, so reading public posts via FxTwitter (no login). Use --backend cookies to require login.',
    ]);
  });

  // Requirement: auto with cookies keeps today's behavior: the cookies backend, no FxTwitter request.
  it('auto uses the cookies backend when cookies are found', async () => {
    const getTweet = vi
      .spyOn(TwitterClient.prototype, 'getTweet')
      .mockResolvedValue({ success: true, tweet: { id: '1', text: 'x', author: { username: 'a', name: 'A' } } });
    const run = await runCli(['read', '1', '--json'], { cookies: COOKIES, warnings: ['cookie warning'] });
    expect(run.exitCode).toBe(0);
    expect(getTweet).toHaveBeenCalledTimes(1);
    expect(run.requests).toHaveLength(0);
    expect(run.stderr).toBe('[warn] cookie warning');
  });

  // Requirement: --backend cookies never falls back to FxTwitter.
  it('cookies without cookies fails as before, with no FxTwitter request', async () => {
    const run = await runCli(['--backend', 'cookies', 'read', FOLLOW_UP_ID], { routes: statusRoute });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Missing required credentials');
    expect(run.requests).toHaveLength(0);
  });

  // Requirement: a FxTwitter runtime error is reported, not retried on the cookies backend.
  it('reports a FxTwitter error without trying cookies', async () => {
    const run = await runCli(['--backend', 'fxtwitter', 'read', '123'], {
      routes: { '/2/status/123': { status: 404, body: fxFixture('err-status-notfound.json') } },
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Failed to read tweet: FxTwitter found no post 123 (HTTP 404)');
    expect(run.cookieReads()).toBe(0);
  });

  // Requirement: user-tweets --since/--until need X search, which FxTwitter cannot do.
  it('rejects user-tweets --since with fxtwitter before any request', async () => {
    const run = await runCli(['--backend', 'fxtwitter', 'user-tweets', 'alice', '--since', '2026-01-01']);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('--since/--until use X search, which the FxTwitter backend cannot do');
    expect(run.requests).toHaveLength(0);
  });

  it('auto without cookies rejects user-tweets --until instead of falling back', async () => {
    const run = await runCli(['user-tweets', 'alice', '--until', '2026-01-01']);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('No X cookies found, and --since/--until use X search');
    expect(run.requests).toHaveLength(0);
  });

  // Requirement: a conversation that ends with fewer direct replies than the post's count gets a stderr note.
  it('notes a possibly incomplete conversation on stderr', async () => {
    const rootPage = fxFixture('conversation-v2.trimmed.json');
    const run = await runCli(['--backend', 'fxtwitter', 'replies', ROOT_ID, '--all', '--delay', '0', '--json'], {
      routes: { [`/2/conversation/${ROOT_ID}`]: { status: 200, body: { ...rootPage, cursor: {} } } },
    });
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout).tweets).toHaveLength(3);
    expect(run.stderr).toContain(
      `FxTwitter returned 3 of about 62 replies to post ${ROOT_ID}; the conversation may be incomplete`,
    );
  });

  // Requirement: the config key backend works, and the flag overrides it.
  it('takes the backend from the config, and --backend over the config', async () => {
    const fromConfig = await runCli(['read', FOLLOW_UP_ID, '--json'], {
      cookies: COOKIES,
      configBackend: 'fxtwitter',
      routes: statusRoute,
    });
    expect(fromConfig.cookieReads()).toBe(0);
    expect(fromConfig.requests).toHaveLength(1);

    const overridden = await runCli(['--backend', 'cookies', 'bookmarks', '--json'], { configBackend: 'fxtwitter' });
    expect(overridden.stderr).not.toContain('needs --backend cookies');
    expect(overridden.stderr).toContain('Missing required credentials');
  });

  it('rejects an invalid backend from the config or the flag, naming the value', async () => {
    const config = await runCli(['read', FOLLOW_UP_ID], { configBackend: 'nitter' });
    expect(config.exitCode).toBe(2);
    expect(config.stderr).toContain('Invalid backend "nitter"');
    expect(config.requests).toHaveLength(0);

    const flag = await runCli(['--backend', 'nitter', 'read', FOLLOW_UP_ID]);
    expect(flag.exitCode).toBe(1);
    expect(flag.requests).toHaveLength(0);
  });
});
