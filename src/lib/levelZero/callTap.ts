/**
 * The Call-button tap (docs/level-zero.md, "Call-button tap"). Tapping Call on
 * a follow-up records the tap on the task through app_followup_call_tap
 * (assignee or managers only; the first tap is kept, every tap is listed,
 * server time) before the phone app opens: the new-lead and missed-call rules
 * measure from it. The tap is logged first and the dialler opens after the
 * request returns or a short timeout, whichever comes first, so a slow
 * network never blocks the call and a logged tap is never lost to navigation.
 */
import { supabase } from '@/lib/supabase';

export interface CallTapResult { logged: boolean; reason?: 'repeat' | 'task_closed' | 'limit'; call_started_at: string | null; taps: number }
type Rpc = (name: string, args: Record<string, unknown>) => unknown;

let previewRpc: Rpc | null = null;
/** Dev-only previews and tests replace the backend. */
export function installCallTapPreviewRpc(fn: Rpc | null) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}

/** Records one tap; throws when the backend refuses (not the assignee, unknown task). */
export async function logCallTap(taskId: string): Promise<CallTapResult> {
  if (previewRpc) return await previewRpc('app_followup_call_tap', { p_task: taskId }) as CallTapResult;
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc('app_followup_call_tap', { p_task: taskId });
  if (error) throw new Error(error.message);
  return data as CallTapResult;
}

export const CALL_TAP_WAIT_MS = 700;

/**
 * Logs the tap, then opens `href` (tel:) — after the request settles or
 * `waitMs`, whichever is first. Failures never block the call; they are
 * reported to `onError`. `open` is injectable for tests.
 */
export async function tapThenCall(taskId: string, href: string, opts: { waitMs?: number; open?: (href: string) => void; onError?: (e: unknown) => void } = {}): Promise<CallTapResult | null> {
  const open = opts.open ?? ((h: string) => { window.location.href = h; });
  let result: CallTapResult | null = null;
  const request = logCallTap(taskId).then((r) => { result = r; return r; }).catch((e) => { opts.onError?.(e); return null; });
  await Promise.race([request, new Promise((resolve) => setTimeout(resolve, opts.waitMs ?? CALL_TAP_WAIT_MS))]);
  open(href);
  return result;
}
