import { describe, expect, it } from 'vitest';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { dealError } from '@/lib/deals/errors';
import {
  countLabel, dayLabel, daysWords, latin, moneyText, percentText, readDecimal, refusalCode, refusalText, screenStatus,
} from '@/pages/Sales/Brokers/brokersStandard';
import { applyQuestion } from '@/pages/Sales/Brokers/BrokerRules';
import { buildBrokersFixture } from './fixture';

const NOW = new Date('2026-11-12T09:00:00Z');

describe('brokers, commissions and the deal panel on the design standard', () => {
  it('never calls a refusal a connection failure (wave 2 lesson 3)', () => {
    // A real network failure says the connection failed, and that nothing was saved.
    expect(refusalText(new TypeError('Failed to fetch'), true)).toContain('تعذّر الاتصال بالخادم');
    expect(refusalText(new TypeError('Failed to fetch'), false, 'load')).toBe('The connection to the server failed. Check the connection and try again.');
    // A coded refusal with words is said in plain words, with Latin digits.
    expect(refusalText(new Error('broker_commission: out of range'), true)).toBe('العمولة من 0 إلى 100٪.');
    expect(refusalText(new Error('stale: x'), false)).toBe('Someone else changed this; reload it first.');
    // A code with no words says the server refused and nothing was saved; never the raw code.
    expect(refusalText(new Error('brand_new_rule: x'), true)).toBe('رفض الخادم هذا التغيير، ولم يُحفظ شيء.');
    expect(refusalText(new Error('brand_new_rule: x'), false, 'load')).toBe('The server refused this read.');
    // The deals' own words apply on the deal record.
    expect(refusalText(new Error('The reservation hold has ended; a sales manager extends it first'), true, 'save', dealError)).toBe('انتهت مدة الحجز؛ يمدّدها مدير المبيعات أولاً.');
    expect(refusalText(new UserFacingError('كما هي'), true)).toBe('كما هي');
    expect(refusalCode(new Error('permission_required: no'))).toBe('permission_required');
  });

  it('reads typed numbers with Arabic-Indic digits and «٫», within the column’s precision (wave 2 lesson 5)', () => {
    expect(readDecimal('٢٫٥', { max: 100, decimals: 3, isAr: true })).toEqual({ value: '2.5' });
    expect(readDecimal('1,250,000.5', { decimals: 2, isAr: false })).toEqual({ value: '1250000.5' });
    expect(readDecimal('2.12345', { max: 100, decimals: 3, isAr: false }).error).toBe('Write a number with at most 3 decimals.');
    expect(readDecimal('101', { max: 100, decimals: 3, isAr: true }).error).toBe('الرقم من 0 إلى 100.');
    expect(readDecimal('١٢', { min: 1, max: 365, decimals: 0, integer: true, isAr: true })).toEqual({ value: '12' });
    expect(readDecimal('0', { min: 1, max: 365, decimals: 0, integer: true, isAr: false }).error).toBe('The number is 1 to 365.');
    expect(readDecimal('', { decimals: 2, isAr: true })).toEqual({ value: '' });
  });

  it('shows a moment from the database as its Riyadh day, and a stored day unshifted (wave 1 rule 4, C4)', () => {
    // 22:30 UTC on 11 November is already 12 November in Riyadh.
    expect(dayLabel('2026-11-11T22:30:00Z', 'en', NOW)).toBe(dayLabel('2026-11-12', 'en', NOW));
    expect(dayLabel('2026-11-12', 'ar', NOW)).toContain('12');
    expect(dayLabel(null, 'ar', NOW)).toBe('—');
    expect(/[٠-٩]/.test(dayLabel('2026-11-12', 'ar', NOW))).toBe(false);
  });

  it('writes money and percents with format.ts and Latin digits', () => {
    expect(moneyText(37500, 'ar')).toBe('\u2067\u206637,500.00\u2069\u00a0ر.س\u061c\u2069');
    expect(moneyText('1250000.5', 'en')).toBe('SAR\u00a01,250,000.50');
    expect(moneyText(null, 'ar')).toBe('—');
    expect(percentText('2.500')).toBe('2.5%');
    expect(latin('ينتهي الحجز خلال ٣ أيام')).toBe('ينتهي الحجز خلال 3 أيام');
    expect(daysWords(90, 'ar')).toBe('90 يوماً');
    expect(daysWords(1, 'en')).toBe('1 day');
  });

  it('marks a read that came back at the server’s limit as a lower bound (C5)', () => {
    expect(countLabel(200, 200)).toBe('200+');
    expect(countLabel(12, 200)).toBe('12');
    expect(countLabel(5)).toBe('5');
  });

  it('keeps a commission unpaid until it is due, and asks for proof of the payment (point 29)', async () => {
    const { brokersApi } = buildBrokersFixture({ role: 'manager', status: 'ready', fail: '', many: false });
    const all = { status: '', project: '', broker: '' } as const;
    await expect(brokersApi.commissionAction('pay', '3', { paid_on: '2026-11-12', reference: 'TRX-1' })).rejects.toThrow('commission_not_due');
    await brokersApi.commissionAction('approve', '1');
    await expect(brokersApi.commissionAction('pay', '1', { paid_on: '2026-11-12', reference: '  ' })).rejects.toThrow('payment_proof');
    await brokersApi.commissionAction('pay', '1', { paid_on: '2026-11-12', receipt_file_id: await brokersApi.uploadReceipt(new File(['x'], 'r.pdf')) });
    expect((await brokersApi.commissions(all)).commissions.find((c) => c.id === '1')).toMatchObject({ status: 'paid', payment_receipt_file_id: 'receipt-new' });
    expect((await brokersApi.commissions(all)).commissions.find((c) => c.id === '3')?.status).toBe('approved');
  });

  it('asks about the unpaid commissions in the right words, and moves them only on a yes', async () => {
    expect([1, 2, 3, 11, 103].map((n) => applyQuestion(n, true))).toEqual(['تطبيقه على العمولة غير المصروفة أيضاً؟', 'تطبيقه على العمولتين غير المصروفتين أيضاً؟',
      'تطبيقه على 3 عمولات غير مصروفة أيضاً؟', 'تطبيقه على 11 عمولة غير مصروفة أيضاً؟', 'تطبيقه على 103 عمولات غير مصروفة أيضاً؟']);
    expect(applyQuestion(2, false)).toBe('Apply it to the 2 unpaid commissions too?');
    const { brokersApi } = buildBrokersFixture({ role: 'manager', status: 'ready', fail: '', many: false });
    const { unpaid, ...rules } = await brokersApi.rules();
    expect(unpaid).toEqual({ confirmation: 0, title_transfer: 3 });
    expect(await brokersApi.saveRules({ ...rules, commission_due: 'confirmation' })).toMatchObject({ applied: 0, unpaid: { title_transfer: 3 } });
    await brokersApi.saveRules({ ...rules, commission_due: 'title_transfer' });
    expect(await brokersApi.saveRules({ ...rules, commission_due: 'confirmation', apply_to_unpaid: true })).toMatchObject({ applied: 3, unpaid: { confirmation: 3, title_transfer: 0 } });
  });

  it('tells no access from a failure a retry can fix (S3, S4)', () => {
    expect(screenStatus(null, { message: 'x', attempt: 1, code: 'permission_required' })).toBe('no-access');
    expect(screenStatus(null, { message: 'x', attempt: 1 })).toBe('failed');
    expect(screenStatus(null, null)).toBe('loading');
    expect(screenStatus({}, null, true)).toBe('empty');
    expect(screenStatus({}, { message: 'x', attempt: 2 })).toBe('ready');
  });

  it('keeps the sample server’s rules: one broker per client, paging and refusals', async () => {
    const fx = buildBrokersFixture({ role: 'manager', status: 'ready', fail: '', many: true });
    const first = await fx.brokersApi.registrations({ broker: '', project: '', state: '' }, 0);
    expect(first.total).toBe(450);
    expect(first.registrations).toHaveLength(200);
    await expect(fx.brokersApi.register({ broker_id: 'b2', client_id: 'c1', project_id: 'p1', note: '' })).rejects.toThrow('client_has_broker');
    const detail = await fx.reviewApi.portalBroker('b1');
    expect(detail.events).toHaveLength(200);
    const refused = buildBrokersFixture({ role: 'manager', status: 'ready', fail: 'code', many: false });
    await expect(refused.brokersApi.commissionAction('approve', '2')).rejects.toThrow('brand_new_rule');
    const offline = buildBrokersFixture({ role: 'manager', status: 'failed', fail: '', many: false });
    await expect(offline.brokersApi.directory()).rejects.toBeInstanceOf(TypeError);
  });
});
