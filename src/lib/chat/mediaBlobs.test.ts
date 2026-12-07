import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchFileBlob, HaberchatClientError } = vi.hoisted(() => {
  class HaberchatClientError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  }
  return { fetchFileBlob: vi.fn<(fileId: string, deviceId?: string, chatWid?: string) => Promise<Blob>>(), HaberchatClientError };
});
vi.mock('@/lib/haberchat/client', () => ({ fetchFileBlob, HaberchatClientError }));

import { initialMediaState, loadMedia, mediaLine } from './mediaBlobs';

// The caches live for the page's life, so every test uses its own file ids.
const chat = '966500000001@c.us';
let blobs = 0;

beforeEach(() => {
  fetchFileBlob.mockReset();
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++blobs}`);
});

describe('chat bubble media downloads', () => {
  it('shows a document without downloading it, while images, video and audio still download on sight', () => {
    expect(initialMediaState('wf_rep/brochure.pdf', 'rep', true)).toEqual({ url: null, status: 'idle', error: null });
    expect(initialMediaState('wf_rep/photo.jpeg', 'rep', false)).toEqual({ url: null, status: 'loading', error: null });
    expect(fetchFileBlob).not.toHaveBeenCalled();
  });

  it('downloads a document on its first tap only; later taps and a reopened chat use the same bytes', async () => {
    fetchFileBlob.mockResolvedValue(new Blob(['%PDF']));
    const first = await loadMedia('wf_rep/a.pdf', 'rep', chat);
    expect(first).toEqual({ url: expect.stringMatching(/^blob:test\//), status: 'ready', error: null });
    expect(fetchFileBlob).toHaveBeenCalledWith('wf_rep/a.pdf', 'rep', chat);

    expect(await loadMedia('wf_rep/a.pdf', 'rep', chat)).toEqual(first);
    expect(initialMediaState('wf_rep/a.pdf', 'rep', true)).toEqual(first);
    expect(fetchFileBlob).toHaveBeenCalledTimes(1);
  });

  it('joins a tap made while the file is still downloading to that download', async () => {
    let finish: (blob: Blob) => void = () => {};
    fetchFileBlob.mockReturnValue(new Promise<Blob>((resolve) => { finish = resolve; }));
    const firstTap = loadMedia('wf_rep/b.pdf', 'rep', chat);
    const secondTap = loadMedia('wf_rep/b.pdf', 'rep', chat);
    finish(new Blob(['%PDF']));

    expect(await secondTap).toEqual(await firstTap);
    expect(fetchFileBlob).toHaveBeenCalledTimes(1);
  });

  it('remembers a file WhatsApp no longer has instead of asking again', async () => {
    fetchFileBlob.mockRejectedValue(new HaberchatClientError(404, 'Not found'));
    expect(await loadMedia('wf_rep/c.pdf', 'rep', chat)).toEqual({ url: null, status: 'unavailable', error: null });
    expect((await loadMedia('wf_rep/c.pdf', 'rep', chat)).status).toBe('unavailable');
    expect(initialMediaState('wf_rep/c.pdf', 'rep', true).status).toBe('unavailable');
    expect(fetchFileBlob).toHaveBeenCalledTimes(1);
  });

  it('tries a failed download again on the next tap', async () => {
    fetchFileBlob
      .mockRejectedValueOnce(new HaberchatClientError(502, 'Gateway timeout'))
      .mockResolvedValueOnce(new Blob(['%PDF']));
    expect(await loadMedia('wf_rep/d.pdf', 'rep', chat)).toEqual({ url: null, status: 'error', error: 'Gateway timeout' });
    expect(initialMediaState('wf_rep/d.pdf', 'rep', true).status).toBe('idle');
    expect((await loadMedia('wf_rep/d.pdf', 'rep', chat)).status).toBe('ready');
    expect(fetchFileBlob).toHaveBeenCalledTimes(2);
  });

  it('never requests a Haberchat-era attachment', async () => {
    expect((await loadMedia('0123456789abcdef01234567', undefined, chat)).status).toBe('unavailable');
    expect(initialMediaState('0123456789abcdef01234567', undefined, true).status).toBe('unavailable');
    expect(fetchFileBlob).not.toHaveBeenCalled();
  });
});

describe('mediaLine', () => {
  // Seen 6 Dec on test: a contact first met on the official line wrote on a Wassel line; the record kept
  // app_official, the image came in on the Wassel line, and fetching through the record's line answered 403.
  it('uses the line the message came in on before the chat record line', () => {
    expect(mediaLine('app_test_line_1', 'app_official')).toBe('app_test_line_1');
  });
  it('falls back to the chat record line for old copies without a line', () => {
    expect(mediaLine(undefined, 'app_official')).toBe('app_official');
    expect(mediaLine(null, { id: 'app_official' })).toBe('app_official');
    expect(mediaLine(undefined, undefined)).toBeUndefined();
  });
});
