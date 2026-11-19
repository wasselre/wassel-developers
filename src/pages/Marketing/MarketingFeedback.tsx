import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useWriterApi } from '@/lib/studioWriter/client';
import { useDesignerApi } from '@/lib/studioDesigner/client';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { draftStorageKey, readDraft, removeDraft, writeDraft } from '@/components/ui/standard/drafts';
import { EMPTY_BRAND, POST_GOALS, type BrandSettings } from '@/lib/studioWriter/core';
import { marketingCodeText, publishedLateText } from '@/lib/marketingOS/errors';
import { StatusChip } from '@/components/ui/standard/Chips';

/** Brand draft is editable content only; the version is always the freshly read server version. */
export function marketingBrandDraft(value: unknown, version: number): BrandSettings {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const text = (v: unknown) => typeof v === 'string' ? v : '';
  const list = (v: unknown): Array<Record<string, unknown>> => Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object') : [];
  const fonts = row.fonts && typeof row.fonts === 'object' ? row.fonts as Record<string, unknown> : {};
  return { ...EMPTY_BRAND, name_ar: text(row.name_ar), name_en: text(row.name_en), website: text(row.website), logo_file_id: text(row.logo_file_id) || null,
    colors: list(row.colors).map((x) => ({ name: text(x.name), hex: text(x.hex) })), fonts: { heading: text(fonts.heading), body: text(fonts.body) },
    house_rules: list(row.house_rules).map((x) => ({ ar: text(x.ar), en: text(x.en) })), ctas: list(row.ctas).map((x) => ({ ar: text(x.ar), en: text(x.en) })),
    goals: list(row.goals).flatMap((x) => { const goal = POST_GOALS.find((g) => g.key === x.key); return goal ? [{ key: goal.key, on: x.on !== false, label_ar: text(x.label_ar), label_en: text(x.label_en), brief_en: text(x.brief_en) }] : []; }), version };
}

export const marketingDenied = (reason: unknown) => /(?:permission[ _]required|permission denied|not[ _]authori[sz]ed|forbidden|access[ _]denied|42501)/i.test(String((reason as { code?: unknown })?.code ?? '') + ' ' + String((reason as { message?: unknown })?.message ?? ''));
export function marketingFailure(ar: boolean, save = false) {
  return ar ? (save ? 'لم يكتمل الإجراء. بياناتك ما زالت هنا؛ حاول مرة أخرى.' : 'لم تُقرأ البيانات. ما قرأته سابقاً ما زال هنا؛ حاول مرة أخرى.')
    : (save ? 'The action did not finish. Your entries are still here; try again.' : 'The data could not be read. Previously read data is still here; try again.');
}
export function marketingSafeError(reason: unknown, ar: boolean) {
  const raw = reason instanceof Error ? reason.message : String(reason);
  const late = /^INSTAGRAM:PUBLISHED_LATE (\d+)$/.exec(raw.trim());
  if (late) return publishedLateText(Number(late[1]), ar);
  const code = /(?:MARKETING|INSTAGRAM):([A-Z_]+)/.exec(raw);
  return code && marketingCodeText(code[1]!, ar) || marketingFailure(ar, true);
}
class StaleMarketingActor extends Error {}

/** A response belongs to the mounted actor who started it, including between multi-step calls. */
export function useMarketingFence() {
  const actor = useAppStore((state) => state.authUid);
  const identity = useRef(actor); identity.current = actor;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return useMemo(() => ({ actor, current: () => mounted.current && identity.current === actor && useAppStore.getState().authUid === actor,
    assert: () => { if (!mounted.current || identity.current !== actor || useAppStore.getState().authUid !== actor) throw new StaleMarketingActor(); } }), [actor]);
}

/** Only async completion is fenced. Arguments, grants, methods and synchronous subscriptions stay unchanged. */
export function useMarketingApi<T extends object>(api: T): T {
  const fence = useMarketingFence();
  return useMemo(() => new Proxy(api, { get(target, property, receiver) {
    const member: unknown = Reflect.get(target, property, receiver);
    if (typeof member !== 'function') return member;
    return (...args: unknown[]) => {
      fence.assert();
      const result: unknown = Reflect.apply(member, target, args);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') return Promise.resolve(result).then((value) => { fence.assert(); return value; });
      return result;
    };
  } }), [api, fence]);
}
export const useMarketingWriterApi = () => useMarketingApi(useWriterApi());
export const useMarketingDesignerApi = () => useMarketingApi(useDesignerApi());

export function useMarketingSignedUrls(paths: string[], exampleFileIds: string[] = []) {
  const api = useMarketingDesignerApi();
  const key = JSON.stringify([[...new Set(paths)].sort(), [...new Set(exampleFileIds)].sort()]);
  const read = useMarketingRead(() => api.urls(paths, exampleFileIds), [key]);
  return { ...read, urls: read.data ?? {} };
}

/** Only the caller's explicit editable payload is stored; server permission/version metadata never restores. */
export function useMarketingDraft<T>(key: string, initial: T, options: { ready: boolean; canEdit: boolean; version: string; clean: (value: unknown) => T; serialize?: (value: T) => unknown }) {
  const actor = useAppStore((state) => state.authUid), fence = useMarketingFence();
  const storageKey = draftStorageKey(actor, key), scope = JSON.stringify([storageKey, options.version, options.canEdit]);
  const current = useRef({ initial, options, scope }); current.current = { initial, options, scope };
  const fresh = () => {
    const stored = options.ready && options.canEdit ? readDraft<unknown>(storageKey, options.version) : null;
    return { scope: options.ready ? scope : '', value: stored ? options.clean(stored.value) : initial, changed: false };
  };
  const [state, setState] = useState(fresh);
  if (options.ready && state.scope !== scope) setState(fresh());
  useEffect(() => {
    if (options.ready && options.canEdit && state.scope === scope && state.changed && fence.current()) writeDraft(storageKey, options.serialize ? options.serialize(state.value) : options.clean(state.value), options.version);
  }, [state, scope, storageKey, options, fence]);
  const set = (next: SetStateAction<T>) => {
    if (!fence.current() || !current.current.options.ready || !current.current.options.canEdit) return;
    setState((old) => ({ ...old, value: typeof next === 'function' ? (next as (value: T) => T)(old.value) : next, changed: true }));
  };
  const clear = (acknowledged: T = current.current.initial) => {
    if (!fence.current() || current.current.scope !== scope) {
      const stored = useAppStore.getState().authUid === actor ? readDraft<unknown>(storageKey, null) : null;
      const payload = options.serialize ? options.serialize(acknowledged) : options.clean(acknowledged);
      if (stored?.baseVersion === options.version && JSON.stringify(stored.value) === JSON.stringify(payload)) removeDraft(storageKey);
      return;
    }
    removeDraft(storageKey); setState({ scope, value: acknowledged, changed: false });
  };
  return [state.value, set, clear] as const;
}

export function useMarketingRead<T>(read: () => Promise<T>, keys: unknown[] = []) {
  const ar = useAppStore((state) => state.language) === 'ar', fence = useMarketingFence();
  const scope = JSON.stringify([fence.actor, ...keys]);
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const latest = useRef(read); latest.current = read;
  const ticket = useRef(0);
  const [state, setState] = useState<{ scope: string; data: T | null; error: string | null; denied: boolean; loading: boolean; attempt: number }>({ scope, data: null, error: null, denied: false, loading: true, attempt: 0 });
  const reload = useCallback(async () => {
    const id = ++ticket.current;
    const current = () => fence.current() && scopeRef.current === scope && ticket.current === id;
    if (!current()) return false;
    setState((old) => ({ ...old, scope, data: old.scope === scope ? old.data : null, loading: true }));
    try {
      const data = await latest.current();
      if (!current()) return false;
      setState((old) => ({ scope, data, error: null, denied: false, loading: false, attempt: old.attempt })); return true;
    } catch (reason) {
      if (!current()) return false;
      setState((old) => ({ ...old, scope, data: marketingDenied(reason) ? null : old.data, error: marketingFailure(ar), denied: marketingDenied(reason), loading: false, attempt: old.attempt + 1 })); return false;
    }
  }, [scope, fence, ar]);
  useEffect(() => { void reload(); return () => { ticket.current += 1; }; }, [reload]);
  const setError = useCallback((error: string | null) => setState((old) => ({ ...old, error })), []);
  const retry = async () => { if (!await reload()) throw new Error('read_refused'); };
  return { ...state, data: state.scope === scope ? state.data : null, loading: state.scope !== scope || state.loading, error: state.scope === scope ? state.error : null, reload, retry, setError };
}
export function MarketingReadFeedback({ reads }: { reads: Array<Pick<ReturnType<typeof useMarketingRead>, 'data' | 'loading' | 'denied' | 'error' | 'attempt' | 'retry' | 'setError'>> }) {
  const denied = reads.find((read) => read.denied), failed = reads.find((read) => read.error);
  if (denied) return <NoAccessState />;
  return <>{failed && <FailureBanner message={failed.error!} attempt={failed.attempt} onRetry={failed.retry} onClose={() => failed.setError(null)} />}
    {reads.some((read) => read.loading && read.data == null) && <LoadingShapes variant="cards" />}</>;
}

interface Action { work: () => Promise<unknown>; done?: string; disabled?: boolean; render: number }
/** Bound retries resolve the latest render's command; never replay a captured form or a vanished action. */
export function useMarketingAction(legacyToast = false) {
  const ar = useAppStore((state) => state.language) === 'ar', addToast = useAppStore((state) => state.addToast), fence = useMarketingFence();
  const lock = useRef(false), render = useRef(0); render.current += 1;
  const actions = useRef(new Map<string, Action>());
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<{ key?: string; attempt: number } | null>(null);
  const [saved, setSaved] = useState<{ id: number; message: string; key?: string } | null>(null);
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(null), 2000); return () => clearTimeout(timer); }, [saved]);
  const run = async (work: () => Promise<unknown>, done?: string, key?: string): Promise<boolean> => {
    if (lock.current || !fence.current()) return false;
    lock.current = true; setBusy(true); setSaved(null);
    try {
      await work(); if (!fence.current()) return false;
      setFailure(null);
      if (done) { if (legacyToast) addToast(done, 'success'); else setSaved((old) => ({ id: (old?.id ?? 0) + 1, message: done, key })); }
      return true;
    } catch (reason) {
      if (fence.current() && !(reason instanceof StaleMarketingActor)) {
        setFailure((old) => ({ key, attempt: (old?.attempt ?? 0) + 1 }));
        if (legacyToast) addToast(marketingSafeError(reason, ar), 'error');
      }
      return false;
    } finally { lock.current = false; if (fence.current()) setBusy(false); }
  };
  const bind = (key: string, work: () => Promise<unknown>, done?: string, disabled = false) => {
    actions.current.set(key, { work, done, disabled, render: render.current });
    return () => { if (!disabled) return run(work, done, key); return Promise.resolve(false); };
  };
  const retry = failure?.key ? async () => {
    const current = actions.current.get(failure!.key!);
    if (!current || current.render !== render.current || current.disabled || !await run(current.work, current.done, failure!.key)) throw new Error('action_refused');
  } : undefined;
  const feedback = failure ? <FailureBanner message={marketingFailure(ar, true)} attempt={failure.attempt} onRetry={retry} onClose={() => setFailure(null)} /> : null;
  const notice = saved ? <StatusChip tone="success">{saved.message}</StatusChip> : null;
  const resultFor = (key: string): 'saved' | undefined => saved?.key === key ? 'saved' : undefined;
  return { busy, run, bind, feedback, notice, resultFor };
}

/** Settings keep the latest choice through refusal. Acknowledged groups are excluded from a later retry. */
export function useMarketingSettings<T extends object>(key: string, initial: T | null, empty: T, canEdit: boolean, clean: (value: unknown) => T,
  save: (patch: Partial<T>, acknowledge: (keys: Array<keyof T>) => void) => Promise<void>) {
  const fence = useMarketingFence(), action = useMarketingAction();
  const scope = JSON.stringify([fence.actor, key, JSON.stringify(initial)]);
  const baseline = useRef({ scope, value: initial ?? empty });
  if (baseline.current.scope !== scope) baseline.current = { scope, value: initial ?? empty };
  const version = JSON.stringify(baseline.current.value);
  const [draft, setDraft, clearDraft] = useMarketingDraft(key, baseline.current.value, { ready: initial !== null, canEdit, version, clean });
  const safeDraft = clean(draft);
  const current = useRef({ draft: safeDraft, save, clean, canEdit, scope }); current.current = { draft: safeDraft, save, clean, canEdit, scope };
  const running = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [, refresh] = useState(0);
  const difference = (value: T): Partial<T> => Object.fromEntries(Object.keys(value).filter((key) => JSON.stringify(value[key as keyof T]) !== JSON.stringify(baseline.current.value[key as keyof T])).map((key) => [key, value[key as keyof T]])) as Partial<T>;
  const pending = Object.keys(difference(safeDraft)).length > 0;
  const partiallySaved = pending && JSON.stringify(baseline.current.value) !== JSON.stringify(initial ?? empty);
  const flush = action.bind('save-settings', async () => {
    if (!fence.current() || !current.current.canEdit || current.current.scope !== scope) throw new Error('settings_actor_changed');
    const snapshot = current.current.draft, patch = difference(snapshot);
    if (!Object.keys(patch).length) return;
    running.current = true;
    try {
      await current.current.save(patch, (keys) => {
        if (!fence.current() || current.current.scope !== scope) return;
        baseline.current.value = { ...baseline.current.value, ...Object.fromEntries(keys.map((key) => [key, snapshot[key]])) };
        if (!Object.keys(difference(current.current.draft)).length) clearDraft(current.current.draft);
        else {
          // Our own ACK advances the server baseline. Persist only unfinished editable choices
          // against that exact baseline, so reopening retains them without weakening conflicts.
          writeDraft(draftStorageKey(fence.actor, key), current.current.clean(current.current.draft), JSON.stringify(baseline.current.value));
        }
        refresh((value) => value + 1);
      });
    } finally { running.current = false; }
  }, useAppStore((state) => state.language) === 'ar' ? 'تم الحفظ.' : 'Saved.', action.busy || !pending || !canEdit || initial === null);
  const latestFlush = useRef(flush); latestFlush.current = flush;
  const change = (patch: Partial<T>) => {
    if (!fence.current() || running.current || !current.current.canEdit || initial === null) return;
    const next = current.current.clean({ ...current.current.draft, ...patch });
    current.current.draft = next; setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; if (fence.current()) void latestFlush.current(); }, 600);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { ...action, draft: safeDraft, change, pending, partiallySaved, save: flush };
}
