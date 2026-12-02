import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerFollowCommands } from '../src/commands/follow.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

const baseCtx = {
  resolveTimeoutFromOptions: () => undefined,
  resolveCredentialsFromOptions: async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
    warnings: [],
  }),
  p: () => '',
} as unknown as CliContext;

const WHITESPACE_RUN_REGEX = /\s+/g;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('follow commands', () => {
  // Q4 (lead follow-relationship/L-digits-taken-as-handle): digits only are a user ID, as the help says, also when
  // an account has those digits as its name.
  it.each(['follow', 'unfollow'] as const)('%s takes digits only as a user ID, not as a name', async (command) => {
    const program = new Command();
    registerFollowCommands(program, baseCtx);

    const lookupSpy = vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '999',
      username: '12345',
    });
    const actionSpy = vi.spyOn(TwitterClient.prototype, command).mockResolvedValue({ success: true });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', command, '12345']);

    expect(lookupSpy).not.toHaveBeenCalled();
    expect(actionSpy).toHaveBeenCalledWith('12345');
  });

  // Review F7: the help of follow and unfollow says that digits alone are a user ID and @digits a user name.
  it.each(['follow', 'unfollow'])('%s help tells digits (a user ID) from @digits (a user name)', (command) => {
    const program = new Command();
    registerFollowCommands(program, baseCtx);
    // Commander wraps the help to the terminal width; compare it as one line.
    const help = (program.commands.find((cmd) => cmd.name() === command)?.helpInformation() ?? '').replace(
      WHITESPACE_RUN_REGEX,
      ' ',
    );

    expect(help).toContain('digits alone are a user ID');
    expect(help).toContain('@ for a user name of digits');
  });

  // Q4: an at sign still selects the account by its name, also when the name is digits only.
  it('takes @ and digits as a name', async () => {
    const program = new Command();
    registerFollowCommands(program, baseCtx);

    const lookupSpy = vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '999',
      username: '12345',
    });
    const followSpy = vi.spyOn(TwitterClient.prototype, 'follow').mockResolvedValue({ success: true });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'follow', '@12345']);

    expect(lookupSpy).toHaveBeenCalledWith('12345');
    expect(followSpy).toHaveBeenCalledWith('999');
  });

  // Review round 2 F18: the handle bird prints after following comes from X; terminal control characters are removed.
  it('strips terminal control characters from the printed handle', async () => {
    const program = new Command();
    registerFollowCommands(program, baseCtx);
    vi.spyOn(TwitterClient.prototype, 'getUserIdByUsername').mockResolvedValue({
      success: true,
      userId: '999',
      username: 'al\u001b[2Jice',
    });
    vi.spyOn(TwitterClient.prototype, 'follow').mockResolvedValue({ success: true, username: 'al\rice' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'follow', 'alice']);

    expect(log).toHaveBeenCalledWith('Now following @alice');
  });
});
