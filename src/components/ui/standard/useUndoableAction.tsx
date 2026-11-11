import { useCallback, useRef, useState, type ReactElement } from 'react';
import { UndoBar } from './UndoBar';

export interface UndoableActionOptions {
  action: () => void;
  onUndo: () => void;
  message: string;
  duration?: number;
}

export function useUndoableAction({ action, onUndo, message, duration = 5000 }: UndoableActionOptions) {
  const [pending, setPending] = useState<{ id: number; message: string } | null>(null);
  const nextId = useRef(0);
  const pendingRef = useRef(pending);
  const callbacks = useRef({ action, onUndo });
  callbacks.current = { action, onUndo };

  const run = useCallback(() => {
    callbacks.current.action();
    const next = { id: ++nextId.current, message };
    pendingRef.current = next;
    setPending(next);
  }, [message]);

  const undo = useCallback((id: number) => {
    if (pendingRef.current?.id !== id) return;
    pendingRef.current = null;
    setPending(null);
    callbacks.current.onUndo();
  }, []);

  const expire = useCallback((id: number) => {
    if (pendingRef.current?.id !== id) return;
    pendingRef.current = null;
    setPending(null);
  }, []);

  let undoBar: ReactElement | null = null;
  if (pending) {
    undoBar = (
      <UndoBar
        key={pending.id}
        message={pending.message}
        duration={duration}
        onUndo={() => undo(pending.id)}
        onExpire={() => expire(pending.id)}
      />
    );
  }

  return { run, undoBar, isPending: pending !== null };
}
