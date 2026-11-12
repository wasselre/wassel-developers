import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllStandardDrafts, draftStorageKey, DRAFT_MAX_AGE_MS } from './drafts';
import { useDraft } from './useDraft';

const user = vi.hoisted(() => ({ id: 'user-1' as string | null, restored: 'previous-person' as string | null }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { authUid: string | null; currentUserId: string | null }) => unknown) => selector({ authUid: user.id, currentUserId: user.restored }),
}));

let renderer: ReactTestRenderer | null = null;
let values: Record<string, string> = {};
const localStorage = {
  getItem: vi.fn((key: string) => values[key] ?? null),
  setItem: vi.fn((key: string, value: string) => { values[key] = value; }),
  removeItem: vi.fn((key: string) => { delete values[key]; }),
  key: (index: number) => Object.keys(values)[index] ?? null,
  get length() { return Object.keys(values).length; },
};

let api: { draft: { name: string }; change: () => void; clear: () => void } | null = null;

function Draft({ draftKey = 'client', baseVersion }: { draftKey?: string; baseVersion?: string }) {
  const [draft, setDraft, clearDraft] = useDraft(draftKey, { name: 'جديد' }, { baseVersion });
  api = { draft, change: () => setDraft((current) => ({ ...current, name: `${current.name} سارة` })), clear: clearDraft };
  return null;
}

const key = (name = 'client', id: string | null = 'user-1') => draftStorageKey(id, name);
const stored = (name = 'client') => JSON.parse(values[key(name)]!) as { savedAt: number; baseVersion: string | null; value: { name: string } };
const mount = (element: JSX.Element) => act(() => { renderer = create(element); });
const remount = (element: JSX.Element) => {
  act(() => renderer!.unmount());
  mount(element);
};

beforeEach(() => {
  values = {};
  user.id = 'user-1';
  vi.stubGlobal('window', { localStorage });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('useDraft', () => {
  it('scopes the key to the app, company and person', () => {
    expect(key()).toMatch(/^wassel-developers:[^:]+:user-1:standard-draft:client$/);
    expect(key('client', 'user-2')).not.toBe(key());
  });

  it('does not write until the first real change, then restores it', () => {
    mount(<Draft />);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    act(() => api!.change());
    expect(stored().value).toEqual({ name: 'جديد سارة' });
    expect(stored().baseVersion).toBeNull();
    expect(typeof stored().savedAt).toBe('number');
    remount(<Draft />);
    expect(api!.draft.name).toBe('جديد سارة');
  });

  it('clears the draft after a save so the next form opens empty', () => {
    mount(<Draft />);
    act(() => api!.change());
    act(() => api!.clear());
    expect(values[key()]).toBeUndefined();
    expect(api!.draft.name).toBe('جديد');
    remount(<Draft />);
    expect(api!.draft.name).toBe('جديد');
  });

  it('keeps drafts apart for another person', () => {
    mount(<Draft />);
    act(() => api!.change());
    user.id = 'user-2';
    remount(<Draft />);
    expect(api!.draft.name).toBe('جديد');
  });

  it('keys on the auth user, not the person restored from the device before the session is known (O-8)', () => {
    values[key('client', 'previous-person')] = JSON.stringify({ savedAt: Date.now(), baseVersion: null, value: { name: 'مسودة سابقة' } });
    user.id = null;
    mount(<Draft />);
    expect(api!.draft.name).toBe('جديد');
    user.id = 'user-1';
    remount(<Draft />);
    expect(api!.draft.name).toBe('جديد');
  });

  it('drops drafts older than seven days', () => {
    values[key()] = JSON.stringify({ savedAt: Date.now() - DRAFT_MAX_AGE_MS - 1000, baseVersion: null, value: { name: 'قديم' } });
    mount(<Draft />);
    expect(api!.draft.name).toBe('جديد');
    expect(values[key()]).toBeUndefined();
  });

  it('drops a draft written against an older version of the record', () => {
    mount(<Draft baseVersion="2026-11-10T08:00:00Z" />);
    act(() => api!.change());
    expect(stored().baseVersion).toBe('2026-11-10T08:00:00Z');
    remount(<Draft baseVersion="2026-11-10T08:00:00Z" />);
    expect(api!.draft.name).toBe('جديد سارة');
    remount(<Draft baseVersion="2026-11-11T09:30:00Z" />);
    expect(api!.draft.name).toBe('جديد');
    expect(values[key()]).toBeUndefined();
  });

  it('clears every standard draft at sign-out and leaves other storage alone', () => {
    values[key('a')] = '{}';
    values[key('b', 'user-2')] = '{}';
    values['standard-draft:legacy'] = '{}';
    values['wassell_current_user_id'] = 'user-1';
    clearAllStandardDrafts();
    expect(Object.keys(values)).toEqual(['wassell_current_user_id']);
  });

  it('falls back safely when storage is malformed or unavailable', () => {
    values[key()] = '{bad json';
    mount(<Draft />);
    expect(api!.draft.name).toBe('جديد');
    localStorage.setItem.mockImplementationOnce(() => { throw new Error('full'); });
    expect(() => act(() => api!.change())).not.toThrow();
  });
});
