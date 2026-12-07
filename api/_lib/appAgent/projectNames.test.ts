import { describe, expect, it } from 'vitest';
import { projectNameMatches } from './catalog.js';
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
