import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/supabase', () => ({ supabase: null }));
import { callbackErrorText } from './callbackCorrection';

describe('callback tool messages', () => {
  it('explains a client the salesperson cannot reach, in Arabic and English', () => {
    expect(callbackErrorText('You cannot see this client', true)).toContain('اطلب من صاحب العميل');
    expect(callbackErrorText('You cannot see this client.', true)).toContain('ليس من عملائك');
    expect(callbackErrorText('You cannot see this client', false)).toMatch(/^You cannot record this client's call/);
  });
  it('translates the other refusals and passes unknown messages through', () => {
    expect(callbackErrorText('Enter a valid phone number', true)).toBe('أدخل رقم جوال صحيحاً.');
    expect(callbackErrorText('Choose a different result', true)).toBe('اختر نتيجة غير النتيجة السابقة.');
    expect(callbackErrorText('Failed to fetch', true)).toBe('Failed to fetch');
  });
});
