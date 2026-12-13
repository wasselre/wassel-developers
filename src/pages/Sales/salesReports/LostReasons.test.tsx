import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { LostReasons, lostHighlights, lostSentence, type LostReason } from './LostReasons';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}` }) as AppRecord);
/** [reason, this period, the period before]; no third number when no period is chosen. */
const reasons = (...list: [string, number, number?][]): LostReason[] => list.map(([key, now, before]) => ({ key, rows: rows(now), previous: before === undefined ? null : rows(before) }));
const EN: Record<string, string> = { price: 'Price', location: 'Location', timing: 'Timing', __unknown: 'Not recorded' };
const AR: Record<string, string> = { price: 'السعر', location: 'الموقع', timing: 'التوقيت', __unknown: 'غير مسجل' };
const en = (list: LostReason[]) => lostSentence(list, (key) => EN[key]!, false);
const ar = (list: LostReason[]) => lostSentence(list, (key) => AR[key]!, true);
const html = (list: LostReason[], isAr = false) => renderToStaticMarkup(
  <LostReasons reasons={list} nameOf={(key) => (isAr ? AR : EN)[key]!} isAr={isAr} number={(group, title) => <b title={title}>{group.length}</b>} empty="Nobody" note="By day" />);

describe('loss reasons: the line that says the main thing', () => {
  it('names the top reason, its share and what it was before', () => {
    const list = reasons(['price', 3, 0], ['location', 2, 2], ['timing', 2, 5]);
    expect(en(list)).toBe('Price is the top reason: 3 of 7 clients, up from 0');
    expect(ar(list)).toBe('السعر هو السبب الأول: 3 من 7 عملاء، وكان 0 قبلها');
    expect(en(reasons(['price', 2, 5]))).toBe('Price is the top reason: 2 of 2 clients, down from 5');
    expect(en(reasons(['price', 1, 1]))).toBe('Price is the top reason: 1 of 1 client, same as before');
    expect(ar(reasons(['price', 1, 1]))).toBe('السعر هو السبب الأول: 1 من عميل واحد، كما كان قبلها');
  });

  it('without dates there is nothing before', () => {
    expect(en(reasons(['price', 8], ['location', 4]))).toBe('Price is the top reason: 8 of 12 clients');
    expect(ar(reasons(['price', 8], ['location', 4]))).toBe('السعر هو السبب الأول: 8 من 12 عميلاً');
  });

  it('a tie names both; three or more are counted', () => {
    expect(en(reasons(['price', 2, 0], ['location', 2, 1], ['timing', 1, 1]))).toBe('Price and Location are the top reasons: 2 each, of 5 clients');
    expect(ar(reasons(['price', 2, 0], ['location', 2, 1], ['timing', 1, 1]))).toBe('السعر والموقع هما السببان الأولان: 2 لكل منهما من 5 عملاء');
    expect(en(reasons(['price', 1], ['location', 1], ['timing', 1]))).toBe('3 reasons are level at the top: 1 each, of 3 clients');
  });

  it('"Not recorded" is never the top reason; when it is the largest, the line says how many', () => {
    const list = reasons(['__unknown', 4, 1], ['price', 2, 1]);
    expect(lostHighlights(list).top.map((reason) => reason.key)).toEqual(['price']);
    expect(en(list)).toBe('Price is the top reason: 2 of 6 clients, up from 1. No reason recorded for 4 of 6 clients.');
    expect(en(reasons(['price', 2, 1], ['__unknown', 2, 1]))).not.toContain('No reason');
    expect(en(reasons(['__unknown', 4, 1]))).toBe('No reason recorded for 4 of 4 clients.');
  });
});

describe('loss reasons: the card', () => {
  it('marks the top row only, draws each share of this period and the change with an arrow and a number', () => {
    const page = html(reasons(['price', 3, 0], ['location', 1, 2], ['timing', 0, 0]));
    expect(page.match(/<tr data-top=""/g)).toHaveLength(1);
    expect(page.match(/<tr data-top=""[\s\S]*?<\/tr>/)![0]).toContain('Price');
    expect([...page.matchAll(/inline-size:(\d+)%/g)].map((match) => match[1])).toEqual(['75', '25', '0']);
    expect(page).toMatch(/data-tone="danger"[\s\S]*?aria-label="3 more"[\s\S]*?\+3/);
    expect(page).toMatch(/data-tone="success"[\s\S]*?aria-label="1 fewer"[\s\S]*?−1/);
    expect(page).toContain('aria-label="No change"');
  });

  it('has no change column without dates', () => {
    const page = html(reasons(['price', 3], ['location', 1]));
    expect(page).not.toMatch(/Change|data-tone|Before/);
    expect(page).toContain('data-top');
  });

  it('nobody lost: the quiet line, no highlight; earlier losses still show', () => {
    expect(html([])).toBe('<p class="sr-std__meta">Nobody</p><p class="sr-std__meta">By day</p>');
    const page = html(reasons(['price', 0, 2]));
    expect(page).toContain('Nobody');
    expect(page).not.toContain('data-top');
    expect(page).toContain('−2');
  });
});
