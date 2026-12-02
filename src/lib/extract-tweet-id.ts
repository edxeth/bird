import { decodeAttributeValue, htmlStartTags } from './html-tokens.js';

/**
 * Extract tweet ID from a Twitter/X URL or return the input unchanged if it's already an ID.
 * Also matches mobile.twitter.com, mobile.x.com and fixer hosts such as vxtwitter.com,
 * fxtwitter.com and fixupx.com, because the host is matched as a suffix.
 */
const TWEET_URL_REGEX = /(?:twitter\.com|x\.com)\/(?:\w+\/status|i\/web\/status)\/(\d+)/i;
const SHORT_LINK_REGEX = /^(?:https?:\/\/)?t\.co\/([A-Za-z0-9]+)\/?(?:[?#].*)?$/i;
// Where a t.co link may lead for it to count as a post link.
const STATUS_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
]);
const STATUS_PATH_REGEX = /^\/(?:\w+|i\/web)\/status\/(\d+)(?:\/|$)/;
const STATUS_PROTOCOLS = new Set(['http:', 'https:']);
// Refresh content, after the standard's "shared declarative refresh steps": a delay that starts with a digit or a dot,
// then ;, a comma or whitespace, then the URL, optionally after url= and in quotes.
const REFRESH_DELAY_REGEX = /^[\t\n\f\r ]*(?:\d|(?=\.))[\d.]*/;
const REFRESH_SEPARATOR_START_REGEX = /^[\t\n\f\r ;,]/;
const REFRESH_SEPARATOR_REGEX = /^[\t\n\f\r ]*[;,]?[\t\n\f\r ]*/;
const REFRESH_URL_KEY_REGEX = /^url[\t\n\f\r ]*=[\t\n\f\r ]*/i;
const STARTS_WITH_U_REGEX = /^u/i;
const DEFAULT_SHORT_LINK_TIMEOUT_MS = 15_000;

export function extractTweetId(input: string): string {
  // If it's a URL, extract the tweet ID
  const urlMatch = TWEET_URL_REGEX.exec(input);
  if (urlMatch) {
    return urlMatch[1];
  }
  // Assume it's already an ID
  return input;
}

/** The URL parser strips C0 controls and spaces from both ends of a URL; so does this. */
function stripUrlPadding(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  while (end > start && value.charCodeAt(end - 1) <= 0x20) {
    end -= 1;
  }
  return value.slice(start, end);
}

type RefreshTarget =
  | { readonly _tag: 'Ignored' }
  | { readonly _tag: 'SamePage' }
  | { readonly _tag: 'Url'; readonly url: string }
  | { readonly _tag: 'Unclear' };

/** What a browser does with a meta refresh content value (already decoded). */
function refreshTarget(content: string): RefreshTarget {
  const delay = REFRESH_DELAY_REGEX.exec(content);
  if (!delay) {
    return { _tag: 'Ignored' };
  }
  let rest = content.slice(delay[0].length);
  if (rest === '') {
    return { _tag: 'SamePage' };
  }
  if (!REFRESH_SEPARATOR_START_REGEX.test(rest)) {
    return { _tag: 'Ignored' };
  }
  rest = rest.replace(REFRESH_SEPARATOR_REGEX, '');
  const urlKey = REFRESH_URL_KEY_REGEX.exec(rest);
  if (urlKey) {
    rest = rest.slice(urlKey[0].length);
  } else if (STARTS_WITH_U_REGEX.test(rest)) {
    // Browsers skip a partial "url" key in ways bird does not copy; the URL is not certain.
    return { _tag: 'Unclear' };
  }
  const quote = rest[0];
  if (quote === '"' || quote === "'") {
    const close = rest.indexOf(quote, 1);
    rest = close === -1 ? rest.slice(1) : rest.slice(1, close);
  }
  const url = stripUrlPadding(rest);
  return url ? { _tag: 'Url', url } : { _tag: 'SamePage' };
}

/**
 * The URL of the `<meta http-equiv="refresh" content="0; url=…">` element of an HTML page, or undefined when the page
 * has none (or only one that reloads the page itself). Attributes may come in any order, quoted or not; character
 * references such as `&amp;` are decoded. Only elements count: text that looks like a tag inside a quoted attribute
 * value, a comment, or a script, style, template, textarea or title element is skipped; <noscript> content counts,
 * as for a client that runs no scripts (t.co puts its refresh there).
 * Throws when the target is not certain: refresh elements with different targets, a character reference this parser
 * does not decode, or a content value whose URL part browsers read in ways bird does not copy.
 */
export function metaRefreshUrl(html: string): string | undefined {
  const targets = new Set<string>();
  for (const tag of htmlStartTags(html)) {
    const rawEquiv = tag.attributes.get('http-equiv');
    if (tag.name !== 'meta' || tag.inTemplate || rawEquiv === undefined) {
      continue;
    }
    const equiv = decodeAttributeValue(rawEquiv);
    if (equiv === undefined) {
      throw new Error('a meta element has an http-equiv value with a character reference bird does not decode');
    }
    const rawContent = tag.attributes.get('content');
    if (equiv.toLowerCase() !== 'refresh' || rawContent === undefined) {
      continue;
    }
    const content = decodeAttributeValue(rawContent);
    if (content === undefined) {
      throw new Error('the meta refresh content has a character reference bird does not decode');
    }
    const target = refreshTarget(content);
    switch (target._tag) {
      case 'Ignored':
        break;
      case 'Unclear':
        throw new Error('the meta refresh content does not say its URL clearly');
      case 'SamePage':
        targets.add('');
        break;
      case 'Url':
        targets.add(target.url);
        break;
    }
  }
  if (targets.size > 1) {
    throw new Error('the page has meta refresh elements with different targets');
  }
  const [target] = targets;
  return target || undefined;
}

/** Returns the canonical https://t.co/<code> URL when the input is a t.co short link. */
export function shortLinkUrl(input: string): string | undefined {
  const match = SHORT_LINK_REGEX.exec(input.trim());
  return match ? `https://t.co/${match[1]}` : undefined;
}

export type ResolveTweetIdOptions = {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  timeoutMs?: number;
};

/**
 * Like extractTweetId, but also follows t.co short links to the post they point to.
 * The t.co request sends no cookies and does not follow the redirect: the target is read
 * from the Location header, or from the HTML meta refresh when t.co answers 200.
 */
export async function resolveTweetId(input: string, options: ResolveTweetIdOptions = {}): Promise<string> {
  const link = shortLinkUrl(input);
  if (!link) {
    return extractTweetId(input);
  }
  const target = await readShortLinkTarget(link, options);
  const id = statusIdFromUrl(target);
  if (!id) {
    // The target's path, query, fragment and credentials can hold tokens; only its origin is named.
    throw new Error(`${link} does not lead to a post (it points to ${describeTarget(target)}).`);
  }
  return id;
}

async function readShortLinkTarget(link: string, options: ResolveTweetIdOptions): Promise<string> {
  const fetchImpl = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(link, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_SHORT_LINK_TIMEOUT_MS),
    });
  } catch (error) {
    throw resolveError(link, errorMessage(error), error);
  }

  const location = response.headers.get('location');
  if (response.status >= 300 && response.status < 400 && location) {
    return targetUrl(link, location, 'Location');
  }
  if (response.ok) {
    let html: string;
    try {
      html = await response.text();
    } catch (error) {
      throw resolveError(link, `reading the response failed: ${errorMessage(error)}`, error);
    }
    let refresh: string | undefined;
    try {
      refresh = metaRefreshUrl(html);
    } catch (error) {
      // Never guess: a page whose target is not certain is an error. The message names no URL (it may hold a token).
      throw resolveError(link, `unclear meta refresh: ${errorMessage(error)}`, error);
    }
    if (refresh) {
      return targetUrl(link, refresh, 'meta refresh');
    }
    throw new Error(`Could not resolve ${link}: no redirect target in the response.`);
  }
  throw new Error(`Could not resolve ${link}: HTTP ${response.status}.`);
}

function targetUrl(link: string, target: string, source: string): string {
  try {
    return new URL(target, link).href;
  } catch (error) {
    // The invalid URL itself is not shown: it may hold a token, and there is no origin to name safely.
    throw resolveError(link, `invalid ${source} URL`, error);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveError(link: string, detail: string, cause: unknown): Error {
  return new Error(`Could not resolve ${link}: ${detail}`, { cause });
}

/** Scheme and host of a URL, for example `https://example.com`; never its credentials, path, query or fragment. */
function describeTarget(target: string): string {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return 'an invalid URL';
  }
  return url.host ? `a page on ${url.protocol}//${url.host}` : `a ${url.protocol} URL`;
}

function statusIdFromUrl(target: string): string | undefined {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return undefined;
  }
  if (!STATUS_PROTOCOLS.has(url.protocol) || !STATUS_HOSTS.has(url.hostname.toLowerCase())) {
    return undefined;
  }
  return STATUS_PATH_REGEX.exec(url.pathname)?.[1];
}
