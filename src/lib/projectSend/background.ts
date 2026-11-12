/**
 * Project sends that keep going after the salesperson moves on. One press
 * starts the send here, outside the task page, so completing the task, opening
 * another page or the panel unmounting never cancels it; the result arrives as
 * a toast. A dropped connection is retried with the same reference, which the
 * server never sends twice (app_project_send_prepare replays it).
 */
import { useAppStore } from '@/stores/appStore';
import { lineDownSendError, restrictionSendError } from '@/lib/whatsappLine/labels';
import { projectSendApi, type ProjectSendApi, type SendResult } from './client';

type SendInput = Parameters<ProjectSendApi['send']>[0];
export interface BackgroundSend {
  /** The client, or `task:<id>` for a caller who is not a client yet. */
  reference: string; target: string; projectId: string; lang: 'ar' | 'en';
  state: 'sending' | 'sent' | 'partial' | 'failed'; message?: string;
}
export interface SendLabels { project: string; client: string; isAr: boolean }

const RETRIES = 2;
const RETRY_GAP_MS = 2500;

const sends = new Map<string, BackgroundSend>();
const listeners = new Set<() => void>();
let snapshot: BackgroundSend[] = [];

function publish(entry: BackgroundSend) {
  sends.set(entry.reference, entry);
  snapshot = [...sends.values()];
  listeners.forEach((fn) => fn());
}

export function subscribeSends(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export const allSends = (): BackgroundSend[] => snapshot;
export const sendTarget = (clientId: string | null, taskId: string | null) => clientId ?? `task:${taskId ?? ''}`;

/** A network failure (the request may not have arrived), not an answer from the server. */
const isNetworkError = (e: unknown) => e instanceof TypeError || (e instanceof Error && e.name === 'AbortError');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startProjectSend(input: SendInput, labels: SendLabels, api: ProjectSendApi = projectSendApi,
  toast: (message: string, type: 'success' | 'error' | 'info') => void = (m, t) => useAppStore.getState().addToast(m, t)): Promise<BackgroundSend> {
  const existing = sends.get(input.reference);
  if (existing?.state === 'sending') return Promise.resolve(existing);
  const t = (en: string, ar: string) => (labels.isAr ? ar : en);
  const base = { reference: input.reference, target: sendTarget(input.clientId, input.taskId), projectId: input.projectId, lang: input.lang };
  publish({ ...base, state: 'sending' });

  return (async () => {
    let entry: BackgroundSend;
    try {
      let result: SendResult | undefined;
      for (let attempt = 0; ; attempt++) {
        try { result = await api.send(input); break; }
        catch (e) { if (attempt >= RETRIES || !isNetworkError(e)) throw e; await sleep(RETRY_GAP_MS); }
      }
      const failed = (result.results ?? []).filter((x) => x.outcome === 'failed').length;
      const files = input.fileIds.length;
      entry = result.replayed
        ? { ...base, state: 'sent', message: t('Already sent — not sent again.', 'أُرسل من قبل — لم يُرسل مرة أخرى.') }
        : failed === 0
          ? { ...base, state: 'sent', message: t(`Sent: the message${files ? ` and ${files} file(s)` : ''}.`, `تم الإرسال: الرسالة${files ? ` و${files} ملف` : ''}.`) }
          : { ...base, state: 'partial', message: t(`Sent with ${failed} part(s) not delivered — check the chat before resending.`, `أُرسل وتعذّر إرسال ${failed} جزء — راجع المحادثة قبل إعادة الإرسال.`) };
    } catch (e) {
      entry = { ...base, state: 'failed', message: lineDownSendError(e, labels.isAr) ?? restrictionSendError(e, labels.isAr) ?? (e instanceof Error ? e.message : String(e)) };
    }
    publish(entry);
    const head = entry.state === 'failed'
      ? t(`${labels.project} was not sent to ${labels.client}: `, `لم يُرسل «${labels.project}» إلى ${labels.client}: `)
      : t(`${labels.project} → ${labels.client}. `, `«${labels.project}» ← ${labels.client}. `);
    toast(head + (entry.message ?? ''), entry.state === 'sent' ? 'success' : entry.state === 'partial' ? 'info' : 'error');
    return entry;
  })();
}
