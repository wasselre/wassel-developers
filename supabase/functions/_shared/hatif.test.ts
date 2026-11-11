import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHatifTokenCache, createHatifClient, hatifContactLabel, hatifDuration, hatifTimestamp, mapHatifStatus, normalizeHatifPhone, normalizeHatifWebhook, planHatifContact, stripHatifRecordingUrls, verifyHatifSignature } from './hatif';

const example = {
  callId: '00000000-0000-4000-8000-0000000000c1', workspaceId: '00000000-0000-4000-8000-0000000000a1',
  channelId: '00000000-0000-4000-8000-0000000000b1', creationTime: '2026-10-20T09:15:03.120Z', status: 1, type: 2,
  callerNumber: '+966500000000', calleeNumber: '+966500000001', contactId: '00000000-0000-4000-8000-0000000000d1',
  contactNumber: '+966500000001', pickupTime: '2026-10-20T09:15:11.480Z', hangupTime: '2026-10-20T09:16:53.020Z',
  callLength: '00:01:42', userId: '00000000-0000-4000-8000-0000000000e1', userName: 'Test Agent', aiAgentId: null,
  recordingUrl: 'https://recordings.example.invalid/fake-call.mp3',
  transcription: { text: 'ألو. معك وكيل تجريبي من شركة تجريبية.', words: [{ text: 'ألو', start: .5, end: .8, type: 'word', speaker: 'speaker_1', role: 'Customer' }] },
  summary: '### الغرض\n∙ متابعة طلب تجريبي', sentiment: 2,
  evaluationCriteriaResult: [{ id: 'criterion-1', dataType: 'Boolean', description: 'Agent introduced the company', value: 'true', rationale: 'Fake rationale' }],
};

beforeEach(() => clearHatifTokenCache());
describe('Hatif published call contract', () => {
  it('maps all documented states, observed code 9 and unknown/missing states without dropping them', () => {
    expect(['active','completed','missed','rejected_by_caller','rejected_by_callee','no_answer','cancelled','failed','ringing'].map((_,i) => mapHatifStatus(i)))
      .toEqual(['active','completed','missed','rejected_by_caller','rejected_by_callee','no_answer','cancelled','failed','ringing']);
    expect(mapHatifStatus(9)).toBe('missed');
    expect(mapHatifStatus(99)).toBe('unknown');
    expect(mapHatifStatus(undefined)).toBe('unknown');
    expect(mapHatifStatus('')).toBe('unknown');
  });
  it('normalizes Saudi and international numbers, call lengths and UTC zone-less timestamps', () => {
    expect(normalizeHatifPhone('0501234567')).toBe('+966501234567');
    expect(normalizeHatifPhone('9660501234567')).toBe('+966501234567');
    expect(normalizeHatifPhone('962790000001')).toBe('+962790000001');
    expect(normalizeHatifPhone('not a number')).toBeNull();
    expect(hatifDuration('00:01:42')).toBe(102);
    expect(hatifDuration('01:42')).toBe(102);
    expect(hatifTimestamp('2026-07-23T13:09:30.858173')).toBe('2026-07-23T13:09:30.858Z');
    expect(hatifTimestamp('2026-10-20T09:15:03.120Z')).toBe('2026-10-20T09:15:03.120Z');
  });
  it('parses the real-shaped example, strips every recording URL and tolerates optional transcript roles', () => {
    const result = normalizeHatifWebhook(example);
    if (result.kind !== 'call') throw new Error('call expected');
    expect(result.call).toMatchObject({ provider_call_id: example.callId, direction: 'outbound', status: 'completed', duration_seconds: 102, sentiment: 'neutral' });
    expect(result.recordingUrl).toBe(example.recordingUrl);
    expect(JSON.stringify(result.call.raw_event)).not.toContain('recordingUrl');
    expect(JSON.stringify(result.call.raw_event)).not.toContain(example.recordingUrl);
    const envelope = normalizeHatifWebhook({ data: { call: { ...example, call_id: example.callId, callId: undefined, status: undefined, transcription: { text: 'role omitted', words: [{ text: 'word', speaker: 'speaker_0' }] } } } });
    if (envelope.kind !== 'call') throw new Error(JSON.stringify(envelope));
    expect(envelope.call.status).toBe('unknown');
  });
  it('acknowledges lifecycle events rather than treating them as calls', () => {
    expect(normalizeHatifWebhook({ eventType: 'AssignmentChanged' })).toEqual({ kind: 'ignored', eventType: 'AssignmentChanged' });
    expect(normalizeHatifWebhook({ eventType: 'LastEventUpdated' }).kind).toBe('ignored');
  });
  it('verifies lowercase raw-body HMAC and rejects altered or malformed signatures', async () => {
    const raw = JSON.stringify(example), key = await crypto.subtle.importKey('raw',new TextEncoder().encode('channel-key'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const signature = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('');
    expect(await verifyHatifSignature(raw,'channel-key',signature)).toBe(true);
    expect(await verifyHatifSignature(`${raw} `,'channel-key',signature)).toBe(false);
    expect(await verifyHatifSignature(raw,'wrong-key',signature)).toBe(false);
    expect(await verifyHatifSignature(raw,'channel-key',signature.toUpperCase())).toBe(false);
  });
  it('never stores nested provider recording links', () => {
    expect(JSON.stringify(stripHatifRecordingUrls({ data: { recordingUrl: 'https://secret.invalid', recording_url: 'https://other.invalid', text: 'keep' } }))).toBe('{"data":{"text":"keep"}}');
  });
});

describe('Hatif server client', () => {
  const credentials = { clientId: 'fake-client', clientSecret: 'fake-secret' };
  it('caches tokens per connection, retries once on 401 and restricts methods and redirects', async () => {
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/connect/token')) return Response.json({ access_token: `token-${transport.mock.calls.length}`, expires_in: 3600 });
      if (url.includes('/v1/channels/service-account')) return Response.json({ items: [] });
      if (url.includes('/v1/workspaces/users')) return new Response('no',{status:401});
      return Response.json([]);
    });
    const client = createHatifClient({ connectionId: 'one', credentials, transport });
    await client.check(); await client.channels();
    expect(transport.mock.calls.filter(call => String(call[0]).endsWith('/connect/token'))).toHaveLength(1);
    for (const [,init] of transport.mock.calls) expect(init?.redirect).toBe('error');
    await expect(client.users()).rejects.toThrow('401');
    expect(transport.mock.calls.filter(call => String(call[0]).endsWith('/connect/token'))).toHaveLength(2);
    const other = createHatifClient({ connectionId: 'two', credentials, transport });
    await other.check();
    expect(transport.mock.calls.filter(call => String(call[0]).endsWith('/connect/token'))).toHaveLength(3);
  });
  it('parses channel phone objects and workspace staff identities', async () => {
    const transport = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/connect/token') ? Response.json({access_token:'token'})
      : String(input).includes('/channels/') ? Response.json({items:[{id:example.channelId,name:'Sales',phoneNumber:{number:'0501234567'}}]})
      : Response.json([{id:'workspace-record',userId:example.userId,name:'Test Agent',email:'agent@example.test'}]));
    const client = createHatifClient({connectionId:'parse',credentials,transport});
    expect(await client.channels()).toEqual([{id:example.channelId,name:'Sales',number:'+966501234567',workspaceId:null}]);
    expect(await client.users()).toEqual([{id:example.userId,userId:example.userId,name:'Test Agent',email:'agent@example.test',active:true}]);
  });
  it('uses partial contact search but saves only an exact phone match', async () => {
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/connect/token')) return Response.json({access_token:'token'});
      if (url.endsWith('/v1/contacts/search')) return Response.json({items:[{id:'other',phoneNumber:'+9665012345678'},{id:example.contactId,phoneNumber:'966501234567',name:'Person entered',isAnonymous:false}]});
      if (init?.method === 'PUT') return Response.json({id:{id:example.contactId,name:'Client · C-1'}});
      throw new Error(`unexpected ${init?.method} ${url}`);
    });
    const client = createHatifClient({connectionId:'contacts',credentials,transport});
    expect((await client.findContact('+966501234567'))?.id).toBe(example.contactId);
    expect(await client.saveContact('+966501234567','Client · C-1',example.contactId)).toBe(example.contactId);
    expect(transport.mock.calls.at(-1)?.[1]?.method).toBe('PUT');
  });
});

describe('Hatif contact-name planning', () => {
  it('builds the name and code label within 100 Unicode characters', () => {
    expect(hatifContactLabel('عميل تجريبي','C-1')).toBe('عميل تجريبي · C-1');
    expect(Array.from(hatifContactLabel('ن'.repeat(98),'12345'))).toHaveLength(100);
  });
  it('keeps a person-entered Hatif name and updates only our previous label', () => {
    expect(planHatifContact({desiredName:'Client · C-1',sentName:'Old · C-1',contact:{id:'id',name:'A person typed this',isAnonymous:false}}).action).toBe('keep');
    expect(planHatifContact({desiredName:'Client · C-1',sentName:'Old · C-1',contact:{id:'id',name:'Old · C-1',isAnonymous:false}}).action).toBe('write');
    expect(planHatifContact({desiredName:'Client · C-1',contact:{id:'id',name:'Client · C-1'}}).action).toBe('skip');
  });
});
