import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));
import { writerAttentionText } from './client';

// AI-12: a job that timed out twice on Vercel where there is no Fly worker fails with a message
// chosen by the job's kind (migration 20261112500005, app_private.writing_job_too_large); the Studio
// pages show it in the reader's language.
const BY_KIND: ReadonlyArray<[string, string, string]> = [
  ['profile_read', 'Too many posts to read at once. Paste them in smaller batches.', 'المنشورات أكثر من أن تُقرأ دفعة واحدة. الصقها على دفعات أصغر.'],
  ['write', 'Writing this card took too long and stopped. Your brief is kept; shorten it and write again.', 'توقفت كتابة هذه البطاقة لطول المدة. طلبك محفوظ؛ اختصره ثم اكتبها من جديد.'],
  ['profile_build and profile_samples', 'This took too long and stopped. Try again; if it stops again, contact Wassel support.', 'استغرق هذا وقتًا طويلًا فتوقف. أعد المحاولة، وإن توقف مجددًا فتواصل مع دعم وصل.'],
];
// The earlier single message, which an older job may still carry.
const OLD = 'This job is too large to finish here. Split the posts into smaller batches.';

describe('a writer job\'s give-up message', () => {
  it.each(BY_KIND)('for %s reads in Arabic for an Arabic reader', (_kind, en, ar) => {
    expect(writerAttentionText(en, true)).toBe(ar);
  });
  it.each(BY_KIND)('for %s stays in English for an English reader', (_kind, en) => {
    expect(writerAttentionText(en, false)).toBe(en);
  });
  it('still reads the earlier stored message in Arabic, and leaves other text alone', () => {
    expect(writerAttentionText(OLD, true)).toBe('هذه المهمة أكبر من أن تكتمل هنا. قسّم المنشورات إلى دفعات أصغر.');
    expect(writerAttentionText('Some other problem.', true)).toBe('Some other problem.');
  });
  it('matches the messages the database writes, one per kind', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const name = readdirSync('supabase/migrations').find((n) => n.endsWith('_studio_writer_tick.sql'))!;
    const sql = readFileSync(`supabase/migrations/${name}`, 'utf8');
    expect(sql).toContain(`WHEN 'profile_read' THEN '${BY_KIND[0][1]}'`);
    expect(sql).toContain(`WHEN 'write' THEN '${BY_KIND[1][1]}'`);
    expect(sql).toContain(`ELSE '${BY_KIND[2][1]}'`);
    expect(sql).not.toContain(`'${OLD}'`);
  });
});
