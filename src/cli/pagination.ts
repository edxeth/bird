export type PaginationCmdOpts = {
  all?: boolean;
  maxPages?: string;
  cursor?: string;
  delay?: string;
};

const DIGITS_ONLY = /^\d+$/;

/** A positive whole number flag; "1.5", "1e3", "10abc", "0", "-1" and values past Number.MAX_SAFE_INTEGER are rejected. */
export function parsePositiveIntFlag(
  raw: string | undefined,
  flagName: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  const trimmed = raw.trim();
  const value = DIGITS_ONLY.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isSafeInteger(value) || value <= 0) {
    return { ok: false, error: `Invalid ${flagName}. Expected a positive integer. Got ${JSON.stringify(raw)}.` };
  }
  return { ok: true, value };
}

/** `-n, --count`: a positive whole number (see parsePositiveIntFlag), `defaultValue` when the flag is absent. */
export function parseCountFlag(
  raw: string | undefined,
  defaultValue: number,
): { ok: true; value: number } | { ok: false; error: string } {
  const parsed = parsePositiveIntFlag(raw, '--count');
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, value: parsed.value ?? defaultValue };
}

export function parseNonNegativeIntFlag(
  raw: string | undefined,
  flagName: string,
  defaultValue: number,
): { ok: true; value: number } | { ok: false; error: string } {
  const value = Number.parseInt(raw ?? String(defaultValue), 10);
  if (!Number.isFinite(value) || value < 0) {
    return { ok: false, error: `Invalid ${flagName}. Expected a non-negative integer.` };
  }
  return { ok: true, value };
}

export function parsePaginationFlags(
  cmdOpts: PaginationCmdOpts,
  opts?: {
    maxPagesImpliesPagination?: boolean;
    defaultDelayMs?: number;
    includeDelay?: boolean;
  },
):
  | {
      ok: true;
      /** JSON output carries nextCursor: --all, --cursor (or --max-pages where it implies pagination). */
      usePagination: boolean;
      /**
       * Read every page, not up to -n: --all (or --max-pages without --cursor where it implies pagination), still
       * bounded by --max-pages. --cursor without --all reads up to -n, and --max-pages next to it caps that read.
       */
      unbounded: boolean;
      maxPages?: number;
      cursor?: string;
      pageDelayMs?: number;
    }
  | { ok: false; error: string } {
  const maxPagesImpliesPagination = opts?.maxPagesImpliesPagination ?? false;
  const includeDelay = opts?.includeDelay ?? false;
  const defaultDelayMs = opts?.defaultDelayMs ?? 1000;

  const maxPages = parsePositiveIntFlag(cmdOpts.maxPages, '--max-pages');
  if (!maxPages.ok) {
    return maxPages;
  }

  const maxPagesPaginates = maxPagesImpliesPagination && maxPages.value !== undefined;
  const unbounded = Boolean(cmdOpts.all || (maxPagesPaginates && !cmdOpts.cursor));
  const usePagination = Boolean(cmdOpts.all || maxPagesPaginates || cmdOpts.cursor);

  let pageDelayMs: number | undefined;
  if (includeDelay) {
    const delay = parseNonNegativeIntFlag(cmdOpts.delay, '--delay', defaultDelayMs);
    if (!delay.ok) {
      return delay;
    }
    pageDelayMs = delay.value;
  }

  return {
    ok: true,
    usePagination,
    unbounded,
    maxPages: maxPages.value,
    cursor: cmdOpts.cursor,
    pageDelayMs,
  };
}
