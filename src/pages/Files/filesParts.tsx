import { useCallback, useEffect, useRef, useState } from 'react';
import { refusalCode } from '@/lib/parties/errors';
import './filesStandard.css';

/**
 * Shared parts for the Files screens on the design standard: a result line said in place (W3, never a toast over the
 * phone's bottom bar) and failure words that tell a refusal from a network failure (wave 2 lesson 3).
 */
export type FilesResult = { tone: 'done' | 'failed'; text: string; at: number } | null;

export function useFilesResult() {
  const [line, setLine] = useState<FilesResult>(null);
  const say = useCallback((text: string, tone: 'done' | 'failed' = 'done') => setLine({ text, tone, at: Date.now() }), []);
  const clear = useCallback(() => setLine(null), []);
  return { line, say, clear };
}

export function FilesResultNote({ line, onClose, closeLabel }: { line: FilesResult; onClose: () => void; closeLabel: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (line?.tone === 'failed') ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [line]);
  if (!line) return null;
  return (
    <p ref={ref} key={line.at} className={`files-std__result files-std__result--${line.tone}`} role={line.tone === 'failed' ? 'alert' : 'status'}>
      <span>{line.text}</span>
      <button type="button" className="files-std__result-close" onClick={onClose}>{closeLabel}</button>
    </p>
  );
}

/** A failed read or write in plain words: only a real network failure speaks of the connection; never raw text (W5). */
export function filesFailureText(error: unknown, isAr: boolean, mode: 'load' | 'save' = 'load'): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed|network request failed/i.test(raw)) {
    return isAr ? 'تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.' : 'Could not reach the server. Check the connection and try again.';
  }
  const code = refusalCode(error instanceof Error ? error : new Error(raw));
  if (code === 'not_allowed' || code === 'forbidden' || /permission|not allowed|denied/i.test(raw)) {
    return isAr ? 'رفض الخادم الطلب لأنك لا تملك الصلاحية. يمنحها مسؤول مساحة العمل من الأدوار.' : 'The server refused because you do not have the permission. A workspace manager grants it in roles.';
  }
  if (mode === 'save') return isAr ? 'رفض الخادم الطلب، ولم يُحفظ شيء.' : 'The server refused the request, so nothing was saved.';
  return isAr ? 'رفض الخادم القراءة. أعد المحاولة، وإن تكرر فاطلب المساعدة من مسؤول النظام.' : 'The server refused to read this. Try again; if it keeps happening, ask your administrator.';
}
