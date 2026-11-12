import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChoiceButtons, type ChoiceButtonsProps } from '@/components/ui/standard/ChoiceButtons';
import type { SaveResult } from '@/types';
import { refusalCode, saveConflictText } from '@/lib/parties/errors';
import { whenText } from './OverviewTab';
import type { StandardLanguage } from '@/components/ui/standard/language';
import './clientTabs.css';

/**
 * Shared parts for the client page's tabs on the design standard (SPEC B4.1 cards, W3 results, W4 failures). The tabs
 * also render inside the chat's client-options pop-up, where ClientDetailPage.css is not loaded, so they carry their
 * own styles (clientTabs.css) on the standard's tokens.
 */

export function TabCard({ id, title, titleId, actions, children, className = '' }: {
  id?: string;
  title: ReactNode;
  titleId: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`client-tab__card ${className}`.trim()} aria-labelledby={titleId}>
      <div className="client-tab__card-head">
        <h2 id={titleId} className="client-tab__card-title">{title}</h2>
        {actions && <div className="client-tab__card-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** One line under a card head that says what happened (W3) or what went wrong (W4). Never a toast (wave 2 lesson 6). */
export type ResultLine = { tone: 'done' | 'failed'; text: string; at: number } | null;

export function useResultLine() {
  const [line, setLine] = useState<ResultLine>(null);
  const say = useCallback((text: string, tone: 'done' | 'failed' = 'done') => setLine({ text, tone, at: Date.now() }), []);
  const clear = useCallback(() => setLine(null), []);
  return { line, say, clear };
}

export function ResultNote({ line, onClose, closeLabel }: { line: ResultLine; onClose: () => void; closeLabel: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // C3: a failure is brought into view where the person is working; focus is never moved (lesson 1).
    if (line?.tone === 'failed') ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [line]);
  if (!line) return null;
  return (
    <p ref={ref} key={line.at} className={`client-tab__result client-tab__result--${line.tone}`} role={line.tone === 'failed' ? 'alert' : 'status'}>
      <span>{line.text}</span>
      <button type="button" className="client-tab__result-close" onClick={onClose}>{closeLabel}</button>
    </p>
  );
}

/**
 * Words for a failed request (wave 2 lesson 3): only a real network failure says the connection failed; a coded refusal
 * is said in plain words when known; anything else says the server refused and nothing was saved. Never raw text (W5).
 */
export function requestFailureText(error: unknown, isAr: boolean, mode: 'save' | 'load' = 'save', known: Record<string, [string, string]> = {}): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed|network request failed/i.test(raw)) {
    if (mode === 'load') return isAr ? 'تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.' : 'Could not reach the server. Check the connection and try again.';
    return isAr ? 'تعذّر الاتصال بالخادم، ولم يُحفظ شيء. تحقق من الاتصال ثم أعد المحاولة.' : 'Could not reach the server, so nothing was saved. Check the connection and try again.';
  }
  const code = refusalCode(error instanceof Error ? error : new Error(raw));
  const words = code ? known[code] : undefined;
  if (words) return words[isAr ? 0 : 1];
  if (mode === 'load') return isAr ? 'رفض الخادم القراءة. أعد المحاولة، وإن تكرر فاطلب المساعدة من مسؤول النظام.' : 'The server refused to read this. Try again; if it keeps happening, ask your administrator.';
  return isAr ? 'رفض الخادم الطلب، ولم يُحفظ شيء.' : 'The server refused the request, so nothing was saved.';
}

/** A save that came back from the store's versioned path, in words (the store's own refusal text). */
export function saveResultFailure(result: { status?: string; reason?: string; conflict?: Extract<SaveResult, { status: 'conflict' }> }, isAr: boolean): string {
  if (result.conflict) return saveConflictText(result.conflict, isAr);
  if (result.reason && /still loading|loading/i.test(result.reason)) {
    return isAr ? 'ما زالت الخيارات تُحمَّل، ولم يُحفظ شيء. أعد المحاولة بعد لحظة.' : 'The options are still loading, so nothing was saved. Try again in a moment.';
  }
  return isAr ? 'رفض النظام الحفظ، ولم يُحفظ شيء.' : 'The system refused the save, so nothing was saved.';
}

/** B6.8 / B6.3 dates for these tabs, from the overview's helper (Riyadh calendar days). */
export function when(iso: string | null | undefined, language: StandardLanguage): string | null {
  return whenText(iso, language);
}

/** Numbers people type (lesson 5): Arabic-Indic digits, «٫» and thousands separators are accepted. */
export function typedNumber(raw: string): number | null {
  const latin = raw
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '')
    .trim();
  if (!latin) return null;
  const value = Number(latin);
  return Number.isFinite(value) ? value : null;
}

/** ChoiceButtons with its group label visible above it (P7.7, UI-3); ChoiceButtons alone names the group for screen readers only. */
export function LabelledChoice(props: ChoiceButtonsProps) {
  return (
    <div className="client-tab__choice">
      <p className="client-tab__field-label" aria-hidden="true">{props.label}</p>
      <ChoiceButtons {...props} />
    </div>
  );
}
