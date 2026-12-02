import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliContext } from '../src/cli/shared.js';
import { registerBookmarksCommand } from '../src/commands/bookmarks.js';
import { registerListsCommand } from '../src/commands/lists.js';
import { registerReadCommands } from '../src/commands/read.js';
import { registerSearchCommands } from '../src/commands/search.js';
import { registerUserCommands } from '../src/commands/users.js';

// F6 (closure review): an invalid -n or --max-pages fails before any request or t.co resolution, also when --all or
// --max-pages makes the run unbounded and -n is not applied.

afterEach(() => {
  vi.restoreAllMocks();
});

async function runRejected(
  register: (program: Command, ctx: ReturnType<typeof createCliContext>) => void,
  args: string[],
) {
  const ctx = createCliContext([], {}, false);
  ctx.resolveCredentialsFromOptions = async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth_token=auth; ct0=ct0', source: 'test' },
    warnings: [],
  });
  const resolveTweetId = vi.fn<typeof ctx.resolveTweetId>(async () => '5');
  ctx.resolveTweetId = resolveTweetId;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw new Error('unexpected request');
  });
  const stderr: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    stderr.push(parts.join(' '));
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
  const program = new Command();
  register(program, ctx);
  await expect(program.parseAsync(['node', 'bird', ...args])).rejects.toThrow('exit 1');
  return { stderr: stderr.join('\n'), fetchSpy, resolveTweetId };
}

describe('invalid -n with an unbounded run', () => {
  it.each([
    ['search --all', registerSearchCommands, ['search', 'x', '--all', '-n', '10abc']],
    ['search --type people --all', registerSearchCommands, ['search', 'x', '--type', 'people', '--all', '-n', '-1']],
    ['bookmarks --all', registerBookmarksCommand, ['bookmarks', '--all', '-n', '10abc']],
    ['likes --all', registerUserCommands, ['likes', '--all', '-n', '1.5']],
    ['list-timeline --all', registerListsCommand, ['list-timeline', '12345', '--all', '-n', '10abc']],
    ['list-timeline --max-pages', registerListsCommand, ['list-timeline', '12345', '--max-pages', '2', '-n', '10abc']],
  ] as const)('%s fails before any request', async (_name, register, args) => {
    const { stderr, fetchSpy } = await runRejected(register, [...args]);
    expect(stderr).toContain('Invalid --count. Expected a positive integer.');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('invalid --max-pages for replies and thread', () => {
  it.each([
    ['replies', ['replies', 't.co/demo', '--max-pages', '1.5']],
    ['thread', ['thread', 't.co/demo', '--max-pages', '1.5']],
  ] as const)('%s fails before resolving a t.co link', async (_name, args) => {
    const { stderr, fetchSpy, resolveTweetId } = await runRejected(registerReadCommands, [...args]);
    expect(stderr).toContain('Invalid --max-pages. Expected a positive integer. Got "1.5".');
    expect(resolveTweetId).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
