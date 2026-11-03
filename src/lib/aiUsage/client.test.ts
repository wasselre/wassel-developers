import { describe, expect, it } from 'vitest';
import { classText, monthText, pauseText, usedShare } from './client';

describe('the AI use page helpers', () => {
  it('measure use against the ceiling, and say nothing when there is none', () => {
    expect(usedShare({ used_sar: 150, ceiling_sar: 300 })).toBe(50);
    expect(usedShare({ used_sar: 450, ceiling_sar: 300 })).toBe(100);
    expect(usedShare({ used_sar: 0, ceiling_sar: 0 })).toBe(0);
    expect(usedShare({ used_sar: 5, ceiling_sar: 0 })).toBe(100);
    expect(usedShare({ used_sar: 5, ceiling_sar: null })).toBeNull();
  });

  it('say why a feature paused in the company\'s words, never naming a supplier', () => {
    for (const reason of ['rejected_key', 'quota', 'failures', 'manual'] as const) {
      for (const isAr of [true, false]) {
        const text = pauseText(reason, isAr);
        expect(text).not.toBe('');
        expect(text).not.toMatch(/anthropic|claude|moonshot|kimi|deepseek|fal/i);
      }
    }
  });

  it('mark what is not charged, and why', () => {
    expect(classText('billable', false)).toBe('Charged');
    expect(classText('failed', false)).toMatch(/not charged/);
    expect(classText('unknown', false)).toMatch(/not charged/);
    expect(classText('wassel', true)).toContain('غير محتسب');
    expect(classText(null, false)).toBe('Being checked');
  });

  it('name a month without slipping across time zones', () => {
    expect(monthText('2026-11-01', false)).toBe('November 2026');
    expect(monthText('2026-12-01', false)).toBe('December 2026');
  });
});
