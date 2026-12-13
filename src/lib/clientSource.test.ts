import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clientSource, clientSourceLabel, HEARD_ABOUT, madeByAd } from './clientSource';

describe('where a client came from', () => {
  it.each(['whatsapp_ad', 'lead_form', 'campaign', 'ad_inbound'])('an ad that made the client wins over the answer (%s)', (creation_source) => {
    expect(clientSource({ creation_source, heard_about_us: 'billboard' })).toEqual({ value: 'ad', recordedAd: true });
    expect(madeByAd({ creation_source })).toBe(true);
  });

  it('the answer counts for a client who clicked an ad later', () => {
    expect(clientSource({ creation_source: 'manual', heard_about_us: 'billboard', client_sources: ['whatsapp_ad'], ad_id: 'a', campaign_id: 'c' }))
      .toEqual({ value: 'billboard', recordedAd: false });
  });

  it.each([{ client_sources: ['whatsapp', 'whatsapp_ad'] }, { client_sources: ['ترويج'] }, { ad_id: 'a' }, { campaign_id: 'c' }, { original_ad_id: 'a' }])('no answer but a recorded ad is the ad (%o)', (ad) => {
    expect(clientSource({ creation_source: 'whatsapp', ...ad })).toEqual({ value: 'ad', recordedAd: true });
  });

  it.each(HEARD_ABOUT)('an answer is the source (%s), and "ad" as an answer is not a recorded ad', (answer) => {
    expect(clientSource({ creation_source: 'walk_in_visit', client_sources: ['walk_in_visit'], heard_about_us: answer })).toEqual({ value: answer, recordedAd: false });
  });

  it('nothing is guessed from how the client was added', () => {
    for (const creation_source of ['manual', 'walk_in_visit', 'whatsapp', 'inbound_call', 'website', undefined]) {
      expect(clientSource({ creation_source, client_sources: [creation_source], ad_id: null, campaign_id: '', heard_about_us: ' ' })).toEqual({ value: null, recordedAd: false });
    }
    expect(clientSource(undefined)).toEqual({ value: null, recordedAd: false });
  });

  it('names every answer in both languages, a company\'s own answer by its own name, and no answer as not recorded', () => {
    expect(HEARD_ABOUT.map((value) => clientSourceLabel(value, true))).toEqual(['معرض', 'لوحة', 'توصية', 'إعلان', 'وسيط', 'غيره']);
    expect(clientSourceLabel('radio', false, [{ value: 'radio', label_ar: 'إذاعة', label_en: 'Radio' }])).toBe('Radio');
    expect([clientSourceLabel(null, true), clientSourceLabel(null, false)]).toEqual(['غير مسجل', 'Not recorded']);
  });

  it('has the answers the migration gives the field', () => {
    const sql = readFileSync('supabase/migrations/20261215110000_client_heard_about.sql', 'utf8');
    expect([...sql.matchAll(/\{"value":"(\w+)","label_ar":"([^"]+)","label_en":"([^"]+)"/g)].map((m) => [m[1], m[2], m[3]]))
      .toEqual(HEARD_ABOUT.map((value) => [value, clientSourceLabel(value, true), clientSourceLabel(value, false)]));
  });
});
