import { useCallback, useEffect, useRef, useState, type FocusEvent } from 'react';
import { Button } from './Button';
import './tokens.css';
import './UndoBar.css';

export interface UndoBarProps {
  message: string;
  onUndo: () => void;
  onExpire: () => void;
  duration?: number;
}

export function UndoBar({ message, onUndo, onExpire, duration = 5000 }: UndoBarProps) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(duration);
  const settled = useRef(false);
  const hovered = useRef(false);
  const focused = useRef(false);
  const callbacks = useRef({ onUndo, onExpire });
  callbacks.current = { onUndo, onExpire };

  const finish = useCallback((kind: 'undo' | 'expire') => {
    if (settled.current) return;
    settled.current = true;
    setPaused(true);
    if (kind === 'undo') callbacks.current.onUndo();
    else callbacks.current.onExpire();
  }, []);

  useEffect(() => {
    remaining.current = duration;
    settled.current = false;
    hovered.current = false;
    focused.current = false;
    setPaused(false);
  }, [message, duration]);

  useEffect(() => {
    if (paused || settled.current) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => finish('expire'), remaining.current);
    return () => {
      window.clearTimeout(timer);
      if (!settled.current) remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [paused, message, duration, finish]);

  const pause = () => setPaused(true);
  const blur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
    focused.current = false;
    setPaused(hovered.current);
  };

  return (
    <>
      <div className="standard-undo-bar-reservation" aria-hidden="true" />
      <div
        className="standard-undo-bar"
        role="status"
        onMouseEnter={() => { hovered.current = true; pause(); }}
        onMouseLeave={() => { hovered.current = false; setPaused(focused.current); }}
        onFocusCapture={() => { focused.current = true; pause(); }}
        onBlurCapture={blur}
      >
        <div className="standard-undo-bar__body">
          <p>{message}</p>
          <Button tone="quiet" className="standard-undo-bar__undo" onClick={() => finish('undo')}>
            تراجع
          </Button>
        </div>
        <span
          className={`standard-undo-bar__time${paused ? ' standard-undo-bar__time--paused' : ''}`}
          style={{ animationDuration: `${duration}ms` }}
          aria-hidden="true"
        />
      </div>
    </>
  );
}
