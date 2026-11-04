import { describe, expect, it, vi } from 'vitest';
import { anthropicCostByWorkspace, compareBill, configureScopeProblems, keyMatchesHint, monthBounds, partyProblems, spendLimitUsd, workspaceName } from './lib/aiBilling.mjs';

describe('the fleet\'s AI billing pieces', () => {
  it('never send one company\'s plan, buyer, prefix or staff to every company', () => {
    expect(configureScopeProblems({ plan_key: 'growth' }, undefined)).toEqual(['plan_key belongs to one company: pass --slug']);
    expect(configureScopeProblems({ buyer: { name: 'A' } }, undefined)).toEqual(['buyer belongs to one company: pass --slug']);
    expect(configureScopeProblems({ invoice_prefix: 'WD-X' }, undefined)).toEqual(['invoice_prefix belongs to one company: pass --slug']);
    expect(configureScopeProblems({ plan_key: 'growth', buyer: { name: 'A' } }, 'test')).toEqual([]);
    expect(configureScopeProblems({ margin_pct: 30, issuer: { name: 'Wassel' } }, undefined)).toEqual([]);
  });

  it('refuse invoice details that would print blank or incomplete', () => {
    const wassel = { name_en: 'Wassel', name_ar: 'وصل', vat_number: '300000000000003', address: 'Riyadh', iban: 'SA00 0000' };
    expect(partyProblems('issuer', wassel)).toEqual([]);
    expect(partyProblems('buyer', { name: 'Test Developer' })).toEqual([]);
    expect(partyProblems('buyer', { legal_name: 'Test Developer' }).join(' ')).toMatch(/unknown field "legal_name".*a name is needed/);
    expect(partyProblems('issuer', { name: 'Wassel' }).join(' ')).toMatch(/vat_number.*address.*iban/);
    expect(partyProblems('buyer', [])).toEqual(['buyer: the file is not a JSON object']);
  });

  it('name a present invoice field of the wrong type without also calling it missing', () => {
    expect(partyProblems('buyer', { name: 5 })).toEqual(['buyer: name must be text in quotes']);
    expect(partyProblems('buyer', { name: null, phone: { number: '123' } })).toEqual([
      'buyer: name must be text in quotes', 'buyer: phone must be text in quotes',
    ]);
    expect(partyProblems('issuer', { name: 'Wassel', vat_number: 300, address: ['Riyadh'], iban: null })).toEqual([
      'issuer: vat_number must be text in quotes', 'issuer: address must be text in quotes', 'issuer: iban must be text in quotes',
    ]);
    expect(partyProblems('buyer', { name: '', phone: 123 })).toEqual([
      'buyer: phone must be text in quotes', 'buyer: a name is needed (name, name_ar or name_en)',
    ]);
  });

  it('read a month as Riyadh\'s, the way the companies count it', () => {
    expect(monthBounds('2026-11')).toEqual({ month: '2026-11-01', start: '2026-10-31T21:00:00.000Z', end: '2026-11-30T21:00:00.000Z' });
    expect(() => monthBounds('2026-13')).toThrow(/YYYY-MM/);
  });

  it('set a workspace\'s spend limit a little above the ceiling at cost', () => {
    // SAR 300 at 3.75 and a 30% margin is $61.54 at cost; with a fifth on top, $74.
    expect(spendLimitUsd({ ceilingSar: 300, usdToSar: 3.75, marginPct: 30 })).toBe(74);
    expect(spendLimitUsd({ ceilingSar: 0, usdToSar: 3.75, marginPct: 30 })).toBeNull();
  });

  it('call a bill a match within 2% or half a dollar, and say when it could not check', () => {
    expect(compareBill(100, 101.5)).toMatchObject({ checked: true, matches: true });
    expect(compareBill(100, 110)).toMatchObject({ checked: true, matches: false, diffUsd: 10 });
    expect(compareBill(0.2, 0.6)).toMatchObject({ matches: true });
    expect(compareBill(10, null)).toEqual({ checked: false });
  });

  it('add up the cost report by workspace, in dollars, across pages', async () => {
    const pages = [
      { data: [{ results: [{ workspace_id: 'wrkspc_a', amount: '1250.5' }, { workspace_id: null, amount: '100' }] }], has_more: true, next_page: 'p2' },
      { data: [{ results: [{ workspace_id: 'wrkspc_a', amount: '49.5' }] }], has_more: false },
    ];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(pages.shift())));
    const totals = await anthropicCostByWorkspace('admin-key', '2026-10-31T21:00:00.000Z', '2026-11-30T21:00:00.000Z', fetchImpl);
    expect(totals.get('wrkspc_a')).toBeCloseTo(13);
    expect(totals.get('default')).toBeCloseTo(1);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('group_by%5B%5D=workspace_id');
    expect(String(fetchImpl.mock.calls[1][0])).toContain('page=p2');
  });

  it('match a stored key to the console\'s hint without seeing the key', () => {
    expect(keyMatchesHint('sk-ant-api03-R2D2xxxxxxxxxxxxigAA', 'sk-ant-api03-R2D...igAA')).toBe(true);
    expect(keyMatchesHint('sk-ant-api03-OTHERxxxxxxxxxxxzzzz', 'sk-ant-api03-R2D...igAA')).toBe(false);
    expect(keyMatchesHint(undefined, 'sk-ant-api03-R2D...igAA')).toBe(false);
  });

  it('name each company\'s workspace after the company', () => {
    expect(workspaceName({ slug: 'mena', nameEn: 'Mena' })).toBe('Wassel developers · Mena');
  });
});
