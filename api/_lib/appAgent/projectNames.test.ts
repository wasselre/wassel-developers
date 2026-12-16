import { describe, expect, it } from 'vitest';
import { matchProjects, projectNameMatches } from './catalog.js';
import { TurnTools } from './tools.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

// Names as the test company has them: Arabic only, some with a phase number.
const NAMES = ['أطياف الدانة', 'تلال السعادة 2', 'نخيل الشهداء 2', 'تلال السعادة 1'];
const found = (query: string) => NAMES.filter((n) => projectNameMatches(query, n));

describe('finding an approved project by the customer\'s name for it', () => {
  it('finds an Arabic-only project from its name in Latin letters', () => {
    expect(found('Tilal Al Saada 2')).toEqual(['تلال السعادة 2']);
    expect(found('Tilal Al-Saadah 2')).toEqual(['تلال السعادة 2']);
    expect(found('Atyaf Al Dana')).toEqual(['أطياف الدانة']);
    expect(found('Atyaf Aldana')).toEqual(['أطياف الدانة']);
    expect(found('Nakheel Al Shuhada 2')).toEqual(['نخيل الشهداء 2']);
    expect(found('Nakhil Ash-Shuhada 2')).toEqual(['نخيل الشهداء 2']);
  });
  it('finds it when the name is sent in both scripts at once', () => {
    expect(found('Tilal Al Saadah 2 تلال السعادة 2')).toEqual(['تلال السعادة 2']);
  });
  it('folds Arabic spelling and digits', () => {
    expect(found('تلال السعاده ٢')).toEqual(['تلال السعادة 2']);
    expect(found('اطياف الدانه')).toEqual(['أطياف الدانة']);
  });
  it('lists every phase for a name without one, so the model asks which', () => {
    expect(found('Tilal Al Saada')).toEqual(['تلال السعادة 2', 'تلال السعادة 1']);
    expect(found('تلال السعادة')).toEqual(['تلال السعادة 2', 'تلال السعادة 1']);
  });
  it('does not match another project or a fragment', () => {
    expect(found('Riyadh Gardens')).toEqual([]);
    expect(found('Al')).toEqual([]);
    expect(found('2')).toEqual([]);
  });
  it('is what find_project uses', async () => {
    const ctx = { projects: NAMES.map((name, i) => ({ id: `p${i}`, name, city: 'Riyadh', district: '', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' })), units: [], messages: [], colleague_answers: [], profiles: [], now: '2026-12-07T10:00:00+03:00' } as unknown as AgentContext;
    expect(await new TurnTools(ctx).execute('find_project', { name: 'Tilal Al Saada 2' })).toEqual({ matches: [{ id: 'p1', name: 'تلال السعادة 2' }], ambiguous: false });
  });
});

// One name field in two scripts, as the catalogue keeps a project with an English name (lab 16 Dec, L1).
const BILINGUAL = ['مايباخ ألتيميت لاكشري (Maybach Ultimate Luxury)', 'بروجكت مايباخ (Project Maybach)', 'مايباخ 6 (Maybach 6)',
  'بن غاطي هيلز (Binghatti Hills)', 'بن غاطي هيل فيوز (Binghatti Hill Views)', 'برج سكني (Residential Tower)', 'برج مكتبي (Office Tower)', 'ذا بارك (The Park)'];
const foundB = (query: string) => BILINGUAL.filter((n) => projectNameMatches(query, n));

describe('finding a project by the English name in its brackets', () => {
  it('finds it from the English name, in an Arabic message too', () => {
    expect(foundB('Maybach Ultimate Luxury')).toEqual([BILINGUAL[0]]);
    expect(foundB('ابي Maybach Ultimate Luxury')).toEqual([BILINGUAL[0]]);
    expect(foundB('maybach ultimate luxury project')).toEqual([BILINGUAL[0]]);
    expect(foundB('Binghatti Hills')).toEqual([BILINGUAL[3]]);
    expect(foundB('Maybach 6')).toEqual([BILINGUAL[2]]);
    expect(foundB('The Park')).toEqual([BILINGUAL[7]]);
    expect(foundB('Residential Tower')).toEqual([BILINGUAL[5]]);
  });
  it('finds the same project from its Arabic name', () => {
    expect(foundB('مايباخ ألتيميت لاكشري')).toEqual([BILINGUAL[0]]);
    expect(foundB('بن غاطي هيلز')).toEqual([BILINGUAL[3]]);
  });
  it('finds it from part of the English name', () => {
    expect(foundB('Maybach Ultimate')).toEqual([BILINGUAL[0]]);
    expect(foundB('Hill Views')).toEqual([BILINGUAL[4]]);
  });
  it('lists every project sharing a word, so the model asks which', () => {
    expect(foundB('Maybach')).toEqual([BILINGUAL[0], BILINGUAL[1], BILINGUAL[2]]);
    expect(foundB('Binghatti')).toEqual([BILINGUAL[3], BILINGUAL[4]]);
  });
  it('does not pick a project from a generic word alone', () => {
    expect(foundB('Tower')).toEqual([]);
    expect(foundB('the tower')).toEqual([]);
    expect(foundB('Gardens')).toEqual([]);
    expect(foundB('The')).toEqual([]);
    expect(foundB('Park')).toEqual([]);
  });
  it('refuses a name that is not one of them', () => {
    expect(foundB('Maybach Royal Gardens')).toEqual([]);
    expect(foundB('Emaar Creek')).toEqual([]);
    expect(foundB('Maybach 7')).toEqual([]);
  });
  it('the search tool asks which one, and asks to confirm a later word alone', async () => {
    const ctx = { projects: BILINGUAL.map((name, i) => ({ id: `b${i}`, name, city: 'Riyadh', district: '', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' })), units: [], messages: [], colleague_answers: [], profiles: [], now: '2026-12-07T10:00:00+03:00' } as unknown as AgentContext;
    const many = await new TurnTools(ctx).execute('search', { project_name: 'Maybach' }) as { ambiguous?: boolean; matches?: unknown[] };
    expect(many.ambiguous).toBe(true);
    expect(many.matches).toHaveLength(3);
    const one = await new TurnTools(ctx).execute('search', { project_name: 'Maybach Ultimate Luxury' }) as { projects: Array<{ id: string }>; confirm_name?: unknown };
    expect(one.projects.map((p) => p.id)).toEqual(['b0']);
    expect(one.confirm_name).toBeUndefined();
    const part = await new TurnTools(ctx).execute('search', { project_name: 'Hills' }) as { confirm_name?: { project: string } };
    expect(part.confirm_name?.project).toBe(BILINGUAL[3]);
  });
  it('prefers the name as written over a sound match', () => {
    const projects = ['بن غاطي إيليت (Binghatti Elite)', 'بن غاطي أورورا (Binghatti Aurora)', 'بن غاطي رايث (Binghatti Wraith)', 'الربيع', 'الرابية (Al Rabia)'].map((name) => ({ name }));
    expect(matchProjects('Binghatti Elite', projects).map((p) => p.name)).toEqual(['بن غاطي إيليت (Binghatti Elite)']);
    expect(matchProjects('Project Maybach', BILINGUAL.map((name) => ({ name }))).map((p) => p.name)).toEqual([BILINGUAL[1]]);
    expect(matchProjects('Al Rabia', projects).map((p) => p.name)).toEqual(['الرابية (Al Rabia)']);
    expect(matchProjects('Tilal Al Saada 2', NAMES.map((name) => ({ name }))).map((p) => p.name)).toEqual(['تلال السعادة 2']);
  });
  it('find_project answers with the English name', async () => {
    const ctx = { projects: BILINGUAL.map((name, i) => ({ id: `b${i}`, name, city: 'Riyadh', district: '', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' })), units: [], messages: [], colleague_answers: [], profiles: [], now: '2026-12-07T10:00:00+03:00' } as unknown as AgentContext;
    expect(await new TurnTools(ctx).execute('find_project', { name: 'Maybach Ultimate Luxury' })).toEqual({ matches: [{ id: 'b0', name: BILINGUAL[0] }], ambiguous: false });
  });
});
