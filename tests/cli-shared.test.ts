import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { resolveCredentials } from '../src/lib/cookies.js';

const resolveCredentialsMock = vi.hoisted(() =>
  vi.fn<typeof resolveCredentials>(async () => ({
    cookies: { authToken: null, ct0: null, cookieHeader: null, source: null },
    warnings: [],
  })),
);

vi.mock('../src/lib/cookies.js', () => ({
  resolveCredentials: resolveCredentialsMock,
}));

import { createCliContext } from '../src/cli/shared.js';

describe('cli shared', () => {
  const originalHome = process.env.HOME;

  afterEach(() => {
    process.env.HOME = originalHome;
    resolveCredentialsMock.mockClear();
  });

  it('prefers --chrome-profile-dir over --chrome-profile', async () => {
    const ctx = createCliContext([]);
    await ctx.resolveCredentialsFromOptions({
      chromeProfile: 'Default',
      chromeProfileDir: '/tmp/Arc Profile',
      cookieSource: ['chrome'],
    });

    expect(resolveCredentialsMock).toHaveBeenCalledTimes(1);
    expect(resolveCredentialsMock.mock.calls[0]?.[0]?.chromeProfile).toBe('/tmp/Arc Profile');
  });

  it('uses chromeProfileDir from config when provided', async () => {
    const tempHome = mkdtempSync(join(tmpdir(), 'bird-home-'));
    const configDir = join(tempHome, '.config', 'bird');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, 'config.json5'), '{ chromeProfileDir: "/tmp/Brave/Profile 1" }', 'utf8');
    process.env.HOME = tempHome;

    try {
      const ctx = createCliContext([]);
      await ctx.resolveCredentialsFromOptions({ cookieSource: ['chrome'] });

      expect(resolveCredentialsMock).toHaveBeenCalledTimes(1);
      expect(resolveCredentialsMock.mock.calls[0]?.[0]?.chromeProfile).toBe('/tmp/Brave/Profile 1');
    } finally {
      rmSync(tempHome, { recursive: true, force: true });
    }
  });
});

// Post text and profile fields come from other people; ESC/CSI or a carriage return in them must not reach the terminal.
describe('terminal output of untrusted text', () => {
  it('strips control characters from post and author fields in the default text output', () => {
    const ctx = createCliContext(['--plain']);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      ctx.printTweets([
        {
          id: '1',
          text: 'hello \u001b[2J\u001b]8;;https://evil.example\u0007click\rover',
          author: { username: 'alice', name: 'Al\u001b[31mice' },
          quotedTweet: { id: '2', text: 'quoted \u009b31m', author: { username: 'bob', name: 'Bob' } },
        },
      ]);
      const printed = logSpy.mock.calls.map((call) => String(call[0])).join('\n');
      for (const control of ['\u001b', '\u0007', '\r', '\u009b']) {
        expect(printed).not.toContain(control);
      }
      expect(printed).toContain('hello [2J]8;;https://evil.exampleclickover');
      expect(printed).toContain('Al[31mice');
    } finally {
      logSpy.mockRestore();
    }
  });
});
