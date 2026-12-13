import { describe, expect, it } from 'vitest';
import type { BusinessFileFacets } from '@/types';
import { choicesOf, rememberCounts } from './materialChoices';

const facets = (document_type: Record<string, number>) => ({ document_type, kind: {}, linked_model: {} } as unknown as BusinessFileFacets);
const all = facets({ raw_photo: 6, design: 4, logo: 1 });

describe('what a filter of Marketing material offers', () => {
  const remembered = rememberCounts({}, { q: '', filters: {} }, all);

  it('goes on offering the other types, with their numbers, once one is chosen', () => {
    const now = { q: '', filters: { document_type: ['design'] } };
    const after = rememberCounts(remembered, now, facets({ design: 4 }));
    expect(choicesOf('document_type', now, facets({ design: 4 }), after)).toEqual([
      { value: 'raw_photo', count: 6 }, { value: 'design', count: 4 }, { value: 'logo', count: 1 },
    ]);
  });

  it('keeps the names but not numbers it no longer knows', () => {
    const now = { q: 'villa', filters: { document_type: ['design'] } };
    expect(choicesOf('document_type', now, facets({ design: 2 }), remembered)).toEqual([
      { value: 'design', count: 2 }, { value: 'raw_photo', count: undefined }, { value: 'logo', count: undefined },
    ]);
  });

  it('offers the company\'s own types when the page opens with one chosen, and always the chosen one', () => {
    const now = { q: '', filters: { document_type: ['brochure'] } };
    expect(choicesOf('document_type', now, facets({}), {}, ['brochure', 'design']).map((choice) => choice.value)).toEqual(['brochure', 'design']);
  });

  it('offers only what has files while nothing is chosen', () => {
    expect(choicesOf('document_type', { q: '', filters: {} }, all, {}, ['brochure']).map((choice) => choice.value)).toEqual(['raw_photo', 'design', 'logo']);
  });
});
