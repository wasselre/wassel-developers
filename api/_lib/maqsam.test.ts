import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { maqsam as binding } from '../../config/runtimeBindings.js';
import { autoLoginUrl, fetchRecording, getCall, listCalls, mapMaqsamStatus, maqsamCallUuid, parseCall, type MaqsamConnection } from './maqsam';
import { callSummary, transcriptionText, providerPhone } from './maqsamIngest';
const fixture = { id: 42, timestamp: 1791260000, state: 'completed', type: 'outbound', summary: { ar: 'ملخص تجريبي', en: 'Synthetic summary' }, transcription: 'Synthetic transcript', agents: [] };
const connection: MaqsamConnection = { connectionId: '00000000-0000-4000-8000-000000000051', apiOrigin: 'https://api.fake1.maqsam.com', portalOrigin: 'https://portal.fake1.maqsam.com', clientId: 'test-id', clientSecret: 'test-secret', status: 'live' };
const wasEnabled = binding.enabled;
beforeEach(() => { binding.enabled = true; vi.stubEnv('MAQSAM_ENABLED','true'); });
afterEach(() => { binding.enabled = wasEnabled; vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe('documented Maqsam v3 contract', () => {
  it('keeps international provider numbers in E.164 without adding a Saudi prefix',()=>{
    expect(providerPhone('962790000001')).toBe('+962790000001');
    expect(providerPhone('966500000001')).toBe('+966500000001');
    expect(providerPhone('0500000001')).toBe('+966500000001');
    expect(providerPhone('Customer name')).toBeNull();
  });
  it('parses message envelopes instead of silently dropping all calls', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => Response.json({ result: 'success', message: [fixture] })));
    expect(await listCalls({ start_time: 1791260000 }, connection)).toEqual([fixture]);
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toContain('start_time=1791260000');
  });
  it('unwraps call detail and rejects undocumented malformed payloads',async()=> {
    vi.stubGlobal('fetch',vi.fn(async () => Response.json({ result: 'success', message: fixture })));
    expect(await getCall({ id: 42 }, connection)).toEqual(fixture);
    expect(() => parseCall({ id: 42 })).toThrow();
    await expect(getCall({ id: '../42' }, connection)).rejects.toThrow('identifier');
  });
  it('selects Arabic summaries and uses the documented transcript/segments',()=> {
    expect(callSummary(fixture)).toBe('ملخص تجريبي');
    expect(transcriptionText(fixture)).toBe('Synthetic transcript');
    expect(transcriptionText({...fixture,transcription:null,segments:[{speaker:'customer',start_time:0,end_time:1,content:'Synthetic words'}]})).toBe('customer: Synthetic words');
  });
  it.each([['busy','no_answer'],['no_answer','no_answer'],['abandoned','missed'],['out_of_hours','missed'],['timedout','no_answer'],['canceled','cancelled'],['rejected','rejected_by_callee'],['in_progress','active'],['initiated','ringing'],['ringing','ringing'],['new_provider_state','unknown'],[undefined,'unknown']])('maps %s correctly', (input,output)=>expect(mapMaqsamStatus(input)).toBe(output));
  it('derives stable provider identifiers',async()=>{
    expect(await maqsamCallUuid(42)).toBe(await maqsamCallUuid('42'));
    expect(await maqsamCallUuid(43)).not.toBe(await maqsamCallUuid(42));
  });
  it('creates a scoped one-minute auto-login URL with no long-lived credentials',async()=>{
    const transport=vi.fn(async()=>Response.json({result:{token:'short-lived-token'}}));vi.stubGlobal('fetch',transport);
    const url=new URL(await autoLoginUrl('agent@example.test','966500000001',connection));
    expect(url.origin).toBe('https://portal.fake1.maqsam.com');
    expect(url.searchParams.get('continue_path')).toBe('/phone/dialer#autodial=966500000001');
    expect(transport.mock.calls).toHaveLength(1);
    expect(url.toString()).not.toContain('test-secret');
  });
  it('keeps the receiving-session URL free of auto-dial instructions',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({result:{token:'short-lived-token'}})));
    const url=new URL(await autoLoginUrl('agent@example.test',undefined,connection));
    expect(url.searchParams.get('continue_path')).toBe('/phone/dialer');
    expect(url.toString()).not.toContain('autodial');
  });
  it('retrieves MP3 bytes using the current endpoint and exposes 404 as retryable',async()=>{
    const transport=vi.fn(async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'audio/mpeg'}}));vi.stubGlobal('fetch',transport);
    expect((await fetchRecording(42,connection))?.byteLength).toBe(3);
    expect(String(transport.mock.calls[0]![0])).toContain('/v3/recording/id/42');
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(null,{status:404})));expect(await fetchRecording(42,connection)).toBeNull();
  });
  it('rejects HTML and oversized audio and never follows recording redirects',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('<html/>',{headers:{'content-type':'text/html'}})));
    await expect(fetchRecording(42,connection)).rejects.toThrow('not MP3');
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('x',{headers:{'content-type':'audio/mpeg','content-length':String(binding.recordingMaxBytes+1)}})));
    await expect(fetchRecording(42,connection)).rejects.toThrow('limit');
    expect(vi.mocked(fetch).mock.calls[0]![1]?.redirect).toBe('error');
  });
});
