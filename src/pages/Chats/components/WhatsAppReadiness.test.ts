import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabase', () => ({ supabase: null }));
import { readinessOf } from './WhatsAppReadiness';

const line = (patch: object = {}) => ({ session_name: 'app_x', expected_phone: null, purpose: 'sales' as const, label_ar: '', label_en: '', pairing_enabled: true, version: 1, ...patch });

describe('WhatsApp readiness (UI-S7-2, BW-S7-7)', () => {
  it('never says pending before the lines are read, and unknown when they cannot be', () => {
    expect(readinessOf(null).state).toBe('checking');
    expect(readinessOf('error').state).toBe('unknown');
  });
  it('reads working, waiting and official lines from the company lines', () => {
    expect(readinessOf([]).state).toBe('none');
    expect(readinessOf([line()]).state).toBe('waiting');
    const r = readinessOf([line({ inbound_enabled: true, provider: 'meta_cloud' }), line({ session_name: 'b' }), line({ session_name: 'c', purpose: 'operations', inbound_enabled: true })]);
    expect(r).toEqual({ state: 'working', working: 1, official: 1, waiting: 1 });
  });
});
