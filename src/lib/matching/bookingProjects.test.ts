import { expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import type { FinderMatch, FinderResponse } from './projectFinder';
import { bookingProjectMatches, bookingProjectLookupValue, savedBookingSelection } from './bookingProjects';
const project = (id: string, data = {}) => ({ id, data } as AppRecord);
const match = (project_id: string, source: FinderMatch['source'], score: number) => ({ project_id, source, score } as FinderMatch);
const response = (matches: FinderMatch[]) => ({ groups: { exact_district_matches: matches } } as FinderResponse);
const savedOption = (source_type: string, source_id: string, status = 'suggested', updated_at = '2026-10-07') => ({ id: source_id, data: { source_type, source_id, status }, updated_at } as AppRecord);
it('restores saved units after the deferred inventory arrives', () => {
  const options = [savedOption('unit', 'unit'), savedOption('project', 'master')];
  const projects = [project('master')];
  expect(savedBookingSelection(options, [], projects)).toEqual({ projectId: 'master', unitIds: [] });
  expect(savedBookingSelection(options, [project('unit', { project_id: 'master' })], projects)).toEqual({ projectId: 'master', unitIds: ['unit'] });
});
it('keeps a manually chosen task selection when saved options or inventory change', () => {
  expect(savedBookingSelection([savedOption('unit', 'old')], [project('old', { project_id: 'master' })], [project('master')], true)).toBeNull();
});
it('does not restore inaccessible or eliminated choices', () => {
  expect(savedBookingSelection([savedOption('unit', 'unit', 'eliminated')], [project('unit', { project_id: 'hidden' })], [project('master')])).toBeNull();
  expect(savedBookingSelection([savedOption('unit', 'unit')], [project('unit', { project_id: 'hidden' })], [project('master')])).toBeNull();
});
it('uses the latest visible unit parent and restores only that project’s units', () => {
  const units = [project('a', { project_id: 'first' }), project('b', { project_id: ['second'] }), project('c', { project_id: 'second' })];
  const options = [savedOption('unit', 'a', 'suggested', '2026-10-05'), savedOption('unit', 'b', 'suggested', '2026-10-07'), savedOption('unit', 'c', 'suggested', '2026-10-06')];
  expect(savedBookingSelection(options, units, [project('first'), project('second')])).toEqual({ projectId: 'second', unitIds: ['b', 'c'] });
});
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
