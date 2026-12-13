import { contrastRatio } from '@/lib/studioDesigner/core/formats';
import { standardTokens } from '@/components/ui/standard/tokens';

const SHADE = standardTokens['--standard-shade'], WHITE = standardTokens['--standard-white'];

/** A hex colour as #rrggbb, or null when it is not one. */
export function readableHex(value: string | null | undefined): string | null {
  const text = value?.trim().toLowerCase() ?? '';
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short.slice(1).map((digit) => digit + digit).join('')}`;
  return /^#[0-9a-f]{6}$/.test(text) ? text : null;
}

export interface WordsInk {
  /** The company's colour behind the words; null leaves the app's own sand. */
  ground: string | null;
  ink: 'shade' | 'white';
  /** Neither ink reads at 4.5:1 on this colour, so the words sit on a white plate over it, in shade (A1). */
  plate: boolean;
}

/** Shade or white, whichever reads better on the colour; a middling colour that carries neither gets the plate. */
export function wordsInk(color: string | null | undefined): WordsInk {
  const ground = readableHex(color);
  if (!ground) return { ground: null, ink: 'shade', plate: false };
  const shade = contrastRatio(ground, SHADE), white = contrastRatio(ground, WHITE);
  if (Math.max(shade, white) < 4.5) return { ground, ink: 'shade', plate: true };
  return { ground, ink: shade >= white ? 'shade' : 'white', plate: false };
}
