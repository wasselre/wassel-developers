import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRecord, SaveRecordOpts, SaveResult } from '@/types';

const state = vi.hoisted(() => ({
  language: 'en',
  records: {} as Record<string, AppRecord[]>,
  saveRecord: vi.fn(),
}));

vi.mock('@/stores/appStore', () => {
  const useAppStore = <T,>(selector: (value: typeof state) => T) => selector(state);
  useAppStore.getState = () => state;
  return { useAppStore };
});
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true }));

import { ProjectRegaLicenceCard } from './ProjectRegaLicenceCard';

const original: AppRecord = {
  id: 'project-1', model_id: 'projects', data: { rega_ad_licence: '7654321' },
  version: 4, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};

async function save(outcome: SaveResult) {
  state.saveRecord = vi.fn(async (next: AppRecord, _options?: SaveRecordOpts): Promise<SaveResult> => {
    state.records.projects = [{
      ...next,
      version: outcome.status === 'saved' ? (next.version ?? 0) + 1 : next.version,
    }];
    return outcome;
  });
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ProjectRegaLicenceCard record={original} />); });
  await act(async () => {
    renderer.root.findByType('input').props.onChange({ target: { value: '١٢٣٤٥٦٧' } });
  });
  await act(async () => { renderer.root.findByType('button').props.onClick(); });
  await act(async () => { renderer.update(<ProjectRegaLicenceCard record={state.records.projects![0]!} />); });
  return { renderer, text: () => JSON.stringify(renderer.toJSON()) };
}

beforeEach(() => { state.records = { projects: [original] }; });

describe('project REGA licence saves', () => {
  it('normalizes Arabic digits and advances the next expected version only after a server save', async () => {
    const first = await save({ status: 'saved' });
    expect(first.text()).toContain('Licence saved');
    expect(state.saveRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ rega_ad_licence: '1234567' }) }),
      { expectedVersion: 4 },
    );
    await act(async () => {
      first.renderer.root.findByType('input').props.onChange({ target: { value: '12345678' } });
    });
    await act(async () => { first.renderer.root.findByType('button').props.onClick(); });
    expect(state.saveRecord).toHaveBeenLastCalledWith(expect.anything(), { expectedVersion: 5 });
  });

  it('keeps a queued save visibly separate from a server save', async () => {
    const result = await save({ status: 'queued', reason: 'offline' });
    expect(result.text()).toContain('awaiting sync; it is not saved on the server yet');
    expect(result.text()).not.toContain('Licence saved');
    expect(state.saveRecord).toHaveBeenCalledWith(expect.anything(), { expectedVersion: 4 });
  });

  it('reports a version conflict and preserves the typed value', async () => {
    const result = await save({ status: 'conflict', kind: 'version_mismatch', message: 'version_mismatch' });
    expect(result.text()).toContain('edited by another user');
    expect(result.text()).not.toContain('Licence saved');
    expect(result.renderer.root.findByType('input').props.value).toBe('١٢٣٤٥٦٧');
  });
});

describe('after a version conflict', () => {
  it('offers to load the latest stored value and version', async () => {
    const stored: AppRecord = { ...original, data: { rega_ad_licence: '9998887' }, version: 7 };
    const refresh = vi.fn(async () => { state.records.projects = [stored]; });
    (state as unknown as { refreshRecordById: typeof refresh }).refreshRecordById = refresh;
    const result = await save({ status: 'conflict', kind: 'version_mismatch', message: 'version_mismatch' });
    const latest = result.renderer.root.findAllByType('button').find(node => JSON.stringify(node.props.children).includes('Load the latest version'))!;
    expect(latest).toBeDefined();
    await act(async () => { await latest.props.onClick(); });
    expect(refresh).toHaveBeenCalledWith('project-1');
    expect(result.renderer.root.findByType('input').props.value).toBe('9998887');
    state.saveRecord = vi.fn(async (): Promise<SaveResult> => ({ status: 'saved' }));
    await act(async () => { result.renderer.root.findByType('input').props.onChange({ target: { value: '5556667' } }); });
    const saveButton = result.renderer.root.findAllByType('button').find(node => JSON.stringify(node.props.children).includes('Save licence number'))!;
    await act(async () => { saveButton.props.onClick(); });
    expect(state.saveRecord).toHaveBeenLastCalledWith(expect.anything(), { expectedVersion: 7 });
  });
});
