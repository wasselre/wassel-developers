import { useEffect, useRef, useState, type SetStateAction } from 'react';
import { useAppStore } from '@/stores/appStore';
import { draftStorageKey, readDraft, removeDraft, writeDraft } from '@/components/ui/standard/drafts';
interface Options<T> {
  ready: boolean; canEdit: boolean; version: string; clean: (value: unknown) => T;
  serialize?: (value: T) => unknown; authorize: () => boolean;
}
/** Actor/company/record/version-scoped local recovery. Restoring never invokes a business API. */
export function useScopedDraft<T>(key: string, initial: T, options: Options<T>) {
  const actor = useAppStore((state) => state.authUid), storageKey = draftStorageKey(actor, key), scope = JSON.stringify([storageKey, options.version, options.ready, options.canEdit]);
  const fresh = () => { const stored = actor && options.ready && options.canEdit && options.authorize() ? readDraft<unknown>(storageKey, options.version) : null; return { scope, value: stored ? options.clean(stored.value) : initial, changed: false }; };
  const [state, setState] = useState(fresh);
  if (state.scope !== scope) setState(fresh());
  const latest = useRef({ actor, storageKey, scope, options, state }); latest.current = { actor, storageKey, scope, options, state };
  const flush = () => {
    const current = latest.current;
    if (!current.actor || useAppStore.getState().authUid !== current.actor || !current.options.ready || !current.options.canEdit || !current.options.authorize() || !current.state.changed || current.state.scope !== current.scope) return;
    writeDraft(current.storageKey, current.options.serialize ? current.options.serialize(current.state.value) : current.options.clean(current.state.value), current.options.version);
  };
  useEffect(() => { if (!state.changed || state.scope !== scope) return; const timer = setTimeout(flush, 1000); return () => clearTimeout(timer); }, [scope, state]);
  useEffect(() => () => { flush(); }, []);
  const set = (next: SetStateAction<T>) => {
    const current = latest.current;
    if (!actor || useAppStore.getState().authUid !== actor || current.scope !== scope || !current.options.ready || !current.options.canEdit || !current.options.authorize()) return;
    setState((old) => { const value = current.options.clean(typeof next === 'function' ? (next as (value: T) => T)(old.value) : next); return JSON.stringify(value) === JSON.stringify(old.value) ? old : { scope, value, changed: true }; });
  };
  const clear = (acknowledged: T = latest.current.state.value, resetTo: T = initial) => {
    if (!actor || useAppStore.getState().authUid !== actor) return;
    const payload = options.serialize ? options.serialize(acknowledged) : options.clean(acknowledged), stored = readDraft<unknown>(storageKey, null);
    if (stored?.baseVersion === options.version && JSON.stringify(stored.value) === JSON.stringify(payload)) removeDraft(storageKey);
    if (latest.current.scope === scope) setState({ scope, value: options.clean(resetTo), changed: false });
  };
  return [state.value, set, clear, flush] as const;
}
