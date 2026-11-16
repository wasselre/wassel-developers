/**
 * Rules for the device's queue of unsaved writes (appStore's `wassell_pending_sync`) and for what a
 * person is told when a save fails. Pure functions, so they are tested without a store.
 *
 * - A write is queued only when trying again later can succeed: the network, a server error (5xx),
 *   a timeout (408), too many requests (429), a dropped connection or a busy database. A refusal
 *   (401/403, permission 42501, a rule or a constraint 23xxx/22xxx, row security, a guard's P0001 /
 *   WS4xx) is never queued: it would fail the same way on every replay, and later under whoever signs
 *   in next on this device.
 * - Every queued write carries the auth uid of the person who made it. Only that person's writes are
 *   replayed (and count as their unsaved rows); another person's stay untouched until they sign in,
 *   and a person's own are cleared when they sign out or someone else signs in.
 * - The person is told in plain words what did not save and what to do, never the database's text.
 */

import { arabicCount, CHANGES } from '@/lib/arabicCount';

export interface WriteError {
  code?: string | null;
  status?: number | null;
  message?: string | null;
}

export type WriteFailure = 'transient' | 'refused';

const TRANSIENT_CODES = new Set(['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', '40001', '40P01', '57014', '55P03']);
const TRANSIENT_CLASSES = ['08', '53', '57P'];

/** Whether a failed write may succeed if tried again later (queue it) or never will (tell the person). */
export function classifyWriteFailure(error: unknown, status?: number | null): WriteFailure {
  // A thrown error (fetch failed, offline, aborted) carries no answer from the server.
  if (error === null || error === undefined) return 'transient';
  if (error instanceof Error && !(error as { code?: unknown }).code) return 'transient';
  const e = error as WriteError;
  const http = status ?? e.status ?? null;
  const code = (e.code ?? '').toString();
  if (http === 401 || http === 403) return 'refused';
  if (code && TRANSIENT_CODES.has(code)) return 'transient';
  if (code && TRANSIENT_CLASSES.some((c) => code.startsWith(c))) return 'transient';
  if (code) return 'refused';
  if (http === 408 || http === 429 || (http !== null && http >= 500) || http === 0) return 'transient';
  if (http !== null && http >= 400) return 'refused';
  // No code and no status: the request never got an answer.
  return 'transient';
}

/** What to tell the person about a save that did not land. `queued`: it will be retried by itself. */
export function writeFailureMessage(error: unknown, queued: boolean, ar: boolean, status?: number | null): string {
  if (queued) {
    return ar
      ? 'تعذّر الوصول إلى الخادم، ولم يُحفظ التغيير بعد. سيُحفظ تلقائياً عند عودة الاتصال على هذا الجهاز.'
      : 'The server could not be reached, so the change is not saved yet. It will be saved automatically once this device is back online.';
  }
  const e = (error ?? {}) as WriteError;
  const http = status ?? e.status ?? null;
  const code = (e.code ?? '').toString();
  if (code === 'WS409' || code === '40001') {
    return ar
      ? 'عدّل شخص آخر هذا السجل للتو، فلم يُحفظ تغييرك. أعد تحميل الصفحة لترى تعديله ثم احفظ تغييرك مرة أخرى.'
      : 'Someone else changed this record just now, so your change was not saved. Reload the page to see their change, then save yours again.';
  }
  if (code === 'LOADING') {
    return ar ? 'ما زالت بعض البيانات تُحمَّل، فلم يُحفظ التغيير. انتظر لحظة ثم أعد المحاولة.' : 'Some data is still loading, so the change was not saved. Wait a moment, then try again.';
  }
  if (http === 401 || code === 'PGRST301' || code === 'PGRST302') {
    return ar ? 'انتهت جلستك فلم يُحفظ التغيير. سجّل الدخول مرة أخرى ثم أعد المحاولة.' : 'Your session ended, so the change was not saved. Sign in again, then try once more.';
  }
  if (http === 403 || code === '42501' || code === 'RLS') {
    return ar
      ? 'لم يُحفظ التغيير لأن صلاحياتك لا تسمح بهذا الإجراء. اطلب من مدير النظام منحك الصلاحية إن كنت تحتاجها.'
      : 'The change was not saved because your permissions do not allow this action. Ask your administrator for the permission if you need it.';
  }
  if (code === '23505') {
    return ar ? 'لم يُحفظ التغيير لأن سجلاً مطابقاً موجود مسبقاً. ابحث عنه وعدّله بدلاً من إضافة سجل جديد.' : 'The change was not saved because a matching record already exists. Find it and edit it instead of adding a new one.';
  }
  if (code.startsWith('23') || code.startsWith('22')) {
    return ar ? 'لم يُحفظ التغيير لأن بعض البيانات ناقصة أو غير صحيحة. راجع الحقول ثم أعد المحاولة.' : 'The change was not saved because some details are missing or not valid. Check the fields, then try again.';
  }
  return ar
    ? 'رفض الخادم حفظ هذا التغيير. أعد تحميل الصفحة وحاول مرة أخرى، وإن تكرر ذلك فأبلغ مدير النظام.'
    : 'The server refused to save this change. Reload the page and try again; if it happens again, tell your administrator.';
}

/**
 * What to tell the person when ending, reopening or labelling a conversation was refused (app_chat_set_status).
 * Names the missing permission and where it is given, instead of the database's text.
 */
export function chatStatusRefusalMessage(error: unknown, patch: { status?: string; labels?: string[] }, ar: boolean): string {
  const e = (error ?? {}) as WriteError;
  const text = (e.message ?? '').toString();
  const code = (e.code ?? '').toString();
  if (code === '42501' && text.includes('conversations.close')) {
    return ar
      ? 'لم يُحفظ: لا تملك صلاحية «إنهاء محادثة واتساب أو إعادة فتحها». يمنحها مدير النظام من الإعدادات ← مساحات العمل ← المبيعات ← الأدوار.'
      : 'Not saved: you do not have the «End or reopen a WhatsApp conversation» permission. Your administrator grants it in Settings → Workspaces → Sales → Roles.';
  }
  if (code === '42501' && text.includes('conversations.tag')) {
    return ar
      ? 'لم تُحفظ الوسوم: لا تملك صلاحية «وضع الوسوم على محادثات واتساب». يمنحها مدير النظام من الإعدادات ← مساحات العمل ← المبيعات ← الأدوار.'
      : 'Labels not saved: you do not have the «Tag WhatsApp conversations» permission. Your administrator grants it in Settings → Workspaces → Sales → Roles.';
  }
  if (code === '42501' && /not available to you/i.test(text)) {
    return ar
      ? 'لم يُحفظ: هذه المحادثة لم تعد ضمن المحادثات التي تراها. أعد تحميل الصفحة.'
      : 'Not saved: this conversation is no longer among the ones you can see. Reload the page.';
  }
  if (patch.status) {
    const fallback = writeFailureMessage(error, false, ar);
    return ar ? `لم تتغير حالة المحادثة. ${fallback}` : `The conversation's status did not change. ${fallback}`;
  }
  return writeFailureMessage(error, false, ar);
}

/** What to tell the person when part of the app could not be loaded. */
export function loadFailureMessage(ar: boolean): string {
  return ar
    ? 'تعذّر تحميل بعض البيانات من الخادم. أعد تحميل الصفحة، وإن تكرر ذلك فأبلغ مدير النظام.'
    : 'Some data could not be loaded from the server. Reload the page; if it happens again, tell your administrator.';
}

/** The queued writes replay dropped because the server refused them or they kept failing. */
export function droppedWritesMessage(count: number, ar: boolean): string {
  return ar
    ? `${arabicCount(count, CHANGES)} على هذا الجهاز لم ${count === 1 ? 'يُحفظ' : 'تُحفظ'}، لأن الخادم رفضها أو تكرر فشلها. أعد إدخالها، وإن رُفضت مرة أخرى فأبلغ مدير النظام.`
    : `${count} ${count === 1 ? 'change' : 'changes'} waiting on this device could not be saved: the server refused them or they kept failing. Enter them again; if they are refused again, tell your administrator.`;
}

export interface QueuedWrite {
  /** Auth uid of the person who made the write. */
  uid?: string | null;
  table: string;
  row?: object;
  rowId?: string;
}

const rowIdOf = (w: QueuedWrite): string | undefined => (w.row as { id?: string } | undefined)?.id ?? w.rowId;

/** The signed-in person's own queued writes; nobody's when no one is signed in. */
export function ownWrites<T extends QueuedWrite>(queue: T[], uid: string | null | undefined): T[] {
  if (!uid) return [];
  return queue.filter((w) => w.uid === uid);
}

/** The queue without this person's writes (sign-out, or someone else signing in). */
export function withoutWritesOf<T extends QueuedWrite>(queue: T[], uid: string | null | undefined): T[] {
  if (!uid) return queue;
  return queue.filter((w) => w.uid !== uid);
}

/** Index of an already-queued write of the same row by the same person, or -1. */
export function sameRowIndex<T extends QueuedWrite>(queue: T[], entry: QueuedWrite): number {
  const id = rowIdOf(entry);
  if (typeof id !== 'string') return -1;
  return queue.findIndex((w) => w.uid === entry.uid && w.table === entry.table && rowIdOf(w) === id);
}
