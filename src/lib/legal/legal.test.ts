import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GROUNDWORK_ERRORS } from '@/lib/parties/errors';
import { sha256Hex } from './api';
import {
  AGREEMENT_STATUS, HISTORY_ACTION, LEGAL_ERRORS, REQUEST_STATUS, amountsText, legalError, riyadhDay, shortSha,
} from './labels';
import { LEGAL_PAGE_GRANTS } from './pageGrants';
import { LEGAL_SECTIONS } from '@/pages/Legal/sections';

const sql = readdirSync('supabase/migrations').filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)).sort()
  .map((n) => readFileSync(`supabase/migrations/${n}`, 'utf8')).join('\n');

describe('Legal words', () => {
  it('words every refusal the Legal migrations raise, in Arabic and English', () => {
    const codes = [...new Set([...sql.matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map((m) => m[1]!))];
    expect(codes.length).toBeGreaterThan(40);
    const missing = codes.filter((c) => !LEGAL_ERRORS[c] && !GROUNDWORK_ERRORS[c]);
    expect(missing).toEqual([]);
    for (const [ar, en] of Object.values(LEGAL_ERRORS)) {
      expect(ar).toMatch(/[؀-ۿ]/);
      expect(en).toMatch(/^[A-Z]/);
    }
  });

  it('names every state the tables allow', () => {
    const states = (table: string) => /status text NOT NULL DEFAULT '[a-z_]+' CHECK \(status IN \(([^)]+)\)\)/
      .exec(sql.slice(sql.indexOf(`CREATE TABLE public.${table} (`)))?.[1]?.match(/'([a-z_]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
    expect(states('app_legal_requests').sort()).toEqual(Object.keys(REQUEST_STATUS).sort());
    expect(states('app_legal_agreements').sort()).toEqual(Object.keys(AGREEMENT_STATUS).sort());
  });

  it('words every history action written with a fixed name', () => {
    // Actions named as a prefix and a decision ('clearance_' || p_decision) are the rest of the words.
    const actions = [...new Set([...sql.matchAll(/legal_log\('[a-z_]+', [^,]+, '([a-z_]+)'/g)].map((m) => m[1]!))].filter((a) => !a.endsWith('_'));
    for (const d of ['cleared', 'cleared_with_conditions', 'changes_required']) actions.push(`clearance_${d}`);
    for (const d of ['accepted', 'refused']) actions.push(`execution_${d}`);
    for (const d of ['done', 'waived']) actions.push(`obligation_${d}`);
    expect(actions.length).toBeGreaterThan(20);
    expect(actions.filter((a) => !HISTORY_ACTION[a])).toEqual([]);
  });

  it('says which decisions a signature still waits for', () => {
    const e = new Error('decisions_missing: business and finance waiting for this version');
    expect(legalError(e, false)).toBe('Waiting for: Business decision and Finance decision on this version.');
    expect(legalError(new Error('decisions_missing: finance waiting for this version'), true)).toContain('قرار المالية');
    expect(legalError(new Error('own_handoff: x'), false)).toMatch(/colleague/);
    expect(legalError(new Error('something new'), false)).toBe('something new');
  });

  it('shows money with VAT, Riyadh days and short fingerprints', () => {
    expect(amountsText({ before_vat: '1000.00', vat_rate: '15.00', vat: '150.00', total: '1150.00' }, false))
      .toBe('SAR\u00a01,150.00 incl. VAT (1,000.00 before VAT + 150.00 VAT at 15%)');
    expect(riyadhDay('2026-11-10', false)).toBe('10 Nov 2026');
    expect(shortSha('a'.repeat(64))).toBe('aaaaaaaa…aaaaaa');
  });

  it('works out a SHA-256 fingerprint on the device', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc').buffer as ArrayBuffer))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('Legal pages', () => {
  it('opens every section by a Legal key, and every tab names its page', () => {
    for (const s of LEGAL_SECTIONS) expect(LEGAL_PAGE_GRANTS[s.page]?.kind).toBe('legal');
    for (const g of Object.values(LEGAL_PAGE_GRANTS)) expect(g.key).toMatch(/^legal\./);
    const catalog = new Set([...sql.matchAll(/\('(legal\.[a-z_.]+)', 'legal'/g)].map((m) => m[1]));
    for (const g of Object.values(LEGAL_PAGE_GRANTS)) {
      for (const k of [g.key, ...(g.or ?? []).map(([, key]) => key)]) expect(catalog.has(k!), String(k)).toBe(true);
    }
  });
});
