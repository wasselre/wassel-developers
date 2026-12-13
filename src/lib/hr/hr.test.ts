import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HR_ERRORS, hrError } from './errors';
import { addDays, balanceText, daysText, minutesText, moneyText, monthsText, parseHours, paySplitText, previousMonth, riyadhToday } from './format';
import { csvCell, packCsv, packFileName } from './packExport';
import { HR_PAGE_GRANTS } from './pageGrants';
import { HR_CUSTOM_PAGES } from './navigation';
import { HR_SECTIONS } from '@/pages/HR/sections';
import type { Pack } from './api';

const sql = readdirSync('supabase/migrations').filter((f) => /_hr_/.test(f)).map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n');

describe('HR refusals', () => {
  it('words HR\'s own codes in both languages and falls back to the groundwork\'s', () => {
    expect(hrError(new Error('own_request: someone else approves your leave'), true)).toBe(HR_ERRORS.own_request![0]);
    expect(hrError(new Error('balance_short: 3 days left'), false)).toBe(HR_ERRORS.balance_short![1]);
    expect(hrError(new Error('evidence_by_sender: x'), false)).toMatch(/another colleague/);
    expect(hrError(new Error('A message with no code'), false)).toBe('A message with no code');
  });

  it('has words for every code the HR migrations raise', () => {
    const raised = new Set([...sql.matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map((m) => m[1]!));
    const groundwork = ['sign_in_required', 'permission_required', 'not_found', 'reason_required', 'file_not_yours'];
    const missing = [...raised].filter((c) => !HR_ERRORS[c] && !groundwork.includes(c));
    expect(missing).toEqual([]);
    for (const [ar, en] of Object.values(HR_ERRORS)) { expect(ar).toMatch(/[؀-ۿ]/); expect(en).toMatch(/[A-Za-z]/); }
  });
});

describe('HR words for days, hours and balances', () => {
  it('reads hours as typed', () => {
    expect(parseHours('7:30')).toBe(450);
    expect(parseHours('7.5')).toBe(450);
    expect(parseHours('٨')).toBe(480);
    expect(parseHours('25')).toBeNull();
    expect(parseHours('abc')).toBeNull();
  });

  it('says minutes, days, a balance and a pay split the same way everywhere', () => {
    expect(minutesText(450, false)).toBe('7:30 h');
    expect(daysText(1, false)).toBe('1 day');
    expect(daysText(2, true)).toBe('يومان');
    expect(balanceText({ year_start: '2026-01-01', year_end: '2026-12-31', entitlement: 21, adjustments: 0, used: 1, balance: 20, pending: 0, available: 20 }, false))
      .toBe('20 days left of 21');
    expect(paySplitText({ full: 10, three_quarters: 10, none: 0 }, false)).toBe('10 days Full pay · 10 days Three-quarter pay');
  });

  it('says months and riyals with Arabic digits and plurals (R19-U-6)', () => {
    expect(monthsText(1, false)).toBe('1 month');
    expect(monthsText(4, false)).toBe('4 months');
    expect(monthsText(4, true)).toBe('٤ أشهر');
    expect(monthsText(2, true)).toBe('شهران');
    expect(daysText(3, true)).toBe('٣ أيام');
    expect(moneyText('12500.00', true)).toBe('\u2067\u206612,500.00\u2069\u00a0ر.س\u061c\u2069');
    expect(moneyText('12500.00', false)).toBe('SAR\u00a012,500.00');
    expect(moneyText('', true)).toBe('—');
  });

  it('counts Riyadh days', () => {
    expect(riyadhToday(new Date('2026-11-09T22:30:00Z'))).toBe('2026-11-10');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(previousMonth('2026-01')).toBe('2025-12');
  });
});

describe('the pay pack export', () => {
  it('quotes what needs quoting and never starts a cell with a formula', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell(null)).toBe('');
  });

  it('carries each row with the pack\'s columns and marks what an adjustment changed', () => {
    const pack = { id: 'p', period: '2026-11', revision: 2, kind: 'adjustment', rows: [
      { employee_id: 'e', employee_number: 'E-002', name_ar: 'موظف', name_en: 'Staff', overtime_minutes: 480, worked_minutes: 0, previous: { overtime_minutes: 0 },
        waiting: { leave: 1, time: 0, corrections: 0 } }] } as unknown as Pack;
    const csv = packCsv(pack, false);
    expect(csv.startsWith('﻿Change,Employee number')).toBe(true);
    expect(csv).toContain('changed,E-002,موظف,Staff');
    expect(csv).toContain(',8.00,1\r\n');
    expect(packFileName(pack)).toBe('pay-inputs-2026-11-r2-adjustment.csv');
  });
});

describe('HR pages and keys', () => {
  it('opens every section and the sidebar row by a page whose keys are in HR\'s catalogue or Technical\'s', () => {
    const keys = new Set([...sql.matchAll(/\('(hr\.[a-z_.]+)', 'hr'/g)].map((m) => m[1]!));
    for (const s of HR_SECTIONS) expect(HR_PAGE_GRANTS[s.page], s.id).toBeTruthy();
    for (const p of HR_CUSTOM_PAGES) expect(HR_PAGE_GRANTS[p.id], p.id).toBeTruthy();
    for (const g of Object.values(HR_PAGE_GRANTS)) {
      for (const [kind, key] of [[g.kind, g.key], ...(g.or ?? [])] as Array<[string, string | undefined]>) {
        if (!key) continue;
        if (kind === 'hr') expect(keys.has(key), key).toBe(true);
        else expect(`${kind}:${key}`).toBe('technical:users.invite');
      }
    }
  });
});
