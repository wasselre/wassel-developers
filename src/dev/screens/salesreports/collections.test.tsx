import { describe, expect, it } from 'vitest';
import { amountInput, amountProblem, startAmount } from '@/pages/Sales/Collections/PaymentDialog';
import { remindersAr } from '@/pages/Sales/Collections/TickStatus';
import { collectionError, isNoAccess, lateText, riyal } from '@/pages/Sales/Collections/collectionsStandard';
import { buildCollectionsFixture } from './fixture';

describe('Collections on the design standard', () => {
  it('reads Arabic-Indic digits and «٫» as an amount, drops separators', () => {
    expect(amountInput('١٠٠٠٠٠٫٥')).toBe('100000.5');
    expect(amountInput('1,250,000')).toBe('1250000');
    expect(amountInput('۱۲۳')).toBe('123');
  });

  it('starts at the outstanding rounded to halalas', () => {
    expect(startAmount(29.849999999)).toBe('29.85');
    expect(startAmount('500000.50')).toBe('500000.5');
    expect(startAmount(0)).toBe('');
  });

  it('refuses more than two decimals, zero and more than what is left', () => {
    expect(amountProblem('10.123', 100, true)).toContain('بخانتين عشريتين');
    expect(amountProblem('0', 100, true)).toContain('أكبر من صفر');
    expect(amountProblem('100.01', 100, true)).toContain('أكبر من المتبقي');
    expect(amountProblem('100', 100, true)).toBeUndefined();
  });

  it('writes money with ر.س and Latin digits, and lateness in words', () => {
    expect(riyal(1250000, 'ar')).toBe('\u2067\u20661,250,000.00\u2069\u00a0ر.س\u061c\u2069');
    expect(riyal('700000.5', 'en')).toBe('SAR\u00a0700,000.50');
    expect(riyal(null, 'ar')).toBe('—');
    expect(lateText(2, true)).toBe('متأخرة يومين');
    expect(lateText(15, true)).toBe('متأخرة 15 يوماً');
    expect(remindersAr(13)).toBe('13 تذكيراً مستحقاً');
    expect(remindersAr(5)).not.toMatch(/[٠-٩]/);
  });

  it('never shows a raw refusal and keeps «connection» for network failures only', () => {
    expect(collectionError(new Error('stale: changed'), true)).toContain('غيّر شخص آخر');
    expect(collectionError(new Error('instalment_lock_timeout: x'), true)).toBe('رفض الخادم هذا التغيير ولم يُحفظ شيء.');
    expect(collectionError(new Error('no code here'), false)).toBe('The server refused the change and nothing was saved.');
    expect(collectionError(new TypeError('Failed to fetch'), true)).toContain('تعذّر الاتصال');
    expect(isNoAccess(new Error('permission_required: collections.view'))).toBe(true);
    expect(isNoAccess(new Error('stale: x'))).toBe(false);
  });

  it('the fixture scopes an agent to own rows and records payments as the database would', async () => {
    const calls: Array<{ name: string; args: unknown[] }> = [];
    const agent = buildCollectionsFixture({ role: 'agent', calls });
    const own = await agent.api.list({ project: '', owner: '', window: 'open' });
    expect(own.scope).toBe('own');
    expect(own.rows.every((r) => r.owner.id === '00000000-0000-4000-8000-000000000001')).toBe(true);
    const { api } = buildCollectionsFixture();
    const before = await api.list({ project: '', owner: '', window: 'overdue' });
    expect(before.rows.map((r) => r.days_late)).toEqual([15, 2]);
    await expect(api.action('payment_record', 'tx2', { instalment_id: before.rows[1]!.id, amount: '999999999' })).rejects.toThrow(/payment_over/);
  });
});
