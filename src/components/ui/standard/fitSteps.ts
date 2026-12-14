import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * How far a row gives way so that what must stay whole fits: step 0 is the full row, and each step gives way a little
 * more, for example a button showing its icon alone (`<Button compact>`). The row steps down one step at a time while
 * `overflows(row)` says it still does not fit, and never further than `steps`. It measures again from step 0 whenever
 * the row widens, its words change (`words`: whatever text the row shows, joined) or the fonts arrive, and again from
 * where it is when the row narrows. This is the rule PageTop's header row follows (UI-P13R8-3): the words give way
 * before anything is cut or goes to another line.
 */
export function useFitSteps<T extends HTMLElement>(
  row: RefObject<T>,
  steps: number,
  overflows: (row: T) => boolean,
  words: string,
): number {
  const [step, setStep] = useState(0);
  const [pass, setPass] = useState(0);
  const measuredWords = useRef(words);
  const check = useRef(overflows);
  check.current = overflows;

  useLayoutEffect(() => {
    if (measuredWords.current !== words) {
      measuredWords.current = words;
      if (step > 0) { setStep(0); return; }
    }
    const element = row.current;
    if (step >= steps || !element) return;
    if (check.current(element)) setStep(step + 1);
  }, [row, steps, step, pass, words]);

  useEffect(() => {
    const element = row.current;
    if (steps === 0 || !element) return;
    let width = element.getBoundingClientRect().width;
    let live = true;
    const again = () => { if (live) { setStep(0); setPass((n) => n + 1); } };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      const next = element.getBoundingClientRect().width;
      if (Math.abs(next - width) < 1) return;
      const wider = next > width;
      width = next;
      if (wider) again(); else setPass((n) => n + 1);
    }) : null;
    observer?.observe(element);
    if (typeof document !== 'undefined') void document.fonts?.ready.then(again);
    return () => { live = false; observer?.disconnect(); };
  }, [row, steps]);

  return Math.min(step, steps);
}

/**
 * Whether the text `pick` finds in a row is cut (it ends in «…») as the row stands now: measured after every render,
 * when the row's width changes and when the fonts arrive. For a tooltip that gives the whole text only while it is
 * cut (the chats header's long name, 14 Dec 2026); a screen reader already reads the whole text.
 */
export function useTextCut<T extends HTMLElement>(row: RefObject<T>, pick: (row: T) => Element | null): boolean {
  const [cut, setCut] = useState(false);
  const find = useRef(pick);
  find.current = pick;
  // Every render: the words, or the room the row's other parts leave, may have changed. An unchanged answer is no update.
  useLayoutEffect(() => {
    const element = row.current;
    setCut(Boolean(element) && textIsCut(find.current(element!)));
  });
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    let live = true;
    const again = () => { if (live && row.current) setCut(textIsCut(find.current(row.current))); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(again) : null;
    observer?.observe(element);
    if (typeof document !== 'undefined') void document.fonts?.ready.then(again);
    return () => { live = false; observer?.disconnect(); };
  }, [row]);
  return cut;
}

/** True when an element's own text runs past its box (cut, with or without an ellipsis). */
export function textIsCut(element: Element | null | undefined): boolean {
  return Boolean(element && element.scrollWidth > element.clientWidth + 1);
}
