import { describe, expect, it } from 'vitest';
import { formatBytes, kindAccent, kindLabel } from './format';

const KINDS = ['image', 'pdf', 'video', 'audio', 'document', 'wassel_doc', 'archive', 'other'] as const;

describe('generated file glyphs use the named palette (UI-DS4-3)', () => {
  it('draws every kind with standard tokens only, never a default Tailwind colour', () => {
    for (const kind of KINDS) {
      const { bg, fg } = kindAccent[kind];
      expect(bg, kind).toMatch(/^bg-\(--standard-[a-z-]+\)$/);
      expect(fg, kind).toMatch(/^text-\(--standard-[a-z-]+\)$/);
      expect(`${bg} ${fg}`).not.toMatch(/\b(rose|emerald|amber|indigo|purple|blue|red|green)-\d/);
    }
  });

  it('keeps Wassel documents distinct with the copper glyph (icons only, not text)', () => {
    expect(kindAccent.wassel_doc.fg).toBe('text-(--standard-copper)');
  });

  it('leaves the kind labels and byte formatting as they were', () => {
    expect(kindLabel('pdf', true)).toBe('PDF');
    expect(kindLabel('image', true)).toBe('صورة');
    expect(kindLabel('wassel_doc', false)).toMatch(/Wassel/);
    expect(formatBytes(1536)).toBe('2 KB');
    expect(formatBytes(3 * 1024 * 1024, true)).toBe('3.0 ميجابايت');
  });
});
