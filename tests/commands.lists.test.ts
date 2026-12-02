import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliContext } from '../src/cli/shared.js';
import { registerListsCommand } from '../src/commands/lists.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lists command', () => {
  // List names, bios and owners are written by other people (--member-of); keep terminal control characters out.
  it('strips terminal control characters from list name, description and owner', async () => {
    const ctx = createCliContext(['--plain']);
    vi.spyOn(ctx, 'resolveCredentialsFromOptions').mockResolvedValue({
      cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth_token=auth; ct0=ct0', source: null },
      warnings: [],
    } as never);
    const program = new Command();
    registerListsCommand(program, ctx);
    vi.spyOn(TwitterClient.prototype, 'getOwnedLists').mockResolvedValue({
      success: true,
      lists: [
        {
          id: '1',
          name: 'Ne\u001b[2Jws',
          description: 'desc\rover',
          isPrivate: false,
          owner: { id: '9', username: 'ow\u0007ner', name: 'Owner' },
        },
      ],
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await program.parseAsync(['node', 'bird', 'lists']);

    const printed = logSpy.mock.calls.map((call) => String(call[0])).join('\n');
    for (const control of ['\u001b[2J', '\r', '\u0007']) {
      expect(printed).not.toContain(control);
    }
    expect(printed).toContain('Ne[2Jws');
    expect(printed).toContain('descover');
    expect(printed).toContain('Owner: @owner');
  });
});
