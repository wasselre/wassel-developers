import type { AppRecord } from '@/types';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { mergeRecordBatch } from '@/lib/realtime/mergeHandlers';
import { unitRecordTitle } from './unitTitle';
import { commercialStatus } from '@/lib/inventory/commercial';

/** Longer than this and the save goes on as if nothing was asked: a slow connection never blocks an appointment. */
const READ_LIMIT_MS = 3_000;
type ReadUnits = (ids: string[], signal: AbortSignal) => Promise<AppRecord[]>;

const readFromDatabase: ReadUnits = async (ids, signal) => {
  if (!supabase) return [];
  const { data, error } = await supabase.from('records').select('*').in('id', ids).abortSignal(signal);
  if (error) throw new Error(error.message);
  return (data ?? []) as AppRecord[];
};
let readUnits = readFromDatabase;

/** The preview and the tests answer for the database. */
export function installUnitReadPreview(read: ReadUnits | null) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  readUnits = read ?? readFromDatabase;
}

/**
 * Which of these units are sold, asked of the database just before a save: the news of a sale can be lost while the
 * window stays open (Sales review, 13 Dec 2026). What it reads goes into the open lists too. When it can't be read, or
 * not in time, the answer is «none» and the save goes on as before.
 */
export async function unitsSoldNow(ids: string[]): Promise<Array<{ id: string; label: string }>> {
  if (!ids.length) return [];
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rows = await Promise.race([
      readUnits(ids, stop.signal),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { stop.abort(); reject(new Error('no answer in time')); }, READ_LIMIT_MS); }),
    ]);
    const sold = rows.filter((row) => ids.includes(row.id) && commercialStatus(row) === 'sold');
    if (sold.length) mergeRecordBatch(sold.map((row) => ({ event: 'UPDATE' as const, row })), useAppStore.setState as Parameters<typeof mergeRecordBatch>[1]);
    const { records, language } = useAppStore.getState();
    return sold.map((row) => ({ id: row.id, label: unitRecordTitle(records[row.model_id], row, language === 'ar') }));
  } catch (error) {
    console.warn('[units] status not read before saving:', error instanceof Error ? error.message : error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}
