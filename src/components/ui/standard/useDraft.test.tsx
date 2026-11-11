import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDraft } from './useDraft';

let renderer: ReactTestRenderer | null = null;
let values: Record<string, string> = {};
const localStorage = {
  getItem: vi.fn((key: string) => values[key] ?? null),
  setItem: vi.fn((key: string, value: string) => { values[key] = value; }),
  removeItem: vi.fn((key: string) => { delete values[key]; }),
};

function Draft({ draftKey, initial }: { draftKey: string; initial: { name: string } }) {
  const [draft, setDraft] = useDraft(draftKey, initial);
  return <button type="button" onClick={() => setDraft((current) => ({ ...current, name: `${current.name} سارة` }))}>{draft.name}</button>;
}

beforeEach(() => {
  values = {};
  vi.stubGlobal('window', { localStorage });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('useDraft', () => {
  it('stores edits in localStorage and restores them', () => {
    act(() => { renderer = create(<Draft draftKey="client" initial={{ name: 'جديد' }} />); });
    expect(localStorage.setItem).toHaveBeenCalledWith('standard-draft:client', JSON.stringify({ name: 'جديد' }));
    act(() => renderer!.root.findByType('button').props.onClick());
    expect(values['standard-draft:client']).toBe(JSON.stringify({ name: 'جديد سارة' }));
    act(() => renderer!.unmount());
    renderer = null;
    act(() => { renderer = create(<Draft draftKey="client" initial={{ name: 'جديد' }} />); });
    expect(renderer!.root.findByType('button').children).toEqual(['جديد سارة']);
  });

  it('falls back safely when storage is malformed or unavailable', () => {
    values['standard-draft:client'] = '{bad json';
    act(() => { renderer = create(<Draft draftKey="client" initial={{ name: 'جديد' }} />); });
    expect(renderer!.root.findByType('button').children).toEqual(['جديد']);
    localStorage.setItem.mockImplementationOnce(() => { throw new Error('full'); });
    expect(() => act(() => renderer!.root.findByType('button').props.onClick())).not.toThrow();
  });
});
