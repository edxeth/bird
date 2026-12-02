import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** A fixture from tests/fixtures/fxtwitter (real FxTwitter responses, fetched 2026-12-02, some trimmed). */
export function fxFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'fxtwitter', name), 'utf8')) as Record<
    string,
    unknown
  >;
}

type Reply = { status: number; body: unknown; headers?: Record<string, string> } | Error;

/**
 * A fake fetch for FxTwitterClient: answers each request path (with query) from `routes`, in order when a route holds
 * a list, and records every request. An unknown path answers 404 "Not found", like FxTwitter.
 */
export function fakeFxFetch(routes: Record<string, Reply | Reply[]>) {
  const requests: Array<{ url: string; headers: Record<string, string>; redirect?: RequestRedirect }> = [];
  const served = new Map<string, number>();
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, headers: { ...(init?.headers as Record<string, string>) }, redirect: init?.redirect });
    const path = url.replace('https://api.fxtwitter.com', '');
    const route = routes[path];
    const index = served.get(path) ?? 0;
    served.set(path, index + 1);
    const reply = Array.isArray(route) ? route[Math.min(index, route.length - 1)] : route;
    if (reply instanceof Error) {
      throw reply;
    }
    const { status, body, headers } = reply ?? { status: 404, body: { code: 404, message: 'Not found' } };
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  };
  return { fetch: fetchImpl as typeof fetch, requests };
}
