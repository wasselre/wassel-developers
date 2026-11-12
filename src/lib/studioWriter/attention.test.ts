import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));
import { writerAttentionText } from './client';

// AI-12: a job that timed out twice on Vercel where there is no Fly worker fails with this message
// (migration 20261112500005); the Studio pages show it in the reader's language.
const TOO_LARGE = 'This job is too large to finish here. Split the posts into smaller batches.';

describe('a writer job\'s give-up message', () => {
  it('reads in Arabic for an Arabic reader', () => {
    expect(writerAttentionText(TOO_LARGE, true)).toBe('هذه المهمة أكبر من أن تكتمل هنا. قسّم المنشورات إلى دفعات أصغر.');
  });
  it('stays in English for an English reader, and leaves other text alone', () => {
    expect(writerAttentionText(TOO_LARGE, false)).toBe(TOO_LARGE);
    expect(writerAttentionText('Some other problem.', true)).toBe('Some other problem.');
  });
  it('matches the message the database writes', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const name = readdirSync('supabase/migrations').find((n) => n.endsWith('_studio_writer_tick.sql'))!;
    expect(readFileSync(`supabase/migrations/${name}`, 'utf8')).toContain(`'${TOO_LARGE}'`);
  });
});
