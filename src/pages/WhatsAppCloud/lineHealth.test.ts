// Lines and health (WhatsApp workspace step 3): one verdict per official line, and which lines are read again.
import { describe, expect, it } from 'vitest';
import { lineHealth } from './format';
import { staleLines } from './OfficialLinesPanel';
import type { CloudLineDraft } from '@/lib/whatsappCloud/client';

const now = Date.parse('2026-12-15T12:00:00Z');
const facts = (over: Partial<{ name_status: string | null; quality_rating: string | null; checked_at: string | null }> = {}) =>
  ({ name_status: 'APPROVED', quality_rating: 'GREEN', checked_at: '2026-12-15T10:00:00Z', ...over });

describe('lineHealth', () => {
  it('says nothing before Meta was asked', () => {
    expect(lineHealth(null, true, now)).toBeNull();
    expect(lineHealth(facts({ checked_at: null }), true, now)).toBeNull();
  });
  it('a good line is healthy', () => {
    expect(lineHealth(facts(), true, now)).toEqual({ tone: 'success', label: 'سليم', reason: null });
  });
  it('low quality or a declined name needs action; medium quality, a name in review or old facts need attention', () => {
    expect(lineHealth(facts({ quality_rating: 'RED' }), false, now)).toMatchObject({ tone: 'danger', label: 'Needs action' });
    expect(lineHealth(facts({ name_status: 'DECLINED' }), false, now)?.tone).toBe('danger');
    expect(lineHealth(facts({ quality_rating: 'YELLOW' }), false, now)).toMatchObject({ tone: 'sand', label: 'Needs attention' });
    expect(lineHealth(facts({ name_status: 'PENDING_REVIEW' }), false, now)?.tone).toBe('sand');
    expect(lineHealth(facts({ checked_at: '2026-12-13T10:00:00Z' }), false, now)?.reason).toMatch(/over a day/);
    const both = lineHealth(facts({ quality_rating: 'YELLOW', name_status: 'DECLINED' }), true, now)!;
    expect(both.tone).toBe('danger');
    expect(both.reason).toContain('الجودة متوسطة');
  });
});

describe('staleLines', () => {
  const line = (session: string, over: Partial<CloudLineDraft> & { checked_at?: string | null }): CloudLineDraft => ({
    session_name: session, expected_phone: '966500000001', purpose: 'sales', label_ar: '', label_en: '', pairing_enabled: true, inbound_enabled: true,
    version: 1, provider: 'meta_cloud', phone_number_id: '1', waba_id: '2',
    cloud: { session_name: session, phone_number_id: '1', waba_id: '2', verified_name: null, name_status: null, quality_rating: null, messaging_limit: null, checked_at: over.checked_at ?? null },
    ...over,
  } as CloudLineDraft);
  it('reads again only open, checked lines older than six hours', () => {
    const t0 = Date.parse('2026-12-15T12:00:00Z');
    expect(staleLines([
      line('app_old', { checked_at: '2026-12-15T05:00:00Z' }),
      line('app_fresh', { checked_at: '2026-12-15T09:00:00Z' }),
      line('app_closed', { checked_at: '2026-12-14T05:00:00Z', pairing_enabled: false }),
      line('app_never', { checked_at: null }),
      line('app_unsaved', { checked_at: '2026-12-14T05:00:00Z', version: 0 }),
    ], t0)).toEqual(['app_old']);
  });
});
