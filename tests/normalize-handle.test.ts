import { describe, expect, it } from 'vitest';
import { mentionsQueryFromUserOption, normalizeHandle, parseUserReference } from '../src/lib/normalize-handle.js';

const INVALID_HANDLE_REGEX = /Invalid --user handle/;

describe('normalizeHandle', () => {
  it('accepts bare handle', () => {
    expect(normalizeHandle('steipete')).toBe('steipete');
  });

  it('accepts @handle and trims whitespace', () => {
    expect(normalizeHandle('  @steipete  ')).toBe('steipete');
  });

  it('rejects empty input', () => {
    expect(normalizeHandle('')).toBeNull();
    expect(normalizeHandle('   ')).toBeNull();
    expect(normalizeHandle(null)).toBeNull();
  });

  it('rejects invalid characters and too-long handles', () => {
    expect(normalizeHandle('@stei-pete')).toBeNull();
    expect(normalizeHandle('@steipete!')).toBeNull();
    expect(normalizeHandle('a'.repeat(16))).toBeNull();
  });
});

describe('mentionsQueryFromUserOption', () => {
  it('returns null query when option omitted', () => {
    expect(mentionsQueryFromUserOption(undefined)).toEqual({ query: null, error: null });
  });

  it('returns normalized @query for valid handle', () => {
    expect(mentionsQueryFromUserOption('@steipete')).toEqual({ query: '@steipete', error: null });
    expect(mentionsQueryFromUserOption(' steipete ')).toEqual({ query: '@steipete', error: null });
  });

  it('returns error for invalid handle', () => {
    const result = mentionsQueryFromUserOption('@stei-pete');
    expect(result.query).toBeNull();
    expect(result.error).toMatch(INVALID_HANDLE_REGEX);
  });
});

// followers/following --user accepts a numeric user ID, @handle, handle, or an x.com profile URL.
describe('parseUserReference', () => {
  it('keeps a bare numeric value as a user ID (backward compatible)', () => {
    expect(parseUserReference('12345678')).toEqual({ kind: 'id', userId: '12345678' });
    expect(parseUserReference(' 25073877 ')).toEqual({ kind: 'id', userId: '25073877' });
  });

  it('reads @handle and bare handle as a handle', () => {
    expect(parseUserReference('@steipete')).toEqual({ kind: 'handle', handle: 'steipete' });
    expect(parseUserReference('steipete')).toEqual({ kind: 'handle', handle: 'steipete' });
  });

  it('reads @ followed by digits as a numeric-looking handle, not an ID', () => {
    expect(parseUserReference('@12345')).toEqual({ kind: 'handle', handle: '12345' });
  });

  it('reads x.com and twitter.com profile URLs as a handle', () => {
    expect(parseUserReference('https://x.com/steipete')).toEqual({ kind: 'handle', handle: 'steipete' });
    expect(parseUserReference('https://twitter.com/steipete/')).toEqual({ kind: 'handle', handle: 'steipete' });
    expect(parseUserReference('x.com/steipete?s=20')).toEqual({ kind: 'handle', handle: 'steipete' });
    expect(parseUserReference('https://www.x.com/12345')).toEqual({ kind: 'handle', handle: '12345' });
  });

  it('reads x.com/i/user/<id> URLs as a user ID', () => {
    expect(parseUserReference('https://x.com/i/user/25073877')).toEqual({ kind: 'id', userId: '25073877' });
  });

  it('rejects empty input, invalid handles, non-profile URLs and other hosts', () => {
    expect(parseUserReference('')).toBeNull();
    expect(parseUserReference('@')).toBeNull();
    expect(parseUserReference('stei-pete')).toBeNull();
    expect(parseUserReference('a'.repeat(16))).toBeNull();
    expect(parseUserReference('https://x.com/steipete/status/123')).toBeNull();
    expect(parseUserReference('https://x.com/home')).toBeNull();
    expect(parseUserReference('https://x.com/i/lists/123')).toBeNull();
    expect(parseUserReference('https://example.com/steipete')).toBeNull();
  });
});
