import { CUSTOMER_COLORS } from '@/lib/companyProfile/format';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketingBrandDraft, marketingDenied, useMarketingAction, useMarketingApi, useMarketingDraft, useMarketingRead, useMarketingSettings } from './MarketingFeedback';
import { draftStorageKey } from '@/components/ui/standard/drafts';
const actor = vi.hoisted(() => ({ authUid: 'actor-one' as string | null, language: 'en', addToast: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((select: (state: typeof actor) => unknown) => select(actor), { getState: () => actor }) }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => ({}) }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));
const deferred = <T,>() => { let resolve!: (value: T) => void, reject!: (reason: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
let renderer: ReactTestRenderer | undefined, storage: Record<string, string>;
beforeEach(() => { actor.authUid = 'actor-one'; actor.addToast.mockClear(); storage = {}; vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage[key] ?? null, setItem: (key: string, value: string) => { storage[key] = value; }, removeItem: (key: string) => { delete storage[key]; } } }); });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });
const mount = async (element: JSX.Element) => { await act(async () => { renderer = create(element); }); };

describe('Marketing read and actor outcomes', () => {
  it.each(['Workspace permission required.', 'Permission required: designer', 'permission_required', '42501 permission denied'])('recognizes the existing server refusal shape: %s', (message) => { expect(marketingDenied(new Error(message))).toBe(true); });

  it('retains acknowledged data on a failed refresh, retry waits and a newer read wins', async () => {
    const second = deferred<string>(), third = deferred<string>();
    const read = vi.fn<() => Promise<string>>().mockResolvedValueOnce('acknowledged').mockRejectedValueOnce(new Error('raw secret-like provider failure')).mockImplementationOnce(() => second.promise).mockImplementationOnce(() => third.promise);
    let q!: ReturnType<typeof useMarketingRead<string>>;
    function Probe() { q = useMarketingRead(read); return null; }
    await mount(<Probe />); expect(q.data).toBe('acknowledged');
    await act(async () => { expect(await q.reload()).toBe(false); }); expect(q.data).toBe('acknowledged'); expect(q.error).not.toContain('provider');
    let old!: Promise<boolean>, latest!: Promise<boolean>;
    await act(async () => { old = q.reload(); latest = q.reload(); });
    await act(async () => { third.resolve('newest'); await latest; });
    await act(async () => { second.resolve('stale'); await old; }); expect(q.data).toBe('newest');
  });
  it('clears known denied rows and rejects a refused retry without inventing success', async () => {
    const read = vi.fn().mockResolvedValueOnce(['private row']).mockRejectedValue(new Error('42501 permission denied'));
    let q!: ReturnType<typeof useMarketingRead<string[]>>;
    function Probe() { q = useMarketingRead(read); return null; }
    await mount(<Probe />); await act(async () => { await q.reload(); });
    expect(q.data).toBeNull(); expect(q.denied).toBe(true);
    await act(async () => { await expect(q.retry()).rejects.toThrow(); }); expect(q.error).toBeTruthy();
  });
  it('stops a multi-step continuation and old rows when the auth actor changes', async () => {
    const receipt = deferred<string>(), next = vi.fn(); let guarded!: { save: () => Promise<string> }, q!: ReturnType<typeof useMarketingRead<string>>;
    const source = { save: () => receipt.promise };
    function Probe() { guarded = useMarketingApi(source); q = useMarketingRead(() => guarded.save()); return null; }
    await mount(<Probe />); const work = guarded.save().then(next); actor.authUid = 'actor-two';
    await act(async () => { receipt.resolve('old private result'); await expect(work).rejects.toThrow(); });
    expect(next).not.toHaveBeenCalled(); expect(q.data).toBeNull();
  });
});

describe('Marketing serial actions and latest retry', () => {
  it('blocks same-tick duplicate commands until receipt, with no early Saved', async () => {
    const receipt = deferred<void>(), command = vi.fn(() => receipt.promise); let a!: ReturnType<typeof useMarketingAction>;
    function Probe() { a = useMarketingAction(); return null; } await mount(<Probe />);
    let first!: Promise<boolean>; await act(async () => { first = a.run(command, 'Saved'); expect(await a.run(command, 'Saved')).toBe(false); });
    expect(command).toHaveBeenCalledTimes(1); expect(actor.addToast).not.toHaveBeenCalled(); expect(a.notice).toBeNull();
    await act(async () => { receipt.resolve(); expect(await first).toBe(true); }); expect(actor.addToast).not.toHaveBeenCalled(); expect(a.notice!.props.children).toBe('Saved');
  });
  it('retry resolves the current form values and refuses a vanished action', async () => {
    const command = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(undefined); let a!: ReturnType<typeof useMarketingAction>, click!: () => Promise<boolean>;
    function Probe({ value, available = true }: { value: string; available?: boolean }) { a = useMarketingAction(); if (available) click = a.bind('save-form', () => command(value), 'Saved'); return null; }
    await mount(<Probe value="first" />); await act(async () => { await click(); }); expect(a.feedback).not.toBeNull();
    await act(async () => { renderer!.update(<Probe value="latest" />); });
    await act(async () => { await a.feedback!.props.onRetry(); }); expect(command.mock.calls.map((row) => row[0])).toEqual(['first', 'latest']);
    command.mockRejectedValueOnce(new Error('again')); await act(async () => { await click(); });
    await act(async () => { renderer!.update(<Probe value="hidden" available={false} />); });
    await act(async () => { await expect(a.feedback!.props.onRetry()).rejects.toThrow(); }); expect(command).toHaveBeenCalledTimes(3);
  });
  it('an acknowledged mutation followed by a refused read is not repeated as a write failure', async () => {
    const command = vi.fn().mockResolvedValue(undefined), read = vi.fn().mockRejectedValue(new Error('read only failure')); let a!: ReturnType<typeof useMarketingAction>, q!: ReturnType<typeof useMarketingRead<string>>;
    function Probe() { a = useMarketingAction(); q = useMarketingRead(read); return null; } await mount(<Probe />);
    await act(async () => { expect(await a.run(async () => { await command(); await q.reload(); }, 'Saved')).toBe(true); });
    expect(a.feedback).toBeNull(); expect(q.error).toBeTruthy();
    await act(async () => { await expect(q.retry()).rejects.toThrow(); }); expect(command).toHaveBeenCalledTimes(1);
  });
});

describe('Marketing editable drafts', () => {
  it('restores only editable fields, keeps the fresh version, scopes the actor and clears only on acknowledgement', async () => {
    let draft!: ReturnType<typeof useMarketingDraft<{ name: string }>>;
    const clean = (value: unknown) => ({ name: typeof (value as { name?: unknown })?.name === 'string' ? (value as { name: string }).name : '' });
    function Probe({ version = 'row:1', canEdit = true }: { version?: string; canEdit?: boolean }) { draft = useMarketingDraft('form', { name: 'server' }, { ready: true, canEdit, version, clean }); return null; }
    await mount(<Probe />); expect(Object.keys(storage)).toHaveLength(0);
    await act(async () => { draft[1]({ name: 'unfinished' }); }); expect(JSON.parse(storage[draftStorageKey(actor.authUid, 'form')]!).value).toEqual({ name: 'unfinished' });
    await act(async () => { renderer!.unmount(); renderer = create(<Probe />); }); expect(draft[0].name).toBe('unfinished');
    await act(async () => { renderer!.update(<Probe version="row:2" />); }); expect(draft[0].name).toBe('server');
    await act(async () => { draft[1]({ name: 'another' }); }); actor.authUid = 'actor-two';
    await act(async () => { renderer!.update(<Probe />); }); expect(draft[0].name).toBe('server');
    await act(async () => { draft[1]({ name: 'ack' }); draft[2]({ name: 'ack' }); }); expect(storage[draftStorageKey(actor.authUid, 'form')]).toBeUndefined(); expect(draft[0].name).toBe('ack');
    await act(async () => { renderer!.update(<Probe canEdit={false} />); draft[1]({ name: 'not permitted' }); }); expect(draft[0].name).toBe('server');
  });
  it('a late acknowledgement cannot erase a newer draft opened for the same person and record', async () => {
    let draft!: ReturnType<typeof useMarketingDraft<{ name: string }>>;
    function Probe({ version = 'row:1' }: { version?: string }) { draft = useMarketingDraft('same-record', { name: 'server' }, { ready: true, canEdit: true, version, clean: (value) => ({ name: String((value as { name?: unknown })?.name ?? '') }) }); return null; }
    await mount(<Probe />); await act(async () => { draft[1]({ name: 'old request' }); }); const oldAck = draft[2];
    await act(async () => { renderer!.unmount(); renderer = create(<Probe />); }); await act(async () => { draft[1]({ name: 'newer draft' }); });
    await act(async () => { oldAck({ name: 'old request' }); }); expect(draft[0].name).toBe('newer draft'); expect(JSON.parse(storage[draftStorageKey(actor.authUid, 'same-record')]!).value.name).toBe('newer draft');
    await act(async () => { renderer!.update(<Probe version="row:2" />); }); await act(async () => { draft[1]({ name: 'new server version draft' }); oldAck({ name: 'old request' }); });
    expect(draft[0].name).toBe('new server version draft'); expect(JSON.parse(storage[draftStorageKey(actor.authUid, 'same-record')]!).baseVersion).toBe('row:2');
  });
  it('does not restore injected version, permission, unknown goal or nested metadata into brand payload', () => {
    const clean = marketingBrandDraft({ name_en: 'draft', version: 999, can_edit: true, fonts: { body: 'Company font', secret: 'no' }, colors: [{ hex: CUSTOMER_COLORS.primary, name: 'brand', grant: true }], goals: [{ key: 'invented', on: true }] }, 7);
    expect(clean.version).toBe(7); expect(clean).not.toHaveProperty('can_edit'); expect(clean.fonts).toEqual({ heading: '', body: 'Company font' }); expect(clean.colors).toEqual([{ hex: CUSTOMER_COLORS.primary, name: 'brand' }]); expect(clean.goals).toEqual([]);
  });
});


describe('Marketing settings acknowledgement groups', () => {
  type Prefs = { first: string; second: string };
  const initial: Prefs = { first: 'a', second: 'b' };
  const clean = (value: unknown): Prefs => { const row = value as Partial<Prefs>; return { first: typeof row?.first === 'string' ? row.first : 'a', second: typeof row?.second === 'string' ? row.second : 'b' }; };
  let prefs: ReturnType<typeof useMarketingSettings<Prefs>>;
  function Probe({ save }: { save: (patch: Partial<Prefs>, ack: (keys: Array<keyof Prefs>) => void) => Promise<void> }) { prefs = useMarketingSettings('settings', initial, initial, true, clean, save); return null; }
  it('coalesces the latest fields at600ms and clears only acknowledged values', async () => {
    vi.useFakeTimers(); const save = vi.fn(async (patch: Partial<Prefs>, ack: (keys: Array<keyof Prefs>) => void) => { ack(Object.keys(patch) as Array<keyof Prefs>); });
    await mount(<Probe save={save} />);
    await act(async () => { prefs.change({ first: 'first edit' }); prefs.change({ first: 'latest', second: 'other' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(599); }); expect(save).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); }); expect(save.mock.calls[0]![0]).toEqual({ first: 'latest', second: 'other' }); expect(save).toHaveBeenCalledTimes(1);
    expect(prefs.pending).toBe(false); expect(prefs.notice!.props.children).toBe('Saved.'); expect(storage[draftStorageKey(actor.authUid, 'settings')]).toBeUndefined();
  });
  it('retries only the unfinished group after a partial acknowledgement', async () => {
    vi.useFakeTimers(); let firstWrites = 0, secondWrites = 0;
    const save = async (patch: Partial<Prefs>, ack: (keys: Array<keyof Prefs>) => void) => { if (patch.first !== undefined) { firstWrites++; ack(['first']); } if (patch.second !== undefined) { secondWrites++; if (secondWrites === 1) throw new Error('network'); ack(['second']); } };
    await mount(<Probe save={save} />); await act(async () => { prefs.change({ first: 'ack', second: 'pending' }); await vi.advanceTimersByTimeAsync(600); });
    expect(firstWrites).toBe(1); expect(secondWrites).toBe(1); expect(prefs.pending).toBe(true); expect(prefs.notice).toBeNull(); expect(prefs.feedback).not.toBeNull();
    await act(async () => { await prefs.feedback!.props.onRetry(); }); expect(firstWrites).toBe(1); expect(secondWrites).toBe(2); expect(prefs.pending).toBe(false); expect(prefs.notice!.props.children).toBe('Saved.');
  });
  it('retains only the unfinished settings after partial ACK, reopening and explicit save', async () => {
    vi.useFakeTimers(); let server = { ...initial }, firstWrites = 0, secondWrites = 0;
    const save = async (patch: Partial<Prefs>, ack: (keys: Array<keyof Prefs>) => void) => {
      if (patch.first !== undefined) { firstWrites++; server = { ...server, first: patch.first }; ack(['first']); }
      if (patch.second !== undefined) { secondWrites++; if (secondWrites === 1) throw new Error('refused'); server = { ...server, second: patch.second }; ack(['second']); }
    };
    function Reopen({ snapshot }: { snapshot: Prefs }) { prefs = useMarketingSettings('settings', snapshot, initial, true, clean, save); return null; }
    await mount(<Reopen snapshot={{ ...server }} />);
    await act(async () => { prefs.change({ first: 'acknowledged', second: 'unfinished' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(server).toEqual({ first: 'acknowledged', second: 'b' }); expect(prefs.pending).toBe(true);
    expect(JSON.parse(storage[draftStorageKey(actor.authUid, 'settings')]!).baseVersion).toBe(JSON.stringify(server));
    await act(async () => { renderer!.unmount(); renderer = create(<Reopen snapshot={{ ...server }} />); });
    expect(prefs.draft).toEqual({ first: 'acknowledged', second: 'unfinished' });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(firstWrites).toBe(1); expect(secondWrites).toBe(1); expect(prefs.pending).toBe(true);
    await act(async () => { await prefs.save(); });
    expect(firstWrites).toBe(1); expect(secondWrites).toBe(2); expect(prefs.pending).toBe(false);
    expect(storage[draftStorageKey(actor.authUid, 'settings')]).toBeUndefined();
    await act(async () => { renderer!.unmount(); renderer = create(<Reopen snapshot={{ ...server }} />); });
    expect(prefs.draft).toEqual(server); expect(prefs.pending).toBe(false);
  });
  it('still rejects an externally changed baseline after a partial ACK', async () => {
    vi.useFakeTimers(); let snapshot = { ...initial };
    const save = vi.fn(async (patch: Partial<Prefs>, ack: (keys: Array<keyof Prefs>) => void) => { snapshot = { ...snapshot, first: patch.first! }; ack(['first']); throw new Error('second refused'); });
    function Reopen({ value }: { value: Prefs }) { prefs = useMarketingSettings('settings', value, initial, true, clean, save); return null; }
    await mount(<Reopen value={{ ...snapshot }} />);
    await act(async () => { prefs.change({ first: 'ack', second: 'pending' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    snapshot = { ...snapshot, second: 'external change' };
    await act(async () => { renderer!.unmount(); renderer = create(<Reopen value={{ ...snapshot }} />); });
    expect(prefs.draft).toEqual(snapshot); expect(prefs.pending).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); expect(save).toHaveBeenCalledTimes(1);
  });
  it('never auto-applies a restored draft until the person chooses Save', async () => {
    vi.useFakeTimers(); storage[draftStorageKey(actor.authUid, 'settings')] = JSON.stringify({ savedAt: Date.now(), baseVersion: JSON.stringify(initial), value: { first: 'restored', second: 'b', permission: true } });
    const save = vi.fn(async (patch: Partial<Prefs>, ack: (keys: Array<keyof Prefs>) => void) => { ack(Object.keys(patch) as Array<keyof Prefs>); });
    await mount(<Probe save={save} />); expect(prefs.draft).toEqual({ first: 'restored', second: 'b' }); expect(prefs.pending).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); expect(save).not.toHaveBeenCalled();
    await act(async () => { await prefs.save(); }); expect(save.mock.calls[0]![0]).toEqual({ first: 'restored' });
  });
  it('rechecks fresh editable fields before a queued save after permission changes', async () => {
    vi.useFakeTimers(); const save = vi.fn(async () => {});
    function Permissions({ canFirst }: { canFirst: boolean }) { prefs = useMarketingSettings('permissions', initial, initial, true, (value) => { const row = clean(value); return { ...row, first: canFirst ? row.first : initial.first }; }, save); return null; }
    await mount(<Permissions canFirst />); await act(async () => { prefs.change({ first: 'unacknowledged' }); });
    await act(async () => { renderer!.update(<Permissions canFirst={false} />); }); expect(prefs.draft.first).toBe('a');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); expect(save).not.toHaveBeenCalled(); expect(prefs.pending).toBe(false);
  });
  it('cancels a queued write on leaving or changing auth identity', async () => {
    vi.useFakeTimers(); const save = vi.fn(async () => {});
    await mount(<Probe save={save} />); await act(async () => { prefs.change({ first: 'unfinished' }); });
    actor.authUid = 'actor-two'; await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); expect(save).not.toHaveBeenCalled();
    await act(async () => { renderer!.update(<Probe save={save} />); }); expect(prefs.draft).toEqual(initial);
    await act(async () => { prefs.change({ second: 'leaving' }); renderer!.unmount(); renderer = undefined; await vi.advanceTimersByTimeAsync(1000); }); expect(save).not.toHaveBeenCalled();
  });
});
