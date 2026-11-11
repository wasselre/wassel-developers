import { useCallback, useEffect, useRef, useState, type FocusEvent } from 'react';
import { Button } from './Button';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './UndoBar.css';

export interface UndoBarProps {
  message: string;
  onUndo: () => void | Promise<void>;
  onExpire: () => void;
  onDismiss?: () => void;
  duration?: number;
}

function failureText(reason: unknown, fallback: string) {
  return userFacingMessage(reason, fallback);
}

export function UndoBar({ message, onUndo, onExpire, onDismiss, duration = 5000 }: UndoBarProps) {
  const language = useStandardLanguage();
  const text = standardText[language];
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ id: number; message: string } | null>(null);
  const remaining = useRef(duration);
  const settled = useRef(false);
  const hovered = useRef(false);
  const focused = useRef(false);
  const mounted = useRef(true);
  const attempts = useRef(0);
  const undoButton = useRef<HTMLButtonElement>(null);
  const callbacks = useRef({ onUndo, onExpire });
  callbacks.current = { onUndo, onExpire };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const expire = useCallback(() => {
    if (settled.current) return;
    settled.current = true;
    setPaused(true);
    callbacks.current.onExpire();
  }, []);

  useEffect(() => {
    remaining.current = duration;
    settled.current = false;
    hovered.current = false;
    focused.current = false;
    setPaused(false);
  }, [message, duration]);

  useEffect(() => {
    if (paused || settled.current || busy || failure) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(expire, remaining.current);
    return () => {
      window.clearTimeout(timer);
      if (!settled.current) remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [paused, busy, failure, message, duration, expire]);

  const undo = async () => {
    if (settled.current || busy) return;
    settled.current = true;
    setBusy(true);
    setPaused(true);
    setFailure(null);
    try {
      await callbacks.current.onUndo();
      if (mounted.current) setBusy(false);
    } catch (reason) {
      if (!mounted.current) return;
      settled.current = false;
      setBusy(false);
      setFailure({
        id: ++attempts.current,
        message: failureText(reason, language === 'ar'
          ? 'لم نتمكن من التراجع. بياناتك ما زالت هنا.'
          : 'Could not undo the action. Your data is still here.'),
      });
      undoButton.current?.focus();
    }
  };

  const blur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
    focused.current = false;
    setPaused(hovered.current || busy || Boolean(failure));
  };

  return (
    <>
      <div className="standard-undo-bar-reservation" aria-hidden="true" />
      <div
        className="standard-undo-bar"
        dir={standardDirection(language)}
        onMouseEnter={() => { hovered.current = true; setPaused(true); }}
        onMouseLeave={() => { hovered.current = false; setPaused(focused.current || busy || Boolean(failure)); }}
        onFocusCapture={() => { focused.current = true; setPaused(true); }}
        onBlurCapture={blur}
      >
        <div className="standard-undo-bar__body">
          <p>{message}</p>
          <Button
            ref={undoButton}
            tone="quiet"
            className="standard-undo-bar__undo"
            busy={busy}
            onClick={() => { void undo(); }}
          >
            {text.undo}
          </Button>
          {failure && onDismiss && (
            <Button tone="quiet" className="standard-undo-bar__dismiss" onClick={onDismiss}>{text.close}</Button>
          )}
        </div>
        {failure && <p key={failure.id} className="standard-undo-bar__failure" role="alert">{failure.message}</p>}
        <span
          className={`standard-undo-bar__time${paused ? ' standard-undo-bar__time--paused' : ''}`}
          style={{ animationDuration: `${duration}ms` }}
          aria-hidden="true"
        />
      </div>
    </>
  );
}
