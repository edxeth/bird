import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('TwitterClient uploadMedia', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch;
  });

  it('uploads an image and sets alt text', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ media_id_string: '999' }),
      })
      .mockResolvedValueOnce({
        ok: true,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: true,
      });

    const client = new TwitterClient({ cookies: validCookies });
    const data = new Uint8Array([1, 2, 3, 4]);
    const result = await client.uploadMedia({ data, mimeType: 'image/png', alt: 'alt text' });

    expect(result.success).toBe(true);
    expect(result.mediaId).toBe('999');
    expect(mockFetch).toHaveBeenCalledTimes(4);

    const [initUrl, initOptions] = mockFetch.mock.calls[0];
    expect(String(initUrl)).toContain('upload.twitter.com');
    expect(initOptions.method).toBe('POST');
    expect(initOptions.body).toBeInstanceOf(URLSearchParams);
    expect((initOptions.body as URLSearchParams).get('command')).toBe('INIT');
    expect((initOptions.body as URLSearchParams).get('media_type')).toBe('image/png');

    const [, appendOptions] = mockFetch.mock.calls[1];
    expect(appendOptions.method).toBe('POST');
    expect(appendOptions.body).toBeInstanceOf(FormData);
    const appendBody = appendOptions.body as FormData;
    expect(appendBody.get('command')).toBe('APPEND');
    expect(appendBody.get('media_id')).toBe('999');
    expect(appendBody.get('segment_index')).toBe('0');
    expect(appendBody.get('media')).toBeInstanceOf(Blob);

    const [, finalizeOptions] = mockFetch.mock.calls[2];
    expect(finalizeOptions.body).toBeInstanceOf(URLSearchParams);
    expect((finalizeOptions.body as URLSearchParams).get('command')).toBe('FINALIZE');
    expect((finalizeOptions.body as URLSearchParams).get('media_id')).toBe('999');

    const [metaUrl, metaOptions] = mockFetch.mock.calls[3];
    expect(String(metaUrl)).toContain('/media/metadata/create.json');
    expect(metaOptions.method).toBe('POST');
    expect(JSON.parse(metaOptions.body)).toEqual({ media_id: '999', alt_text: { text: 'alt text' } });
  });

  it('uploads a video and polls processing status', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ media_id_string: '777' }),
      })
      .mockResolvedValueOnce({
        ok: true,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ processing_info: { state: 'pending', check_after_secs: 0 } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ processing_info: { state: 'succeeded' } }),
      });

    const client = new TwitterClient({ cookies: validCookies });
    const data = new Uint8Array([1, 2, 3, 4, 5]);
    const result = await client.uploadMedia({ data, mimeType: 'video/mp4', alt: 'ignored' });

    expect(result.success).toBe(true);
    expect(result.mediaId).toBe('777');
    expect(mockFetch).toHaveBeenCalledTimes(4);

    const [, finalizeOptions] = mockFetch.mock.calls[2];
    expect((finalizeOptions.body as URLSearchParams).get('command')).toBe('FINALIZE');

    const [statusUrl] = mockFetch.mock.calls[3];
    expect(String(statusUrl)).toContain('command=STATUS');
  });

  // Q6 (lead media-upload/L-gives-up-as-ready): an upload that X has not finished after 20 status checks fails, so
  // the post that would carry it is not sent; a failure on the last check fails too.
  it.each([
    ['still processing', { state: 'in_progress', check_after_secs: 1 }, 'did not finish'],
    ['failed', { state: 'failed', error: { message: 'bad video' } }, 'bad video'],
  ])('fails when the 20th status check says %s', async (_label, lastInfo, error) => {
    vi.spyOn(TwitterClient.prototype as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep').mockResolvedValue(
      undefined,
    );
    const processing = {
      ok: true,
      json: async () => ({ processing_info: { state: 'in_progress', check_after_secs: 1 } }),
    };
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ media_id_string: '777' }) })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(processing);
    for (let check = 1; check < 20; check += 1) {
      mockFetch.mockResolvedValueOnce(processing);
    }
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ processing_info: lastInfo }) });

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.uploadMedia({ data: new Uint8Array([1, 2, 3]), mimeType: 'video/mp4' });

    expect(mockFetch).toHaveBeenCalledTimes(23);
    expect(result.success).toBe(false);
    expect(result.error).toContain(error);
  });

  // Review F3: once processing started, a STATUS reply without processing_info says nothing about the upload. It
  // counts as a check that did not finish, on the last check and on an earlier one.
  it.each([
    ['the 20th', [20]],
    ['an earlier', [5]],
  ])('fails when %s STATUS reply lacks processing_info and X never finishes', async (_label, emptyChecks) => {
    vi.spyOn(TwitterClient.prototype as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep').mockResolvedValue(
      undefined,
    );
    const processing = {
      ok: true,
      json: async () => ({ processing_info: { state: 'in_progress', check_after_secs: 1 } }),
    };
    const empty = { ok: true, json: async () => ({}) };
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ media_id_string: '777' }) })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(processing);
    for (let check = 1; check <= 20; check += 1) {
      mockFetch.mockResolvedValueOnce(emptyChecks.includes(check) ? empty : processing);
    }

    const client = new TwitterClient({ cookies: validCookies });
    const result = await client.uploadMedia({ data: new Uint8Array([1, 2, 3]), mimeType: 'video/mp4' });

    expect(mockFetch).toHaveBeenCalledTimes(23);
    expect(result.success).toBe(false);
    expect(result.error).toContain('did not finish');
  });
});
