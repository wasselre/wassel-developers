/**
 * AI-22: an official line's voice note is kept in storage and queued for transcription only while the
 * capability is on, and nothing here can fail the delivery. Fake storage, database and Meta.
 */
import { describe, expect, it, vi } from 'vitest';
import { transcription } from '../../../config/runtimeBindings.js';
import { cloudVoiceMediaId, queueCloudVoiceNote, queueGatewayVoiceNote, transcriptionEnabled, type VoiceNoteRow } from './voiceNotes.js';

vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => { throw new Error('no real database in tests'); } }));

const row: VoiceNoteRow = { id: 'wamid.voice1', kind: 'audio', flow: 'in', media_file_id: 'wc_1234567890', media_mime: 'audio/ogg; codecs=opus' };

function fakes(opts: { kept?: boolean; answer?: string; metaStatus?: number; open?: string } = {}) {
  const upload = vi.fn(async () => ({ data: {}, error: null }));
  const download = vi.fn(async () => (opts.kept ? { data: new Blob(['x']), error: null } : { data: null, error: { message: 'Object not found' } }));
  const rpc = vi.fn(async (name: string) => ({ data: name === 'transcription_open' ? opts.open ?? 'open' : opts.answer ?? 'queued', error: null }));
  const db = { storage: { from: vi.fn(() => ({ upload, download })) }, rpc } as never;
  const fetcher = vi.fn(async (url: string) => {
    if (url.startsWith('https://graph.facebook.com/')) {
      return new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', mime_type: 'audio/ogg' }), { status: opts.metaStatus ?? 200 });
    }
    return new Response('ogg-bytes', { status: 200 });
  }) as unknown as typeof fetch;
  return { db, fetcher, upload, rpc };
}

describe('queueCloudVoiceNote', () => {
  it('ships on (11 Dec 2026, Saad: voice notes for the assistant); the company switch still decides', () => {
    expect(transcription.activation.enabled).toBe(true);
    expect(transcriptionEnabled()).toBe(true);
  });

  it('does nothing while the capability is off', async () => {
    const f = fakes();
    expect(await queueCloudVoiceNote(row, { enabled: false, token: 't', db: f.db, fetcher: f.fetcher })).toBe('off');
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('keeps the file where the inbox reads it and queues the job', async () => {
    const f = fakes();
    expect(await queueCloudVoiceNote(row, { enabled: true, token: 't', db: f.db, fetcher: f.fetcher })).toBe('queued');
    expect(f.upload).toHaveBeenCalledWith('whatsapp-media/cloud/1234567890', expect.anything(), { contentType: 'audio/ogg', upsert: true });
    expect(f.rpc).toHaveBeenCalledWith('transcription_enqueue_message',
      { p_message_id: 'wamid.voice1', p_bucket: 'wassel-files', p_path: 'whatsapp-media/cloud/1234567890', p_mime: 'audio/ogg; codecs=opus' });
  });

  it('reuses a copy already kept, and reports the database refusal', async () => {
    const f = fakes({ kept: true, answer: 'not_offered' });
    expect(await queueCloudVoiceNote(row, { enabled: true, token: 't', db: f.db, fetcher: f.fetcher })).toBe('not_offered');
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it('asks the switch and the plan before fetching anything from Meta (RV-3)', async () => {
    const off = fakes({ open: 'switched_off' });
    expect(await queueCloudVoiceNote(row, { enabled: true, token: 't', db: off.db, fetcher: off.fetcher })).toBe('switched_off');
    expect(off.fetcher).not.toHaveBeenCalled();
    expect(off.upload).not.toHaveBeenCalled();
    expect(off.rpc).toHaveBeenCalledTimes(1);
    // Outside the plan: nothing fetched; the database notes the reason on the message.
    const out = fakes({ open: 'not_offered', answer: 'not_offered' });
    expect(await queueCloudVoiceNote(row, { enabled: true, token: 't', db: out.db, fetcher: out.fetcher })).toBe('not_offered');
    expect(out.fetcher).not.toHaveBeenCalled();
    expect(out.upload).not.toHaveBeenCalled();
    expect(out.rpc).toHaveBeenLastCalledWith('transcription_enqueue_message', expect.objectContaining({ p_message_id: 'wamid.voice1' }));
  });

  it('never throws: Meta refusing the file queues nothing', async () => {
    const f = fakes({ metaStatus: 404 });
    expect(await queueCloudVoiceNote(row, { enabled: true, token: 't', db: f.db, fetcher: f.fetcher })).toBe('not_kept');
    expect(f.rpc).not.toHaveBeenCalledWith('transcription_enqueue_message', expect.anything());
    expect(await queueCloudVoiceNote(row, { enabled: true, token: 't' })).toBe('error');
  });

  it('only a customer\'s audio from an official line counts', () => {
    expect(cloudVoiceMediaId(row)).toBe('1234567890');
    expect(cloudVoiceMediaId({ ...row, flow: 'out' })).toBeNull();
    expect(cloudVoiceMediaId({ ...row, kind: 'image' })).toBeNull();
    expect(cloudVoiceMediaId({ ...row, media_file_id: 'gateway-file.ogg' })).toBeNull();
  });
});

describe('queueGatewayVoiceNote', () => {
  const voice = { id: 'false_966500000000@c.us_VOICE1', flow: 'in', kind: 'audio', mime: 'audio/ogg; codecs=opus' };
  const kept = 'whatsapp-media/app_sales/VOICE1.oga';

  it('queues the copy the webhook kept, in the bucket the inbox reads', async () => {
    const f = fakes();
    expect(await queueGatewayVoiceNote(voice, kept, { enabled: true, db: f.db })).toBe('queued');
    expect(f.rpc).toHaveBeenCalledWith('transcription_enqueue_message', { p_message_id: voice.id, p_bucket: 'wassel-files', p_path: kept, p_mime: voice.mime });
  });

  it('passes on what the database says (switched off, not in the plan, already done)', async () => {
    for (const answer of ['switched_off', 'not_offered', 'has_transcript', 'exists']) {
      expect(await queueGatewayVoiceNote(voice, kept, { enabled: true, db: fakes({ answer }).db })).toBe(answer);
    }
  });

  it('queues nothing without a kept copy, for staff audio, other media, or while the capability is off', async () => {
    const f = fakes();
    expect(await queueGatewayVoiceNote(voice, null, { enabled: true, db: f.db })).toBe('not_kept');
    expect(await queueGatewayVoiceNote({ ...voice, flow: 'out' }, kept, { enabled: true, db: f.db })).toBe('not_audio');
    expect(await queueGatewayVoiceNote({ ...voice, kind: 'image' }, kept, { enabled: true, db: f.db })).toBe('not_audio');
    expect(await queueGatewayVoiceNote(voice, kept, { enabled: false, db: f.db })).toBe('off');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('never throws into the webhook', async () => {
    const db = { rpc: vi.fn(async () => { throw new Error('network down'); }) } as never;
    expect(await queueGatewayVoiceNote(voice, kept, { enabled: true, db })).toBe('error');
  });
});
