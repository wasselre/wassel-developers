import { expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import type { FinderMatch, FinderResponse } from './projectFinder';
import { bookingProjectMatches, bookingProjectLookupValue } from './bookingProjects';
const project = (id: string, data = {}) => ({ id, data } as AppRecord);
const match = (project_id: string, source: FinderMatch['source'], score: number) => ({ project_id, source, score } as FinderMatch);
const response = (matches: FinderMatch[]) => ({ groups: { exact_district_matches: matches } } as FinderResponse);
it('carries a task master project into either supported appointment lookup schema', () => {
  const portfolio = [project('ours', { project: ['master'] })];
  expect(bookingProjectLookupValue('master', false, portfolio)).toBe('master');
  expect(bookingProjectLookupValue('master', true, portfolio)).toBe('ours');
});
it('requires a fresh choice when the task project has no matching portfolio entry', () => {
  expect(bookingProjectLookupValue('missing', true, [project('ours', { project: 'master' })])).toBeNull();
  expect(bookingProjectLookupValue(null, false, [])).toBeNull();
});
it('resolves portfolio cards to unit-owning master projects and deduplicates by best score', () => {
  const master = project('master');
  const result = bookingProjectMatches(response([match('ours', 'our_projects', 95), match('master', 'all_projects', 90)]), [master], [project('ours', { project: ['master'] })]);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ project: master, match: { score: 95 } });
});
it('never exposes unviewable projects or unsupported market listings', () => {
  expect(bookingProjectMatches(response([match('hidden', 'all_projects', 100), match('listing', 'market_listings', 100)]), [project('visible')], [])).toEqual([]);
});
it('does not guess a master project when a portfolio link is missing', () => {
  expect(bookingProjectMatches(response([match('ours', 'our_projects', 100)]), [project('ours')], [project('ours')])).toEqual([]);
});
it('orders matches deterministically and handles an empty response', () => {
  expect(bookingProjectMatches(response([match('b', 'all_projects', 80), match('a', 'all_projects', 95)]), [project('b'), project('a')], []).map(item => item.project.id)).toEqual(['a', 'b']);
  expect(bookingProjectMatches(null, [], [])).toEqual([]);
});
