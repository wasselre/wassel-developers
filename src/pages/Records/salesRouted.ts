/**
 * Deleting records honestly (DG-RV-2, DG-BW-3), shared by the records list and the record page.
 *
 * - A follow-up that sales routing assigned has a row in the allocation record (app_sales_allocations), which refuses
 *   its delete (ON DELETE RESTRICT). That record is not readable in the browser; routing writes allocation_day and
 *   routing_reason on the follow-up itself, so those mark it, and «حذف» is held with its reason.
 * - The store's delete (appStore deleteRecord) removes the row at once and treats a delete the row rules turned into
 *   nothing as done. Until that changes there, the screens read the row back from the server after a delete: if it is
 *   still there, they bring it back and say so in view.
 */
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';

export function salesRouted(model: { name: string }, record: AppRecord): boolean {
  if (model.name !== 'followups') return false;
  const data = record.data ?? {};
  return Boolean(data.allocation_day) || Boolean(data.routing_reason);
}

export const DELETE_TEXT = {
  ar: {
    routed: 'لا تُحذف: وزّعها نظام المبيعات. غيّر حالتها إلى «ملغاة» بدلاً من الحذف.',
    bulkRouted: 'بين المحدد متابعات وزّعها نظام المبيعات ولا تُحذف؛ ألغِ تحديدها أو غيّر حالتها إلى «ملغاة».',
    notDeleted: 'لم يُحذف السجل: لا تملك صلاحية حذفه، أو أن السجل مرتبط بغيره.',
  },
  en: {
    routed: 'Cannot be deleted: sales routing assigned it. Set its status to Cancelled instead.',
    bulkRouted: 'The selection includes follow-ups sales routing assigned, which cannot be deleted; unselect them or set them to Cancelled.',
    notDeleted: 'The record was not deleted: you may not delete it, or other records depend on it.',
  },
} as const;

/** Whether the record is still on the server; null when that cannot be read (no answer means no claim either way). */
type StillThere = (recordId: string) => Promise<boolean | null>;

let previewStillThere: StillThere | null = null;
/** Previews answer the read-back in the page (never the network). */
export function installDeleteReadBackPreview(fn: StillThere) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewStillThere = fn;
}

const stillThere: StillThere = async (recordId) => {
  if (previewStillThere) return previewStillThere(recordId);
  if (!supabase) return null;
  const { data, error } = await supabase.from('records').select('id').eq('id', recordId).maybeSingle();
  if (error) return null;
  return Boolean(data);
};

/** How long after the delete the server is asked, and how often: the store's delete runs a moment after it returns. */
const READ_BACK_AFTER_MS = [1500, 3500];

/**
 * Deletes through the store, then reads the row back. Resolves true when it is gone (or the server cannot be asked),
 * false when it is still there; the row is then put back in the list: reloaded from the server, or the copy from
 * before the delete if that reload brings nothing.
 */
export async function deleteAndConfirm(modelId: string, record: AppRecord): Promise<boolean> {
  const store = useAppStore.getState();
  store.deleteRecord(modelId, record.id);
  let present: boolean | null = null;
  for (const wait of READ_BACK_AFTER_MS) {
    await new Promise((resolve) => { setTimeout(resolve, wait); });
    present = await stillThere(record.id).catch(() => null);
    if (present === false) return true;
  }
  if (!present) return true;
  await useAppStore.getState().refreshRecordById?.(record.id);
  const back = (useAppStore.getState().records[modelId] ?? []).some((r) => r.id === record.id);
  if (!back) {
    useAppStore.setState((state) => ({ records: { ...state.records, [modelId]: [...(state.records[modelId] ?? []), record] } }));
  }
  return false;
}
