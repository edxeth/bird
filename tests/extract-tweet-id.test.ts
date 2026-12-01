import { describe, expect, it, vi } from 'vitest';
import { extractTweetId, resolveTweetId } from '../src/lib/extract-tweet-id.js';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const redirectTo = (location: string): FetchLike =>
  vi.fn(async () => new Response(null, { status: 301, headers: { location } }));

describe('extractTweetId alternative hosts', () => {
  // Requirement: mobile and embed-fixer hosts are accepted like x.com status URLs.
  it.each([
    'https://mobile.twitter.com/alice/status/1234567890123456789',
    'https://mobile.x.com/alice/status/1234567890123456789',
    'https://vxtwitter.com/alice/status/1234567890123456789',
    'https://fxtwitter.com/alice/status/1234567890123456789',
    'https://fixupx.com/alice/status/1234567890123456789',
  ])('extracts the ID from %s', (url) => {
    expect(extractTweetId(url)).toBe('1234567890123456789');
  });
});

describe('resolveTweetId', () => {
  // Requirement: plain IDs and status URLs resolve without any network request.
  it('does not fetch for IDs and status URLs', async () => {
    const fetchImpl = vi.fn<FetchLike>();
    await expect(resolveTweetId('1234567890123456789', { fetch: fetchImpl })).resolves.toBe('1234567890123456789');
    await expect(resolveTweetId('https://x.com/alice/status/42?s=20', { fetch: fetchImpl })).resolves.toBe('42');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // Requirement: t.co links are followed via the Location header, without cookies and without following redirects.
  it('follows a t.co link to the status ID via the Location header', async () => {
    const fetchImpl = redirectTo('https://x.com/alice/status/1234567890123456789');
    await expect(resolveTweetId('https://t.co/AbC123xyz', { fetch: fetchImpl })).resolves.toBe('1234567890123456789');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0] ?? [];
    expect(url).toBe('https://t.co/AbC123xyz');
    expect(init?.redirect).toBe('manual');
    expect(init?.credentials).toBe('omit');
    expect(new Headers(init?.headers).has('cookie')).toBe(false);
  });

  // Requirement: scheme-less t.co links are accepted too.
  it('accepts t.co links without a scheme', async () => {
    const fetchImpl = redirectTo('https://twitter.com/i/web/status/99');
    await expect(resolveTweetId('t.co/AbC123xyz', { fetch: fetchImpl })).resolves.toBe('99');
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toBe('https://t.co/AbC123xyz');
  });

  // Requirement: t.co may answer 200 with an HTML meta refresh instead of a redirect.
  it('falls back to the meta refresh target in a 200 response', async () => {
    const html =
      '<head><noscript><META http-equiv="refresh" content="0;URL=https://x.com/bob/status/77?s=1&amp;t=2"></noscript></head>';
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    await expect(resolveTweetId('https://t.co/xyz', { fetch: fetchImpl })).resolves.toBe('77');
  });

  // F4: HTML attributes may come in any order, with double, single or no quotes.
  it.each([
    ['content before http-equiv', '<meta content="0; url=https://x.com/alice/status/77" http-equiv="refresh">'],
    ['single quotes', "<meta http-equiv='refresh' content='0;url=https://x.com/alice/status/77'>"],
    ['unquoted attributes', '<meta http-equiv=refresh content=0;url=https://x.com/alice/status/77>'],
    [
      'other attributes and a quoted URL',
      '<meta name=x content="0; URL=\'https://x.com/alice/status/77\'" HTTP-EQUIV="Refresh" />',
    ],
  ])('reads the meta refresh target with %s', async (_label, html) => {
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    await expect(resolveTweetId('https://t.co/xyz', { fetch: fetchImpl })).resolves.toBe('77');
  });

  // F5: a failure while reading the body names the link and keeps the original error as cause.
  it('names the link when reading the response body fails', async () => {
    const bodyError = new Error('body timed out');
    const response = { status: 200, ok: true, headers: new Headers(), text: async () => Promise.reject(bodyError) };
    const fetchImpl = vi.fn<FetchLike>(async () => response as unknown as Response);
    const error = await resolveTweetId('https://t.co/abc', { fetch: fetchImpl }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Could not resolve https://t.co/abc: reading the response failed: body timed out',
    );
    expect((error as Error).cause).toBe(bodyError);
  });

  // F5: an invalid Location or meta refresh URL names the link and keeps the URL parser error as cause.
  it.each([
    ['Location', () => new Response(null, { status: 302, headers: { location: 'http://[bad' } })],
    ['meta refresh', () => new Response('<meta http-equiv="refresh" content="0;url=http://[bad">', { status: 200 })],
  ])('names the link when the %s URL is invalid', async (source, respond) => {
    const fetchImpl = vi.fn<FetchLike>(async () => respond());
    const error = await resolveTweetId('https://t.co/abc', { fetch: fetchImpl }).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe(`Could not resolve https://t.co/abc: invalid ${source} URL "http://[bad"`);
    expect((error as Error).cause).toBeInstanceOf(TypeError);
  });

  // Requirement: a t.co link that leads elsewhere fails with an error naming the link.
  it('rejects a t.co link that does not lead to a status URL', async () => {
    const fetchImpl = redirectTo('https://example.com/news/x.com/a/status/1');
    await expect(resolveTweetId('https://t.co/news1', { fetch: fetchImpl })).rejects.toThrow(
      'https://t.co/news1 does not lead to a post (it points to https://example.com/news/x.com/a/status/1)',
    );
  });

  // Requirement: an unknown t.co link fails with an error naming the link and the HTTP status.
  it('rejects a t.co link that t.co does not know', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => new Response('not found', { status: 404 }));
    await expect(resolveTweetId('https://t.co/missing', { fetch: fetchImpl })).rejects.toThrow(
      'Could not resolve https://t.co/missing: HTTP 404',
    );
  });

  // Requirement: a network failure names the link.
  it('names the link when the request fails', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => {
      throw new Error('getaddrinfo ENOTFOUND t.co');
    });
    await expect(resolveTweetId('https://t.co/abc', { fetch: fetchImpl })).rejects.toThrow(
      'Could not resolve https://t.co/abc: getaddrinfo ENOTFOUND t.co',
    );
  });
});
