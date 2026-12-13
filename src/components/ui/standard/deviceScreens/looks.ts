/** Which app is drawn around a post. A platform without its own screens, and a post with none, keeps the neutral one. */
import { facebook } from './facebook';
import { instagram } from './instagram';
import { linkedin } from './linkedin';
import type { DrawnScreen, ScreenFacts } from './parts';
import { snapchat } from './snapchat';
import { tiktok } from './tiktok';
import { xApp } from './x';
import { youtube } from './youtube';

/** By the platform's English name, as ScreenFacts carries it. */
const LOOKS = new Map<string, (facts: ScreenFacts) => DrawnScreen>([
  ['TikTok', tiktok], ['Facebook', facebook], ['Meta', facebook], ['Snapchat', snapchat], ['LinkedIn', linkedin], ['X', xApp], ['YouTube', youtube],
]);
export const lookFor = (facts: ScreenFacts): DrawnScreen => (LOOKS.get(facts.app) ?? instagram)(facts);
