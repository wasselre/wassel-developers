import { describe, expect, it } from 'vitest';
import { clockTime, dayLabel, fileSize, listTime, riyadhDay, whenText } from '@/pages/Chats/components/chatFormat';
import { connectionFailed, failureWords } from '@/pages/Chats/components/failureWords';
import { formatScheduleTime } from '@/pages/Chats/components/SchedulePopover';
import { buildChatsFixture, CHAT_IDS } from './fixture';

// 09:00 UTC is 12:00 in Riyadh.
const NOW = new Date('2026-11-12T09:00:00Z');

describe('WhatsApp inbox on the design standard', () => {
  it('counts days in Riyadh, not in the browser (C4)', () => {
    // 22:30 UTC on the 11th is 01:30 on the 12th in Riyadh: today, not yesterday.
    expect(riyadhDay('2026-11-11T22:30:00Z')).toBe('2026-11-12');
    expect(dayLabel('2026-11-12', 'ar', NOW)).toBe('اليوم');
    expect(dayLabel('2026-11-11', 'ar', NOW)).toBe('أمس');
    expect(dayLabel('2026-11-11', 'en', NOW)).toBe('Yesterday');
    expect(dayLabel('2026-11-09', 'ar', NOW)).toBe('الاثنين 9 نوفمبر');
    expect(dayLabel('2025-11-09', 'ar', NOW)).toContain('2025');
  });

  it('writes times with Latin digits, relative for two days, then in full (B6.1, B6.3, B6.8)', () => {
    expect(clockTime('2026-11-12T13:30:00Z', 'ar')).toBe('4:30 م');
    expect(listTime('2026-11-12T07:05:00Z', 'ar', NOW)).toBe('10:05 ص');
    expect(listTime('2026-11-11T07:05:00Z', 'ar', NOW)).toBe('أمس');
    expect(listTime('2026-11-01T07:05:00Z', 'ar', NOW)).toBe('1 نوفمبر');
    expect(whenText('2026-11-11T18:12:00Z', 'ar', NOW)).toBe('أمس 9:12 م');
    expect(whenText('2026-11-09T13:30:00Z', 'ar', NOW)).toBe('الاثنين 9 نوفمبر · 4:30 م');
    for (const text of [listTime('2026-11-12T07:05:00Z', 'ar', NOW), whenText('2026-11-09T13:30:00Z', 'ar', NOW)]) {
      expect(text).not.toMatch(/[٠-٩]/);
    }
  });

  it('keeps the old file sizes and schedule words', () => {
    expect(fileSize(5_452_595, 'en')).toBe('5.2 MB');
    expect(fileSize(5_452_595, 'ar')).toBe('5.2 م.ب');
    expect(fileSize(null, 'ar')).toBe('');
    const inTwoDays = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(formatScheduleTime(inTwoDays, true)).toMatch(/·/);
    expect(formatScheduleTime(new Date(Date.now() + 60_000).toISOString(), false)).toMatch(/^(today|tomorrow) at /);
  });

  it('never calls a refusal a connection failure (wave 2 lesson 3)', () => {
    expect(connectionFailed(new TypeError('Failed to fetch'))).toBe(true);
    expect(failureWords(new TypeError('Failed to fetch'), true)).toContain('تعذّر الاتصال');
    expect(failureWords(new Error('permission_required: no'), true)).toBe('ليست لديك صلاحية لهذا الإجراء.');
    expect(failureWords(new Error('some_new_code: boom'), true)).toBe('رفض الخادم الطلب، ولم يتغيّر شيء.');
    expect(failureWords(new Error('Something odd happened'), false)).toBe('The server refused the request; nothing was changed.');
  });

  it('labels every sample row and covers the list states', () => {
    const ready = buildChatsFixture({ now: NOW });
    const chats = Object.values(ready.records).flat().filter((r) => Object.values(CHAT_IDS).includes(r.id as never));
    expect(chats).toHaveLength(5);
    expect(buildChatsFixture({ status: 'empty', now: NOW }).records[chats[0]!.model_id]).toHaveLength(0);
    expect(buildChatsFixture({ status: 'failed', now: NOW }).models.some((m) => m.name === 'chat_templates')).toBe(false);
  });
});
