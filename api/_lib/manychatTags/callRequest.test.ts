import { describe, expect, it } from 'vitest';
import { parseCallRequest } from './callRequest';
import { contactFromInfo, manychatTagsClient } from './client';

describe('ManyChat call request', () => {
  it('accepts the four events with a numeric contact; drops a project that is not a UUID', () => {
    expect(parseCallRequest({ event: 'location', contact_id: '1234567', project_id: '03254032-0754-4d2b-9739-d1a121eba74e' }))
      .toEqual({ event: 'location', contactId: '1234567', projectId: '03254032-0754-4d2b-9739-d1a121eba74e', tagId: null });
    expect(parseCallRequest({ event: 'call_request', contact_id: 1234567 })).toEqual({ event: 'call_request', contactId: '1234567', projectId: null, tagId: null });
    expect(parseCallRequest({ event: 'register_interest', contact_id: ' 42 ', project_id: 'sama' })).toEqual({ event: 'register_interest', contactId: '42', projectId: null, tagId: null });
    for (const bad of [null, 'x', {}, { event: 'sales_request', contact_id: '1' }, { event: 'location', contact_id: '12a' },
      { event: 'location', contact_id: '{{user_id}}' }, { event: 'location', contact_id: '12345678901234567' }])
      expect(parseCallRequest(bad)).toBeNull();
  });

  it('accepts an ad arrival with its ManyChat tag; a tag that is not a number is dropped (docs/ad-attribution.md)', () => {
    expect(parseCallRequest({ event: 'ad', contact_id: '1234567', tag_id: '70000003' })).toEqual({ event: 'ad', contactId: '1234567', projectId: null, tagId: '70000003' });
    expect(parseCallRequest({ event: 'ad', contact_id: 1234567, tag_id: 70000003 })?.tagId).toBe('70000003');
    expect(parseCallRequest({ event: 'ad', contact_id: '1234567' })?.tagId).toBeNull();
    expect(parseCallRequest({ event: 'ad', contact_id: '1234567', tag_id: '{{tag}}' })?.tagId).toBeNull();
    expect(parseCallRequest({ event: 'location', contact_id: '1234567', tag_id: '70000003' })?.tagId).toBeNull();
    expect(parseCallRequest({ event: 'ad', contact_id: '{{user_id}}', tag_id: '70000003' })).toBeNull();
  });

  it('reads getInfo defensively: tag IDs and set fields as text', () => {
    expect(contactFromInfo({
      id: '555', name: 'سارة', whatsapp_phone: '+966551110003', phone: null,
      tags: [{ id: 98482493, name: 'ضغط موقع المشروع' }, { id: 'x' }, null],
      custom_fields: [{ id: 15018445, value: '0559998877' }, { id: 15043267, value: true }, { id: 15018444, value: null }, { id: 1, value: '  ' }],
    })).toEqual({
      name: 'سارة', whatsapp_phone: '+966551110003', phone: '',
      tags: ['98482493'], fields: [{ id: '15018445', value: '0559998877' }, { id: '15043267', value: 'true' }],
    });
    expect(contactFromInfo(null)).toEqual({ name: '', whatsapp_phone: '', phone: '', tags: [], fields: [] });
    expect(contactFromInfo({ first_name: 'Ali', last_name: 'S' }).name).toBe('Ali S');
  });

  it('asks ManyChat for exactly one contact by ID', async () => {
    const seen: string[] = [];
    const fetcher = (async (url: URL) => {
      seen.push(url.toString());
      return new Response(JSON.stringify({ status: 'success', data: { id: 7, name: 'A', tags: [{ id: 1 }], custom_fields: [] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const contact = await manychatTagsClient('1569714:secret-key-for-tests', fetcher).subscriberInfo('7');
    expect(seen).toEqual(['https://api.manychat.com/fb/subscriber/getInfo?subscriber_id=7']);
    expect(contact.tags).toEqual(['1']);
    await expect(manychatTagsClient('1569714:secret-key-for-tests', fetcher).subscriberInfo('7x')).rejects.toThrow();
  });
});
