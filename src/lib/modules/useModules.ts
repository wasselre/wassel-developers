import { useSyncExternalStore } from 'react';
import { accessRpc } from '@/lib/access/client';
import {
  getModuleSnapshot,
  getModuleState,
  moduleOn,
  setModuleLoading,
  setModuleSettled,
  setModuleState,
  subscribeModuleState,
} from './state';
import type { ModuleRow } from './state';

let generation = 0;
let request: Promise<void> | null = null;

export async function loadModules(force = false): Promise<void> {
  if (request) return request;
  if (!force && getModuleSnapshot().settled) return;
  const ticket = generation;
  let failed = false;
  setModuleLoading(true);
  const pending = accessRpc<ModuleRow[]>('app_modules_me')
    .then((rows) => {
      if (ticket !== generation) return;
      if (Array.isArray(rows)) setModuleState(rows);
      else {
        failed = true;
        setModuleState(null);
      }
    })
    .catch(() => {
      // Cosmetic gates keep the last answer (or stay open) when this read fails.
      failed = true;
    })
    .finally(() => {
      if (ticket === generation) setModuleSettled(true, failed);
      if (request === pending) request = null;
    });
  request = pending;
  return pending;
}

export function applyDeviceModules(rows: ModuleRow[] | null | undefined): void {
  if (!Array.isArray(rows) || getModuleState() !== null || getModuleSnapshot().settled) return;
  setModuleState(rows);
}

export function resetModules(): void {
  generation += 1;
  request = null;
  setModuleState(null);
  setModuleSettled(false);
}

export function useModules(): { modules: ModuleRow[] | null; on: (key: string) => boolean; loading: boolean; error: boolean } {
  const snapshot = useSyncExternalStore(subscribeModuleState, getModuleSnapshot, getModuleSnapshot);
  return {
    modules: snapshot.rows,
    on: moduleOn,
    loading: snapshot.loading || !snapshot.settled,
    error: snapshot.error,
  };
}
