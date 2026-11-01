import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { apiPathEnabled } from '../../../src/lib/isolation/policy';
import voice from '../../../config/maqsam-voice.json';

/**
 * Every company runs in Mumbai: its Supabase project in ap-south-1, its Vercel project in bom1.
 * Server code that queries the database several times per request must run next to it, so a user
 * pays one long hop instead of one per query. Vercel's Node functions follow vercel.json `regions`;
 * edge functions ignore it and run near the caller unless they pin `regions` themselves; the browser
 * chooses the Supabase Edge Function region per request. If the database moves, move all three
 * together (docs/database-region.md).
 */
const root = process.cwd();
const vercelRegions: string[] = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')).regions;
/** Vercel region -> the Supabase (AWS) region beside it. Add the pair when the database moves elsewhere. */
const supabaseRegionBeside: Record<string, string> = { bom1: 'ap-south-1' };
/**
 * Enabled edge routes that run beside something other than the database, and why. Such a route
 * must make its database reads in one parallel round (its own tests check that).
 */
const awayFromDatabase: Record<string, { regions: string[]; why: string }> = {};

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name.startsWith('_') ? [] : routeFiles(join(dir, entry.name));
    return entry.name.endsWith('.ts') ? [join(dir, entry.name)] : [];
  });
}
const name = (file: string) => relative(root, file).split(sep).join('/');
/** api/haberchat/files/[id].ts -> /api/haberchat/files/sample */
const routePath = (file: string) => '/' + name(file).replace(/\.ts$/, '').replace(/\[[^\]]+\]/g, 'sample');
function edgeRegions(file: string): string[] | null {
  const config = readFileSync(file, 'utf8').match(/export const config = \{([\s\S]*?)\};/)?.[1] ?? '';
  if (!/runtime:\s*'edge'/.test(config)) return null;
  return [...(config.match(/regions:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

describe('database region pins', () => {
  it('runs every company in Mumbai', () => {
    expect(vercelRegions).toEqual(['bom1']);
    expect(voice.functionRegion).toBe('ap-south-1');
  });

  it('pins no edge route anywhere else, enabled or not', () => {
    for (const file of routeFiles(join(root, 'api'))) {
      for (const region of edgeRegions(file) ?? []) expect({ route: name(file), region }).toEqual({ route: name(file), region: 'bom1' });
    }
  });

  it('pins every enabled edge route to the Vercel functions region, or to its listed exception', () => {
    const enabled = routeFiles(join(root, 'api')).filter((file) => edgeRegions(file) && apiPathEnabled(routePath(file)));
    expect(enabled.map(name)).toContain('api/haberchat/chats/[wid].ts');
    for (const file of enabled) {
      const regions = awayFromDatabase[name(file)]?.regions ?? vercelRegions;
      expect({ route: name(file), regions: edgeRegions(file) }).toEqual({ route: name(file), regions });
    }
    // An exception for a route that is gone or disabled must not linger.
    for (const route of Object.keys(awayFromDatabase)) expect(enabled.map(name)).toContain(route);
  });

  it('runs the receiving phone Edge Function beside the same database', () => {
    expect(voice.functionRegion).toBe(supabaseRegionBeside[vercelRegions[0]]);
  });
});
