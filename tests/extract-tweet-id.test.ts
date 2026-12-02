import { describe, expect, it, vi } from 'vitest';
import { extractTweetId, resolveTweetId } from '../src/lib/extract-tweet-id.js';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const redirectTo = (location: string): FetchLike =>
  vi.fn<FetchLike>(async () => new Response(null, { status: 301, headers: { location } }));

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

  // Review F5: a meta tag inside a comment or a script is text, not a refresh element; the real refresh counts.
  it.each([
    ['an HTML comment', '<!-- <meta http-equiv=refresh content="0;url=https://x.com/u/status/41"> -->'],
    ['a script', '<script>var s=\'<meta http-equiv="refresh" content="0;url=https://x.com/u/status/41">\';</script>'],
    ['a title', '<title><meta http-equiv=refresh content="0;url=https://x.com/u/status/41"></title>'],
  ])('ignores a meta refresh inside %s', async (_label, inactive) => {
    const html = `<head>${inactive}<noscript><meta http-equiv=refresh content="0;url=https://x.com/u/status/42"></noscript></head>`;
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    await expect(resolveTweetId('https://t.co/xyz', { fetch: fetchImpl })).resolves.toBe('42');
  });

  // Review round 2 F5: text that only looks like a meta tag (inside a quoted attribute value, a textarea, a template,
  // or a script after <!--<script>) is not an element; the real refresh in <noscript> counts.
  it.each([
    [
      'a quoted attribute value',
      `<span title='<meta http-equiv=refresh content="0;url=https://x.com/u/status/41">'></span>`,
    ],
    [
      'a double-quoted attribute value',
      '<a href="#" data-x="<meta http-equiv=refresh content=0;url=https://x.com/u/status/41>">a</a>',
    ],
    ['a textarea', '<textarea><meta http-equiv=refresh content="0;url=https://x.com/u/status/41"></textarea>'],
    [
      'a template',
      '<template><div><meta http-equiv=refresh content="0;url=https://x.com/u/status/41"></div></template>',
    ],
    [
      'a double-escaped script',
      '<script><!--<script></script><meta http-equiv=refresh content="0;url=https://x.com/u/status/41">--></script>',
    ],
  ])('ignores meta refresh text inside %s', async (_label, inactive) => {
    const html = `<head>${inactive}<noscript><meta http-equiv=refresh content="0;url=https://x.com/u/status/42"></noscript></head>`;
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    await expect(resolveTweetId('https://t.co/xyz', { fetch: fetchImpl })).resolves.toBe('42');
  });

  // Review round 2 F5: a tag the page ends inside is not an element.
  it('ignores a meta tag that the page ends inside', async () => {
    const html =
      '<noscript><meta http-equiv=refresh content="0;url=https://x.com/u/status/42"></noscript><meta http-equiv=refresh content="0;url=https://x.com/u/status/41"';
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    await expect(resolveTweetId('https://t.co/xyz', { fetch: fetchImpl })).resolves.toBe('42');
  });

  // Review round 2 F5: character references in the refresh URL are decoded as a browser decodes them.
  it('decodes numeric character references in the meta refresh URL', async () => {
    const html = '<meta http-equiv="&#114;efresh" content="0;url=https://x.com/u/status/4&#50;?a=1&amp;b=2&#x26;c=3">';
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    await expect(resolveTweetId('https://t.co/xyz', { fetch: fetchImpl })).resolves.toBe('42');
  });

  // Review round 2 F5: fail closed. When the page does not say one target clearly, bird reports an error and never
  // picks one of the candidates.
  it.each([
    [
      'two refresh elements with different targets',
      '<meta http-equiv=refresh content="0;url=https://x.com/u/status/41"><meta http-equiv=refresh content="0;url=https://x.com/u/status/42">',
    ],
    [
      'a named character reference bird does not decode',
      '<meta http-equiv=refresh content="0;url=https://x.com/u/status/42&copy;">',
    ],
    ['a partial url key', '<meta http-equiv=refresh content="0; u=https://x.com/u/status/42">'],
    [
      'a refresh to the page itself next to a target',
      '<meta http-equiv=refresh content="5"><meta http-equiv=refresh content="0;url=https://x.com/u/status/42">',
    ],
  ])('rejects a page with %s', async (_label, html) => {
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(html, { status: 200 }));
    const error = await resolveTweetId('https://t.co/xyz', { fetch: fetchImpl }).catch((caught: unknown) => caught);
    expect((error as Error).message.startsWith('Could not resolve https://t.co/xyz: unclear meta refresh: ')).toBe(
      true,
    );
    expect((error as Error).message).not.toContain('status/');
  });

  // Review F5: only an http(s) URL on an X host counts as a post link, whatever its path.
  it.each(['ftp://x.com/u/status/42', 'javascript://x.com/u/status/42', 'file://x.com/u/status/42'])(
    'rejects a redirect to the non-web URL %s',
    async (location) => {
      await expect(resolveTweetId('https://t.co/demo', { fetch: redirectTo(location) })).rejects.toThrow(
        'https://t.co/demo does not lead to a post',
      );
    },
  );

  // Review F4: the error names the short link and at most the target's scheme and host, never its credentials, path,
  // query or fragment, which may hold tokens.
  it('does not print the path, query, fragment or credentials of a non-post target', async () => {
    const fetchImpl = redirectTo('https://user:pw@files.example.invalid:8443/doc/secret?token=DEMO#frag');
    const error = await resolveTweetId('https://t.co/demo', { fetch: fetchImpl }).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe(
      'https://t.co/demo does not lead to a post (it points to a page on https://files.example.invalid:8443).',
    );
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
  // Review F4: the invalid URL itself is not printed, as it may hold a token.
  it.each([
    ['Location', () => new Response(null, { status: 302, headers: { location: 'http://[bad?token=DEMO' } })],
    [
      'meta refresh',
      () => new Response('<meta http-equiv="refresh" content="0;url=http://[bad?token=DEMO">', { status: 200 }),
    ],
  ])('names the link when the %s URL is invalid', async (source, respond) => {
    const fetchImpl = vi.fn<FetchLike>(async () => respond());
    const error = await resolveTweetId('https://t.co/abc', { fetch: fetchImpl }).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe(`Could not resolve https://t.co/abc: invalid ${source} URL`);
    expect((error as Error).cause).toBeInstanceOf(TypeError);
  });

  // Requirement: a t.co link that leads elsewhere fails with an error naming the link.
  it('rejects a t.co link that does not lead to a status URL', async () => {
    const fetchImpl = redirectTo('https://example.com/news/x.com/a/status/1');
    await expect(resolveTweetId('https://t.co/news1', { fetch: fetchImpl })).rejects.toThrow(
      'https://t.co/news1 does not lead to a post (it points to a page on https://example.com).',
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
