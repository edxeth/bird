import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerUnbookmarkCommand } from '../src/commands/unbookmark.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

describe('unbookmark command', () => {
  // Requirement: an unresolvable t.co link fails that item only, names the link, and the run exits 1.
  it('resolves t.co links per item and keeps going after a bad link', async () => {
    const ctx = {
      resolveTimeoutFromOptions: () => undefined,
      resolveTweetId: vi.fn<CliContext['resolveTweetId']>(async (input) => {
        if (input === 'https://t.co/bad') {
          throw new Error('https://t.co/bad does not lead to a post (it points to https://example.com/).');
        }
        return input === 'https://t.co/good' ? '42' : input;
      }),
      resolveCredentialsFromOptions: async () => ({
        cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
        warnings: [],
      }),
      p: () => '',
    } as unknown as CliContext;
    const program = new Command();
    registerUnbookmarkCommand(program, ctx);
    const unbookmarkSpy = vi.spyOn(TwitterClient.prototype, 'unbookmark').mockResolvedValue({ success: true });
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await expect(
        program.parseAsync(['node', 'bird', 'unbookmark', 'https://t.co/bad', 'https://t.co/good']),
      ).rejects.toThrow('exit 1');
      expect(unbookmarkSpy).toHaveBeenCalledTimes(1);
      expect(unbookmarkSpy).toHaveBeenCalledWith('42');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('https://t.co/bad does not lead to a post'));
    } finally {
      unbookmarkSpy.mockRestore();
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});
