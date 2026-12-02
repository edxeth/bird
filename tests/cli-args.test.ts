import { describe, expect, it } from 'vitest';
import { commandNames, createProgram } from '../src/cli/program.js';
import { createCliContext } from '../src/cli/shared.js';
import { looksLikeTweetInput, resolveCliInvocation } from '../src/lib/cli-args.js';

describe('cli-args', () => {
  const known = new Set([
    'tweet',
    'reply',
    'query-ids',
    'read',
    'replies',
    'thread',
    'search',
    'mentions',
    'bookmarks',
    'following',
    'followers',
    'likes',
    'help',
    'whoami',
    'check',
  ]);

  it('detects tweet URLs', () => {
    expect(looksLikeTweetInput('https://x.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('http://twitter.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('x.com/user/status/1234567890')).toBe(true);
  });

  // Requirement: the `bird <url>` shorthand accepts t.co links and mobile/fixer hosts like other post URLs.
  it('detects t.co links and alternative post hosts', () => {
    expect(looksLikeTweetInput('https://t.co/AbC123xyz')).toBe(true);
    expect(looksLikeTweetInput('t.co/AbC123xyz')).toBe(true);
    expect(looksLikeTweetInput('https://mobile.twitter.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('https://mobile.x.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('https://fxtwitter.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('https://vxtwitter.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('https://fixupx.com/user/status/1234567890')).toBe(true);
    expect(looksLikeTweetInput('https://t.co/')).toBe(false);
  });

  it('detects numeric tweet ids', () => {
    expect(looksLikeTweetInput('1234567890')).toBe(true);
    expect(looksLikeTweetInput('123')).toBe(false);
  });

  it('returns help for empty args', () => {
    const result = resolveCliInvocation([], known);
    expect(result.showHelp).toBe(true);
    expect(result.argv).toBeNull();
  });

  it('rewrites bare tweet url to read command', () => {
    const result = resolveCliInvocation(['https://x.com/user/status/1234567890'], known);
    expect(result.showHelp).toBe(false);
    expect(result.argv).toEqual(['node', 'bird', 'read', 'https://x.com/user/status/1234567890']);
  });

  it('rewrites bare tweet id to read command', () => {
    const result = resolveCliInvocation(['1234567890123456789'], known);
    expect(result.argv).toEqual(['node', 'bird', 'read', '1234567890123456789']);
  });

  it('preserves leading options before inferred read command', () => {
    const result = resolveCliInvocation(['--plain', 'https://x.com/user/status/1234567890'], known);
    expect(result.argv).toEqual(['node', 'bird', '--plain', 'read', 'https://x.com/user/status/1234567890']);
  });

  it('does not rewrite when a known command is provided', () => {
    const result = resolveCliInvocation(['read', 'https://x.com/user/status/1234567890'], known);
    expect(result.argv).toBeNull();
  });

  it('does not rewrite unknown commands', () => {
    const result = resolveCliInvocation(['https://example.com'], known);
    expect(result.argv).toBeNull();
    expect(result.showHelp).toBe(false);
  });
});

// Regression: about was missing from the hand-kept command list, so `bird about 12345678` became `bird read`.
describe('cli-args with the real command list', () => {
  it('does not read an all-digit argument of a registered command (about, trending) as a post', () => {
    for (const args of [
      ['about', '12345678'],
      ['trending', '-n', '12345678'],
    ]) {
      expect(resolveCliInvocation(args, commandNames(createProgram(createCliContext([]))))).toEqual({
        argv: null,
        showHelp: false,
      });
    }
  });
});
