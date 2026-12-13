/**
 * The app's own sizes as choices for the standard FormatPicker. Nothing is listed here: the placements come from the
 * database's catalogue (app_placements) and the Designer's three sizes from its formats, with the covered parts it keeps.
 */
import type { FormatOption } from '@/components/ui/standard/FormatPicker';
import { isPlatformKey } from '@/components/ui/standard/PlatformMark';
import type { Placement } from '@/lib/marketingOS/planning';
import { FORMATS } from '@/lib/studioDesigner/core/formats';
import type { FormatKey } from '@/lib/studioDesigner/core/types';

/** Only a full-screen size has the platform's buttons over it; a feed post's margin is for looks. */
const coveredOf = (key: FormatKey): FormatOption['covered'] => {
  const { height, safe, adPlacement } = FORMATS[key];
  return adPlacement === 'story' ? { top: safe.top / height, bottom: safe.bottom / height } : undefined;
};
const placeOf = (p: Placement): FormatOption['place'] =>
  p.aspect !== '9:16' ? 'feed' : p.key.endsWith('_story') ? 'story' : 'reel';
/** «ستوري إنستغرام» beside the Instagram mark reads «ستوري»; a name with nothing else in it stays whole. */
const shortName = (p: Placement, ar: boolean) => {
  const platform = p.platform.toLowerCase();
  const NAMES: Record<string, string> = { instagram: 'إنستغرام', facebook: 'فيسبوك', youtube: 'يوتيوب', linkedin: 'لينكدإن', x: 'إكس' };
  const full = ar ? p.name_ar : p.name_en;
  const short = full.split(' ').filter((word) => word.toLowerCase() !== platform && word !== NAMES[platform]).join(' ');
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : full;
};

/** The catalogue's placements, one choice each. `marks: false` where the platform is already named above them. */
export function placementSizes(catalog: readonly Placement[], ar: boolean, { marks = true }: { marks?: boolean } = {}): FormatOption[] {
  return catalog.map((p) => ({
    value: p.key, label: shortName(p, ar), aspect: p.aspect, place: placeOf(p), pixels: `${p.width} × ${p.height}`,
    platform: marks && isPlatformKey(p.platform) ? p.platform : undefined, covered: p.aspect === '9:16' ? coveredOf('9x16') : undefined,
  }));
}

const NAMES: Record<FormatKey, [string, string]> = { '4x5': ['منشور', 'Post'], '9x16': ['عمودي', 'Vertical'], '16x19': ['منشور، ليس للإعلانات', 'Post, not for ads'] };
/** The Designer's sizes. An organic design never runs as an ad, so nothing covers it (FormatSpec.organicSafe). */
export function designerSizes(keys: readonly FormatKey[], ar: boolean, purpose: 'paid' | 'organic' = 'paid'): FormatOption[] {
  return keys.map((key) => {
    const spec = FORMATS[key];
    return {
      value: key, label: NAMES[key][ar ? 0 : 1], aspect: key.replace('x', ':'), place: spec.adPlacement === 'story' ? 'story' : 'feed',
      pixels: `${spec.width} × ${spec.height}`, covered: purpose === 'paid' ? coveredOf(key) : undefined,
    };
  });
}
