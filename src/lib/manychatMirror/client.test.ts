import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabase', () => ({ supabase: null }));
import { cursorFilter, mergeMirrorItems, contactSearchFilter } from './client';
import type { MirrorItem } from './client';
import { mirrorMedia, mirrorChoices } from './content';
const item = (key: string, sort: number, part = 0): MirrorItem => ({ contact_id: '123', channel: 'whatsapp', source_key: key,
  item_kind: 'message', direction: 'in', sort_id: sort, part_index: part, occurred_at: '2026-10-07T00:00:00Z', text_content: 'same text', payload: {} });
describe('ManyChat read mirror', () => {
  it('renders known media and choices without turning arbitrary source links into media', () => {
    const payload = { kind: 'attachment', model: { content: { data: { file: 'https://manybot-files.manychat.io/fixture.pdf', title: 'Brochure', mime: 'application/pdf' } } } };
    expect(mirrorMedia(payload)?.type).toBe('file');
    expect(mirrorMedia({ kind: 'image', model: { url: 'https://manybot-thumbnails.s3.eu-central-1.amazonaws.com/fixture.jpg' } })?.thumbnail).toBe(true);
    expect(mirrorMedia({ kind: 'image', model: { url: 'https://manybot-files.manychat.io.evil.test/fixture' } })).toBeNull();
    expect(mirrorMedia({ kind: 'text', model: { url: 'https://example.test/fixture' } })).toBeNull();
    expect(mirrorChoices({ model: { keyboard: [{ caption: 'Visit' }], sections: [{ options: [{ caption: 'Apartment' }] }] } })).toEqual(['Visit', 'Apartment']);
  });
  it('searches Arabic names and phones while removing filter grammar and wildcard injection', () => {
    expect(contactSearchFilter('نورة')).toContain('display_name.ilike.%نورة%');
    expect(contactSearchFilter('+96650')).toContain('whatsapp_id.ilike.%+96650%');
    expect(contactSearchFilter('x),account_id.eq.999_%')).not.toContain('),');
    expect(contactSearchFilter('%%%')).toBeUndefined();
  });
  it('retains distinct identical texts and source event part order across page overlaps', () => {
    const rows = mergeMirrorItems([item('a', 1), item('c', 2, 1)], [item('b', 2, 0), { ...item('c', 2, 1), text_content: 'edited' }]);
    expect(rows.map(r => r.source_key)).toEqual(['a', 'b', 'c']); expect(rows[2].text_content).toBe('edited');
  });
  it('pagination includes parts at the same sort ID instead of dropping them', () => {
    const filter = cursorFilter({ sortId: 123, partIndex: 2, sourceKey: 'a'.repeat(64) });
    expect(filter).toContain('and(sort_id.eq.123,part_index.lt.2)');
    expect(filter).toContain('part_index.eq.2,source_key.lt.');
  });
  it('rejects injected cursor filters and unsafe integer values', () => {
    expect(() => cursorFilter({ sortId: 123, partIndex: 0, sourceKey: 'x),account_id.eq.999' })).toThrow('Invalid history cursor');
    expect(() => cursorFilter({ sortId: Number.MAX_SAFE_INTEGER + 1, partIndex: 0, sourceKey: 'a'.repeat(64) })).toThrow();
  });
});
