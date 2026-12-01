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
const META_TAG_REGEX = /<meta\b([^>]*)>/gi;
// HTML attribute: name, optionally = and a double-quoted, single-quoted or unquoted value
// (an unquoted value runs to whitespace or >, and may hold = as browsers accept it).
const HTML_ATTRIBUTE_REGEX = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;
// Refresh content: a delay, then ; or , and the URL, with or without url= and quotes.
const REFRESH_CONTENT_REGEX = /^\s*\d*(?:\.\d*)?\s*[;,]\s*(?:url\s*=\s*)?(.*)$/is;
const SURROUNDING_QUOTES_REGEX = /^(["'])(.*)\1$/s;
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

function htmlAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(HTML_ATTRIBUTE_REGEX)) {
    const name = match[1].toLowerCase();
    if (!attributes.has(name)) {
      attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '');
    }
  }
  return attributes;
}

/**
 * The URL of the first `<meta http-equiv="refresh" content="0; url=…">` element in an HTML page, or undefined.
 * Attributes may come in any order, quoted or not; `&amp;` in the URL is decoded.
 */
export function metaRefreshUrl(html: string): string | undefined {
  for (const tag of html.matchAll(META_TAG_REGEX)) {
    const attributes = htmlAttributes(tag[1]);
    if (attributes.get('http-equiv')?.trim().toLowerCase() !== 'refresh') {
      continue;
    }
    const target = REFRESH_CONTENT_REGEX.exec(attributes.get('content') ?? '')?.[1]?.trim();
    const unquoted = target?.replace(SURROUNDING_QUOTES_REGEX, '$2').trim();
    if (unquoted) {
      return unquoted.replaceAll('&amp;', '&');
    }
  }
  return undefined;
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
    throw new Error(`${link} does not lead to a post (it points to ${target}).`);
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
    const refresh = metaRefreshUrl(html);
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
    throw resolveError(link, `invalid ${source} URL ${JSON.stringify(target)}`, error);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveError(link: string, detail: string, cause: unknown): Error {
  return new Error(`Could not resolve ${link}: ${detail}`, { cause });
}

function statusIdFromUrl(target: string): string | undefined {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return undefined;
  }
  if (!STATUS_HOSTS.has(url.hostname.toLowerCase())) {
    return undefined;
  }
  return STATUS_PATH_REGEX.exec(url.pathname)?.[1];
}
