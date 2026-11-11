import { beforeEach, describe, expect, it, vi } from 'vitest';
import { drainHatifRecordings, processHatifRecording, validHatifRecordingUrl, type HatifRecordingJob } from './recordings.js';

const job: HatifRecordingJob = { id: '00000000-0000-4000-8000-000000000081', connection_id: '00000000-0000-4000-8000-000000000082', call_id: '00000000-0000-4000-8000-000000000083', file_id: '00000000-0000-4000-8000-000000000084', provider_url: 'https://api.voxa.sa/recordings/synthetic.mp3?signature=fake', attempts: 0 };
function setup(response: Response | (() => Promise<Response>)) {
  const transport = vi.fn(async () => typeof response === 'function' ? response() : response);
  const upload = vi.fn(async () => {});
  const finish = vi.fn(async () => {});
  return { transport, upload, finish };
}
beforeEach(() => vi.clearAllMocks());

describe('private Hatif recording archive', () => {
  it('allows only HTTPS API or true subdomain audio URLs', () => {
    expect(validHatifRecordingUrl(job.provider_url)?.hostname).toBe('api.voxa.sa');
    expect(validHatifRecordingUrl('https://media.voxa.sa/audio.mp3')?.hostname).toBe('media.voxa.sa');
    for (const value of ['http://api.voxa.sa/audio.mp3', 'https://voxa.sa/audio.mp3', 'https://api.voxa.sa.evil.test/audio.mp3', 'https://user@api.voxa.sa/audio.mp3', 'https://127.0.0.1/audio.mp3', 'https://api.voxa.sa:444/audio.mp3', 'https://api.voxa.sa/audio.mp3#fragment']) expect(validHatifRecordingUrl(value)).toBeNull();
  });

  it('streams, hashes and uploads audio to its private call path before finishing', async () => {
    const { transport, upload, finish } = setup(new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } }));
    await expect(processHatifRecording(job, { transport, upload, finish })).resolves.toBe('ready');
    expect(transport).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ method: 'GET', redirect: 'error' }));
    const path = `telephony/${job.connection_id}/${job.call_id}/${job.file_id}.mp3`;
    expect(upload).toHaveBeenCalledWith(job, new Uint8Array([1, 2, 3]), 'audio/mpeg', path);
    expect(finish).toHaveBeenCalledWith(job.id, 'ready', null, expect.objectContaining({ bytes: 3, mime: 'audio/mpeg', path, hash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
  });

  it('enforces the byte cap during streaming and rejects MIME types and redirects', async () => {
    const large = setup(new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'Content-Type': 'audio/mpeg' } }));
    await expect(processHatifRecording(job, { transport: large.transport, upload: large.upload, finish: large.finish, maxBytes: 3 })).resolves.toBe('parked');
    expect(large.upload).not.toHaveBeenCalled();
    const html = setup(new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }));
    await expect(processHatifRecording(job, { transport: html.transport, upload: html.upload, finish: html.finish })).resolves.toBe('parked');
    const redirect = setup(new Response(null, { status: 302, headers: { Location: 'https://evil.invalid/audio' } }));
    await expect(processHatifRecording(job, { transport: redirect.transport, upload: redirect.upload, finish: redirect.finish })).resolves.toBe('parked');
  });

  it('retries late audio and parks permanent or exhausted failures', async () => {
    const late = setup(new Response(null, { status: 404 }));
    await expect(processHatifRecording(job, { transport: late.transport, upload: late.upload, finish: late.finish })).resolves.toBe('retry');
    const denied = setup(new Response(null, { status: 403 }));
    await expect(processHatifRecording(job, { transport: denied.transport, upload: denied.upload, finish: denied.finish })).resolves.toBe('parked');
    const exhausted = setup(new Response(null, { status: 500 }));
    await expect(processHatifRecording({ ...job, attempts: 7 }, { transport: exhausted.transport, upload: exhausted.upload, finish: exhausted.finish })).resolves.toBe('parked');
  });

  it('parks an arbitrary recording host before any network request', async () => {
    const { transport, upload, finish } = setup(new Response(null));
    await expect(processHatifRecording({ ...job, provider_url: 'https://evil.invalid/audio.mp3' }, { transport, upload, finish })).resolves.toBe('parked');
    expect(transport).not.toHaveBeenCalled(); expect(upload).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith(job.id, 'parked', expect.any(String));
  });

  it('keeps one failed recording job independent of the next', async () => {
    const process = vi.fn().mockRejectedValueOnce(new Error('synthetic failure')).mockResolvedValueOnce('ready');
    const result = await drainHatifRecordings({ claim: async () => [job, { ...job, id: '00000000-0000-4000-8000-000000000085' }], process });
    expect(result).toMatchObject({ claimed: 2, ready: 1, errors: 1 }); expect(process).toHaveBeenCalledTimes(2);
  });
});
