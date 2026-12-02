import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { metaRefreshUrl, resolveTweetId, shortLinkUrl } from '../src/lib/extract-tweet-id.js';
import { parseUserReference } from '../src/lib/normalize-handle.js';
import { formatTweetsMarkdown, yamlString } from '../src/lib/output.js';
import { userTweetsDateRangeError } from '../src/lib/twitter-client-user-tweets.js';
import { parseSettingsPageUser } from '../src/lib/twitter-client-users.js';

// Property tests for the parsers and encoders of this change. Each property checks against an oracle that does not
// reuse the code under test: generated inputs carry the expected value, or a hand-written inverse decodes the output.
const T_CO_CODE_REGEX = /^[A-Za-z0-9]{1,12}$/;
const HANDLE_REGEX = /^[A-Za-z0-9_]{1,15}$/;
const UNSAFE_IN_HTML_URL_REGEX = /["'\s<>`]/;
const HEX_REGEX = /^[0-9a-fA-F]+$/;
const LINE_BREAK_REGEX = /[\n\r]/;
const TWEET_ID_REGEX = /^\d{1,19}$/;
const USER_ID_REGEX = /^[0-9]{1,19}$/;
const ALL_DIGITS_REGEX = /^\d+$/;
const TOO_LONG_HANDLE_REGEX = /^[A-Za-z0-9_]{16,20}$/;
const TOO_LONG_DIGITS_REGEX = /^\d{16,20}$/;
const DATE_SHAPE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const RUNS = { numRuns: 200, seed: 20261201 };

const pick = <T>(values: readonly T[]) => fc.constantFrom(...values);
const randomCase = (value: string) =>
  fc
    .array(fc.boolean(), { minLength: value.length, maxLength: value.length })
    .map((upper) => upper.map((isUpper, i) => (isUpper ? value[i].toUpperCase() : value[i].toLowerCase())).join(''));

describe('t.co short links (property)', () => {
  const codeArb = fc.stringMatching(T_CO_CODE_REGEX);

  it('shortLinkUrl canonicalizes every spelling of a t.co link to https://t.co/<code>', () => {
    fc.assert(
      fc.property(
        codeArb,
        pick(['', 'http://', 'https://']).chain((scheme) => randomCase(`${scheme}t.co`)),
        pick(['', '/', '?amp=1', '/#x', '?s=20&t=abc']),
        pick(['', ' ', '\t']),
        (code, prefix, suffix, pad) => {
          expect(shortLinkUrl(`${pad}${prefix}/${code}${suffix}${pad}`)).toBe(`https://t.co/${code}`);
        },
      ),
      RUNS,
    );
  });

  it('shortLinkUrl rejects links on other hosts and other paths', () => {
    fc.assert(
      fc.property(
        codeArb,
        pick(['https://t.co.evil.com/', 'https://xt.co/', 'https://t.com/', 'https://t.co/a/b/', 'ftp://t.co/']),
        (code, prefix) => {
          expect(shortLinkUrl(`${prefix}${code}`)).toBeUndefined();
        },
      ),
      RUNS,
    );
  });

  const hostArb = pick(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']);
  const idArb = fc.bigInt({ min: 1n, max: 2n ** 63n - 1n }).map(String);
  const handleArb = fc.stringMatching(HANDLE_REGEX);

  it('resolveTweetId reads the post ID from a Location redirect to any post URL form', async () => {
    await fc.assert(
      fc.asyncProperty(
        hostArb,
        fc.oneof(handleArb, fc.constant('i/web')),
        idArb,
        pick(['', '/', '?s=20', '/photo/1', '#m']),
        async (host, user, id, suffix) => {
          const location = `https://${host}/${user}/status/${id}${suffix}`;
          const fetchImpl = async () => new Response(null, { status: 301, headers: { location } });
          await expect(resolveTweetId('https://t.co/abc', { fetch: fetchImpl })).resolves.toBe(id);
        },
      ),
      { ...RUNS, numRuns: 100 },
    );
  });

  // URLs as t.co puts them into a page: no whitespace or quotes; & is written as &amp; in HTML.
  const urlArb = fc
    .webUrl({ withQueryParameters: true, withFragments: true })
    .filter((url) => !UNSAFE_IN_HTML_URL_REGEX.test(url));
  const quoteArb = pick(['"', "'", '']);

  it('metaRefreshUrl finds the refresh URL whatever the attribute order, quoting and case', () => {
    fc.assert(
      fc.property(
        urlArb,
        fc.boolean(),
        quoteArb,
        quoteArb,
        pick(['', '"', "'"]),
        randomCase('http-equiv'),
        randomCase('refresh'),
        randomCase('url'),
        pick(['0;', '0; ', '5 ; ', '0,']),
        fc.boolean(),
        (url, contentFirst, contentQuote, equivQuote, urlQuote, equivName, refresh, urlKey, delay, extraAttribute) => {
          // An unquoted attribute value cannot hold spaces or quotes.
          fc.pre(contentQuote !== '' || (!delay.includes(' ') && urlQuote === ''));
          fc.pre(urlQuote === '' || urlQuote !== contentQuote);
          const content = `${delay}${urlKey}=${urlQuote}${url.replaceAll('&', '&amp;')}${urlQuote}`;
          const attributes = [
            `${equivName}=${equivQuote}${refresh}${equivQuote}`,
            `content=${contentQuote}${content}${contentQuote}`,
          ];
          if (contentFirst) {
            attributes.reverse();
          }
          if (extraAttribute) {
            attributes.unshift('name="robots"');
          }
          const html = `<head><meta charset="utf-8"><META ${attributes.join(' ')}></head>`;
          expect(metaRefreshUrl(html)).toBe(url);
        },
      ),
      RUNS,
    );
  });

  // Review round 2 F5: meta tag text that is not an element (in a quoted attribute value, a comment, or a script,
  // style, textarea, title or template) never counts, before or after the real refresh in <noscript>.
  it('metaRefreshUrl ignores meta tag text that is not an element, wherever it stands', () => {
    const contextArb = pick([
      (decoy: string) => `<span title='${decoy}'>x</span>`,
      (decoy: string) => `<p data-a="${decoy}" hidden>`,
      (decoy: string) => `<!-- ${decoy} -->`,
      (decoy: string) => `<script>var s = '${decoy}';</script>`,
      (decoy: string) => `<script><!--<script>${decoy}</script>--></script>`,
      (decoy: string) => `<style>/* ${decoy} */</style>`,
      (decoy: string) => `<textarea>${decoy}</textarea>`,
      (decoy: string) => `<TITLE>${decoy}</title >`,
      (decoy: string) => `<template><div>${decoy}</div></template>`,
    ]);
    const decoysArb = fc.array(fc.tuple(urlArb, contextArb, fc.boolean()), { minLength: 1, maxLength: 4 });
    fc.assert(
      fc.property(urlArb, decoysArb, (url, decoys) => {
        const placed = decoys.map(([decoyUrl, context, before]) => ({
          html: context(`<meta http-equiv=refresh content=0;url=${decoyUrl}>`),
          before,
        }));
        const real = `<noscript><meta http-equiv="refresh" content="0;url=${url.replaceAll('&', '&amp;')}"></noscript>`;
        const html = [
          ...placed.filter((decoy) => decoy.before).map((decoy) => decoy.html),
          real,
          ...placed.filter((decoy) => !decoy.before).map((decoy) => decoy.html),
        ].join('');
        expect(metaRefreshUrl(html)).toBe(url);
      }),
      RUNS,
    );
  });

  it('metaRefreshUrl ignores meta elements that are not a refresh', () => {
    fc.assert(
      fc.property(urlArb, pick(['content-type', 'refreshx', 'x-refresh']), (url, equiv) => {
        expect(metaRefreshUrl(`<meta http-equiv="${equiv}" content="0;url=${url}">`)).toBeUndefined();
      }),
      RUNS,
    );
  });
});

/**
 * Hand-written inverse of a one-line YAML 1.2 double-quoted scalar (spec 7.3.1, escapes in 5.7).
 * Throws on characters that must not appear unescaped, so it also checks that the output is valid YAML.
 */
function parseYamlDoubleQuoted(source: string): string {
  if (source.length < 2 || !source.startsWith('"') || !source.endsWith('"')) {
    throw new Error(`not a double-quoted scalar: ${source}`);
  }
  const simple: Record<string, string> = {
    '0': '\0',
    a: '\x07',
    b: '\b',
    t: '\t',
    '\t': '\t',
    n: '\n',
    v: '\v',
    f: '\f',
    r: '\r',
    e: '\x1b',
    ' ': ' ',
    '"': '"',
    '/': '/',
    '\\': '\\',
    N: '\x85',
    _: '\xa0',
    L: '\u2028',
    P: '\u2029',
  };
  const hexLength: Record<string, number> = { x: 2, u: 4, U: 8 };
  let out = '';
  for (let i = 1; i < source.length - 1; i += 1) {
    const char = source[i];
    const code = char.charCodeAt(0);
    if (char === '"') {
      throw new Error(`unescaped quote at ${i}`);
    }
    // A surrogate half is only valid as part of a pair (YAML holds Unicode scalar values, not UTF-16 units).
    if (code >= 0xd800 && code <= 0xdfff) {
      const low = source.charCodeAt(i + 1);
      if (code > 0xdbff || !(low >= 0xdc00 && low <= 0xdfff)) {
        throw new Error(`unpaired surrogate U+${code.toString(16)} at ${i}`);
      }
      out += source.slice(i, i + 2);
      i += 1;
      continue;
    }
    // Outside c-printable, or a break: must be escaped in a one-line scalar.
    if (
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code >= 0xfffe ||
      code === 0xfeff
    ) {
      throw new Error(`unescaped U+${code.toString(16)} at ${i}`);
    }
    if (char !== '\\') {
      out += char;
      continue;
    }
    const next = source[i + 1];
    if (next in hexLength) {
      const hex = source.slice(i + 2, i + 2 + hexLength[next]);
      if (!HEX_REGEX.test(hex) || hex.length !== hexLength[next]) {
        throw new Error(`bad escape at ${i}`);
      }
      const escaped = Number.parseInt(hex, 16);
      // libyaml rejects an escape of a surrogate half as an invalid Unicode character (Ruby Psych: "found invalid
      // Unicode character escape code").
      if ((escaped >= 0xd800 && escaped <= 0xdfff) || escaped > 0x10ffff) {
        throw new Error(`invalid Unicode escape \\${next}${hex} at ${i}`);
      }
      out += String.fromCodePoint(escaped);
      i += 1 + hexLength[next];
    } else if (next in simple) {
      out += simple[next];
      i += 1;
    } else {
      throw new Error(`unknown escape \\${next} at ${i}`);
    }
  }
  return out;
}

describe('YAML frontmatter scalars (property)', () => {
  // Any UTF-16 string, lone surrogates included; the third branch makes YAML's special characters common.
  const riskyChars = [
    '"',
    '\\',
    ':',
    '#',
    "'",
    '\n',
    '\r',
    '\t',
    '\0',
    '\x7f',
    '\x85',
    '\x9f',
    '\u2028',
    '\u2029',
    '\ufeff',
    '\ufffe',
    '\uffff',
    '\ud800',
    'a',
    ' ',
  ];
  const anyString = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 40 }),
    fc.string({ unit: fc.integer({ min: 0, max: 0xffff }).map((code) => String.fromCharCode(code)), maxLength: 40 }),
    fc.string({ unit: fc.constantFrom(...riskyChars), maxLength: 20 }),
  );

  // Independent of yamlString: iterating a string by code points yields each unpaired surrogate on its own.
  const withReplacementChars = (value: string) =>
    Array.from(value, (codePoint) =>
      codePoint.length === 1 && codePoint >= '\ud800' && codePoint <= '\udfff' ? '\ufffd' : codePoint,
    ).join('');

  // Review F11: any UTF-16 string gives valid YAML; unpaired surrogates, which YAML cannot hold, read back as U+FFFD.
  it('yamlString output is one valid YAML double-quoted scalar that decodes to the input with U+FFFD for unpaired surrogates', () => {
    fc.assert(
      fc.property(anyString, (value) => {
        const encoded = yamlString(value);
        expect(encoded).not.toMatch(LINE_BREAK_REGEX);
        expect(parseYamlDoubleQuoted(encoded)).toBe(withReplacementChars(value));
      }),
      { ...RUNS, numRuns: 500 },
    );
  });

  // Review F11: the round trip is exact for well-formed Unicode, the only strings it is promised for.
  it('yamlString round-trips every well-formed Unicode string exactly', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 40 }), (value) => {
        expect(parseYamlDoubleQuoted(yamlString(value))).toBe(value);
      }),
      { ...RUNS, numRuns: 500 },
    );
  });

  it('Obsidian frontmatter keeps author, handle and id values intact', () => {
    fc.assert(
      fc.property(anyString, fc.stringMatching(HANDLE_REGEX), fc.stringMatching(TWEET_ID_REGEX), (name, handle, id) => {
        const output = formatTweetsMarkdown([{ id, text: 'x', author: { username: handle, name } }], {
          obsidian: true,
        });
        const frontmatter = output.split('\n---\n')[0].split('\n');
        const value = (key: string) => {
          const line = frontmatter.find((candidate) => candidate.startsWith(`${key}: `));
          return parseYamlDoubleQuoted(String(line).slice(key.length + 2));
        };
        expect(value('author')).toBe(withReplacementChars(name));
        expect(value('handle')).toBe(handle);
        expect(value('id')).toBe(id);
      }),
      RUNS,
    );
  });
});

describe('parseUserReference (property)', () => {
  const RESERVED = ['home', 'explore', 'search', 'notifications', 'messages', 'settings', 'i', 'compose'];
  const handleArb = fc.stringMatching(HANDLE_REGEX).filter((handle) => !RESERVED.includes(handle.toLowerCase()));
  const digitsArb = fc.stringMatching(USER_ID_REGEX);
  const padArb = pick(['', ' ', '  ', '\t']);
  const urlPrefixArb = fc
    .tuple(pick(['', 'http://', 'https://']), pick(['', 'www.', 'mobile.']), pick(['x.com', 'twitter.com']))
    .chain(([scheme, sub, host]) => randomCase(`${scheme}${sub}${host}`));
  const urlSuffixArb = pick(['', '/', '?s=20', '/#top', '?t=a&s=b']);

  it('reads every accepted spelling of a handle as that handle', () => {
    fc.assert(
      fc.property(
        handleArb,
        fc.oneof(
          fc.tuple(padArb, padArb).map(
            ([a, b]) =>
              (handle: string) =>
                `${a}@${handle}${b}`,
          ),
          padArb.map(
            (pad) => (handle: string) => (ALL_DIGITS_REGEX.test(handle) ? `@${handle}` : `${pad}${handle}${pad}`),
          ),
          fc.tuple(urlPrefixArb, urlSuffixArb).map(
            ([prefix, suffix]) =>
              (handle: string) =>
                `${prefix}/${handle}${suffix}`,
          ),
        ),
        (handle, spell) => {
          expect(parseUserReference(spell(handle))).toEqual({ kind: 'handle', handle });
        },
      ),
      RUNS,
    );
  });

  it('reads bare digits and /i/user/<id> URLs as that user ID', () => {
    fc.assert(
      fc.property(
        digitsArb,
        fc.oneof(
          padArb.map((pad) => (id: string) => `${pad}${id}${pad}`),
          fc.tuple(urlPrefixArb, urlSuffixArb).map(
            ([prefix, suffix]) =>
              (id: string) =>
                `${prefix}/i/user/${id}${suffix}`,
          ),
        ),
        (id, spell) => {
          expect(parseUserReference(spell(id))).toEqual({ kind: 'id', userId: id });
        },
      ),
      RUNS,
    );
  });

  // Review F14: the expectation depends on the spelling. A bare all-digit value is a user ID of any length (as
  // documented on parseUserReference); as @handle or profile path, a too-long or malformed handle is rejected.
  it('rejects handles that are too long or hold other characters as @handle and profile path, but reads bare digits as an ID', () => {
    const badHandleArb = fc.oneof(
      fc.stringMatching(TOO_LONG_HANDLE_REGEX),
      fc.stringMatching(TOO_LONG_DIGITS_REGEX),
      fc
        .tuple(handleArb, pick(['-', '.', '!', '$', 'é', '%20']), fc.nat(15))
        .map(([handle, bad, at]) => `${handle.slice(0, at)}${bad}${handle.slice(at)}`),
    );
    type Spelling = { spell: (handle: string) => string; bare: boolean };
    fc.assert(
      fc.property(
        badHandleArb,
        fc.oneof(
          fc.constant<Spelling>({ spell: (handle) => `@${handle}`, bare: false }),
          fc.constant<Spelling>({ spell: (handle) => handle, bare: true }),
          urlPrefixArb.map<Spelling>((prefix) => ({ spell: (handle) => `${prefix}/${handle}`, bare: false })),
        ),
        (handle, { spell, bare }) => {
          const expected = bare && ALL_DIGITS_REGEX.test(handle) ? { kind: 'id', userId: handle } : null;
          expect(parseUserReference(spell(handle))).toEqual(expected);
        },
      ),
      RUNS,
    );
  });
});

describe('settings page display name (property)', () => {
  // Review F12: the viewer's name is read from the Relay JSON object whose screen_name is the viewer's, whatever the
  // field order, other fields, escaping, other users around it and how many JSON-in-string layers hold it.
  const handleArb = fc.stringMatching(HANDLE_REGEX);
  const nameArb = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 30 }),
    fc.string({
      unit: pick(['"', '\\', '\\"', ',', ':', '{', '}', 'name', 'screen_name', 'é', '🐦', ' ']),
      maxLength: 12,
    }),
  );
  const extraFieldArb = fc.tuple(
    pick(['created_at_ms', 'description', 'is_blue_verified', 'location', 'avatar']),
    fc.oneof(fc.integer(), fc.boolean(), nameArb),
  );
  const permuted = (entries: Array<[string, unknown]>) =>
    fc
      .shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length })
      .map((shuffled) => Object.fromEntries(shuffled));
  const userObjectArb = (screenName: string, name: string) =>
    fc
      .uniqueArray(extraFieldArb, { selector: ([key]) => key, maxLength: 3 })
      .chain((extras) => permuted([['screen_name', screenName], ['name', name], ...extras]));

  const otherUsersArb = (screenName: string) =>
    fc
      .array(
        fc.tuple(
          handleArb.filter((other) => other.toLowerCase() !== screenName.toLowerCase()),
          nameArb,
        ),
        { maxLength: 3 },
      )
      .chain((others) => fc.tuple(...others.map(([other, otherName]) => userObjectArb(other, otherName))));
  const pageArb = fc.tuple(handleArb, nameArb).chain(([screenName, name]) =>
    fc.record({
      screenName: fc.constant(screenName),
      name: fc.constant(name),
      viewer: userObjectArb(screenName, name),
      before: otherUsersArb(screenName),
      after: otherUsersArb(screenName),
      layers: pick([1, 2]),
    }),
  );

  it('parseSettingsPageUser reads the display name of the viewer object only', () => {
    fc.assert(
      fc.property(pageArb, ({ screenName, name, viewer, before, after, layers }) => {
        const relay = JSON.stringify({
          data: {
            others_before: before,
            viewer: { user_results: { result: { legacy: { name: 'decoy' }, core: viewer, rest_id: '834242' } } },
            others_after: after,
          },
        });
        let payload = relay;
        for (let layer = 0; layer < layers; layer += 1) {
          payload = JSON.stringify(payload);
        }
        const html =
          `<html><script>window.__INITIAL_DATA__={"viewerId":"834242","viewerScreenName":"${screenName}"}</script>` +
          `<script>{"payload":${payload}}</script></html>`;
        expect(parseSettingsPageUser(html)).toEqual({ id: '834242', username: screenName, name });
      }),
      RUNS,
    );
  });
});

describe('userTweetsDateRangeError (property)', () => {
  // Independent calendar: Gregorian leap years, month lengths.
  const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysIn = (year: number, month: number) =>
    month === 2 ? (isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  const pad = (value: number, width: number) => String(value).padStart(width, '0');
  const ymdArb = fc.tuple(
    fc.integer({ min: 0, max: 9999 }),
    fc.integer({ min: 0, max: 13 }),
    fc.integer({ min: 0, max: 32 }),
  );
  const isValid = ([year, month, day]: [number, number, number]) =>
    month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month);
  const format = ([year, month, day]: [number, number, number]) => `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;

  it('accepts exactly the real calendar dates written as YYYY-MM-DD', () => {
    fc.assert(
      fc.property(ymdArb, pick(['since', 'until'] as const), (ymd, key) => {
        const error = userTweetsDateRangeError({ [key]: format(ymd) });
        const value = JSON.stringify(format(ymd));
        expect(error === null).toBe(isValid(ymd));
        // An error names the bad value.
        expect(error ?? value).toContain(value);
      }),
      { ...RUNS, numRuns: 500 },
    );
  });

  it('rejects any value that is not YYYY-MM-DD, naming it', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 12 }).filter((value) => !DATE_SHAPE_REGEX.test(value)),
        (value) => {
          expect(userTweetsDateRangeError({ until: value })).toContain(JSON.stringify(value));
        },
      ),
      RUNS,
    );
  });

  it('accepts two valid dates only when since is strictly before until', () => {
    const validArb = ymdArb.filter(isValid);
    fc.assert(
      // Equal dates come up often on purpose: until is exclusive, so since === until is an error.
      fc.property(validArb, fc.option(validArb, { freq: 3 }), (since, maybeUntil) => {
        const until = maybeUntil ?? since;
        const before = since[0] * 10_000 + since[1] * 100 + since[2] < until[0] * 10_000 + until[1] * 100 + until[2];
        const error = userTweetsDateRangeError({ since: format(since), until: format(until) });
        expect(error === null).toBe(before);
      }),
      RUNS,
    );
  });
});
