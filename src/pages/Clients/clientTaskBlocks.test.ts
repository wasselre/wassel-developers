import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/recordTranslation/store', () => ({ useRecordTranslationVersion: () => 0, getEntityFieldText: () => null }));
import { clientTaskBlocks } from './ClientDetailPage';

describe('a retired client gets no tasks (DB-BW-2)', () => {
  it('gates «متابعة» and «موعد» exactly as «تسجيل زيارة», each with the un-retire reason', () => {
    const blocks = clientTaskBlocks(true, true, 'ar');
    expect(blocks.visit).toBe('العميل متقاعد: أعده بـ«إعادة تنشيط» أولاً، ثم سجّل الزيارة.');
    expect(blocks.followup).toBe('العميل متقاعد: أعده بـ«إعادة تنشيط» أولاً، ثم أضف المتابعة.');
    expect(blocks.appointment).toBe('العميل متقاعد: أعده بـ«إعادة تنشيط» أولاً، ثم أضف الموعد.');
    expect(clientTaskBlocks(true, true, 'en').followup).toContain('Un-retire');
  });

  it('the edit permission comes first, and an active client with edit has all three open', () => {
    const noEdit = clientTaskBlocks(false, true, 'en');
    expect(new Set([noEdit.visit, noEdit.followup, noEdit.appointment]).size).toBe(1);
    expect(noEdit.visit).toBe('You need permission to edit this client.');
    expect(clientTaskBlocks(true, false, 'ar')).toEqual({});
  });
});
