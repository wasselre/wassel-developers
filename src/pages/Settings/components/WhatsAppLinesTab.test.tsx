import { describe, expect, it } from 'vitest';
import { linesViewOf } from './WhatsAppLinesTab';

const at = (query: string) => new URLSearchParams(query);

describe('«الخطوط» pages (Wassel line / official line, 12 Dec 2026)', () => {
  it('opens the page the address names, else the first this person has', () => {
    expect(linesViewOf(at(''), ['wassel', 'official'])).toBe('wassel');
    expect(linesViewOf(at('view=official'), ['wassel', 'official'])).toBe('official');
    expect(linesViewOf(at('view=official'), ['wassel'])).toBe('wassel');
    expect(linesViewOf(at(''), ['official'])).toBe('official');
    expect(linesViewOf(at('view=nonsense'), ['wassel', 'official'])).toBe('wassel');
  });

  it('sends a link made before the split to the page that holds its section', () => {
    expect(linesViewOf(at('section=official'), ['wassel', 'official'])).toBe('official');
    expect(linesViewOf(at('section=add-official'), ['wassel', 'official'])).toBe('official');
    for (const section of ['numbers', 'add-line', 'alerts']) expect(linesViewOf(at(`section=${section}`), ['wassel', 'official'])).toBe('wassel');
    // A chosen page wins over an old section.
    expect(linesViewOf(at('view=wassel&section=official'), ['wassel', 'official'])).toBe('wassel');
  });
});
