/**
 * Which pages the text does not cover, so only those go to the image model: pages with no or little
 * text (scans OCR could not read, photos, renders, maps), drawings (plans are mostly dimension labels
 * and room codes), and broken tables (rows of numbers whose columns the text layer lost).
 */
import type { VisionReason } from './types.js';

export interface Triggers { minTextCharacters: number; numericTokenShare: number }

const DRAWING_WORDS = /(مخطط|مسقط|الدور|الطابق|المخطط العام|مقياس|scale|floor plan|site plan|master ?plan|layout|elevation|section|north|شمال)/i;

export function visionReason(text: string, hasImage: boolean, t: Triggers): VisionReason | null {
  if (!hasImage) return null;
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length === 0) return 'no_text';
  const tokens = clean.split(' ');
  const numeric = tokens.filter((w) => /^[\d٠-٩.,x×*\-/:%²م]+$/i.test(w)).length;
  const share = tokens.length ? numeric / tokens.length : 0;
  if (share >= t.numericTokenShare && DRAWING_WORDS.test(clean)) return 'drawing';
  if (clean.length < t.minTextCharacters) return DRAWING_WORDS.test(clean) ? 'drawing' : 'little_text';
  if (share >= t.numericTokenShare) {
    // Many numbers with few separators the text layer kept: a table whose columns were lost.
    const lines = text.split('\n').filter((l) => l.trim());
    const shortLines = lines.filter((l) => l.trim().split(/\s+/).length <= 2).length;
    return lines.length > 0 && shortLines / lines.length > 0.6 ? 'table' : 'drawing';
  }
  return null;
}
