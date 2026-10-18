/**
 * Runs `bird delete --json` offline with a stubbed client and a report large enough to fill a stdout pipe.
 * Used by tests/commands.delete.test.ts to check that the report is not cut off when the command exits 1.
 */
import { Command } from 'commander';
import type { CliContext } from '../../src/cli/shared.js';
import { registerDeleteCommand } from '../../src/commands/delete.js';
import { TwitterClient } from '../../src/lib/twitter-client.js';

const ITEM_COUNT = Number(process.argv[2]);
const TEXT_LENGTH = Number(process.argv[3]);
const identity = (text: string): string => text;

const ctx = {
  resolveTimeoutFromOptions: () => undefined,
  resolveCredentialsFromOptions: async () => ({
    cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
    warnings: [],
  }),
  p: () => '',
  colors: { command: identity, muted: identity, section: identity },
} as unknown as CliContext;

TwitterClient.prototype.getCurrentUser = async () => ({
  success: true,
  user: { id: '100', username: 'me', name: 'Me' },
});
// Every post belongs to another account, so every item fails and the command exits 1.
TwitterClient.prototype.getTweet = async (id: string) => ({
  success: true,
  tweet: {
    id,
    text: 'x'.repeat(TEXT_LENGTH),
    author: { username: 'other', name: 'Other' },
    authorId: '200',
    _raw: { rest_id: id, legacy: {} },
  },
});

const ids = Array.from({ length: ITEM_COUNT }, (_, index) => String(index + 1));
const program = new Command();
registerDeleteCommand(program, ctx);
await program.parseAsync(['node', 'bird', 'delete', ...ids, '--json']);
