import { useSyncExternalStore } from 'react';
import { accessRpc } from '@/lib/access/client';
import {
  getModuleSnapshot,
  getModuleState,
  moduleOn,
  setModuleLoading,
  setModuleState,
  subscribeModuleState,
} from './state';
import type { ModuleRow } from './state';

let generation = 0;
let request: Promise<void> | null = null;

export async function loadModules(force = false): Promise<void> {
  if (request) return request;
  if (!force && getModuleState() !== null) return;
  const ticket = generation;
  setModuleLoading(true);
  const pending = accessRpc<ModuleRow[]>('app_modules_me')
    .then((rows) => {
      if (ticket === generation) setModuleState(Array.isArray(rows) ? rows : null);
    })
    .catch(() => {
      // Cosmetic gates keep the last answer (or stay open) when this read fails.
    })
    .finally(() => {
      if (ticket === generation) setModuleLoading(false);
      if (request === pending) request = null;
    });
  request = pending;
  return pending;
}

export function resetModules(): void {
  generation += 1;
  request = null;
  setModuleState(null);
  setModuleLoading(false);
}

export function useModules(): { modules: ModuleRow[] | null; on: (key: string) => boolean; loading: boolean } {
  const snapshot = useSyncExternalStore(subscribeModuleState, getModuleSnapshot, getModuleSnapshot);
  return { modules: snapshot.rows, on: moduleOn, loading: snapshot.loading };
}
