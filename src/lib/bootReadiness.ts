// ─────────────────────────────────────────────────────────────────
// Boot readiness — wait for models that land after the first paint.
//
// `initialized` means the main wave is in the store. Some models land a
// moment later: the second boot wave (units and the archived modules) and,
// with the device record cache switched on, the models loaded after the first
// paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES: client options) — read from
// this device once the opened page has drawn, or from the network right
// after `initialized`. Until a model lands its id is in `bootPendingModelIds`
// and `records[id]` is missing or incomplete (realtime may have added a few
// rows).
//
// Anything that WRITES because of what such a model's rows hold ("create this
// option unless the client already has it", "make this the only main option")
// or shows a value derived from them must wait instead of treating the
// missing rows as "none":
//   if (!(await whenModelsReady(['client_property_options']))) return error;
//   const pending = useModelsPending(['client_property_options']);  // show loading
// ─────────────────────────────────────────────────────────────────

import { useAppStore } from '@/stores/appStore';
import type { AppState } from '@/types';

/** How long an action waits for a late model before giving up (the boot is
 *  then broken anyway; the caller reports an error rather than guessing). */
const READY_TIMEOUT_MS = 60_000;

type ReadinessState = Pick<AppState, 'initialized' | 'models' | 'bootPendingModelIds'>;

function idsOf(state: Pick<AppState, 'models'>, names: readonly string[]): string[] {
  const out: string[] = [];
  for (const m of state.models) if (names.includes(m.name)) out.push(m.id);
  return out;
}

function pendingIdsIn(state: ReadinessState, ids: readonly string[]): boolean {
  if (!state.initialized) return true;
  if (state.bootPendingModelIds.length === 0) return false;
  for (const id of ids) if (state.bootPendingModelIds.includes(id)) return true;
  return false;
}

function pendingIn(state: ReadinessState, names: readonly string[]): boolean {
  if (!state.initialized) return true;
  if (state.bootPendingModelIds.length === 0) return false;
  return pendingIdsIn(state, idsOf(state, names));
}

/** True while any of the named models has not landed in the store yet. */
export function modelsPending(names: readonly string[]): boolean {
  return pendingIn(useAppStore.getState(), names);
}

/** True while any of these model ids has not landed in the store yet. */
export function modelIdsPending(ids: readonly string[]): boolean {
  return pendingIdsIn(useAppStore.getState(), ids);
}

function waitUntil(isPending: (s: ReadinessState) => boolean, label: string, timeoutMs: number): Promise<boolean> {
  if (!isPending(useAppStore.getState())) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      unsubscribe();
      clearTimeout(timer);
      resolve(ok);
    };
    const unsubscribe = useAppStore.subscribe((state) => {
      if (!isPending(state)) finish(true);
    });
    const timer = setTimeout(() => {
      console.error(`[bootReadiness] ${label} still not loaded after ${Math.round(timeoutMs / 1000)} s`);
      finish(false);
    }, timeoutMs);
    // It may have landed between the first check and the subscription.
    if (!isPending(useAppStore.getState())) finish(true);
  });
}

/**
 * Resolves true once the store is initialized and none of the named models is
 * still loading; false if that has not happened within a minute (logged).
 */
export function whenModelsReady(names: readonly string[], timeoutMs = READY_TIMEOUT_MS): Promise<boolean> {
  return waitUntil((s) => pendingIn(s, names), names.join(', '), timeoutMs);
}

/** `whenModelsReady` by model id (generic screens that know the id). */
export function whenModelIdsReady(ids: readonly string[], timeoutMs = READY_TIMEOUT_MS): Promise<boolean> {
  return waitUntil((s) => pendingIdsIn(s, ids), ids.join(', '), timeoutMs);
}

/** True while any of these ids is still landing after boot (listed in
 *  `bootPendingModelIds`) — WITHOUT waiting for `initialized`: for the save
 *  path, which may run before boot ends and must keep doing so. */
export function modelIdsLanding(ids: readonly string[]): boolean {
  const s = useAppStore.getState();
  if (s.bootPendingModelIds.length === 0) return false;
  return ids.some((id) => s.bootPendingModelIds.includes(id));
}

/** Waits until none of these ids is still landing (`modelIdsLanding`); false
 *  (logged) if that takes over a minute. */
export function whenModelIdsLanded(ids: readonly string[], timeoutMs = READY_TIMEOUT_MS): Promise<boolean> {
  return waitUntil(
    (s) => s.bootPendingModelIds.length > 0 && ids.some((id) => s.bootPendingModelIds.includes(id)),
    ids.join(', '),
    timeoutMs,
  );
}

/** React hook: true while any of the named models has not landed yet. */
export function useModelsPending(names: readonly string[]): boolean {
  return useAppStore((s) => pendingIn(s, names));
}

/** React hook: `useModelsPending` by model id. Null/empty ids → false. */
export function useModelIdsPending(ids: readonly (string | null | undefined)[]): boolean {
  const clean = ids.filter((id): id is string => !!id);
  return useAppStore((s) => clean.length > 0 && pendingIdsIn(s, clean));
}
