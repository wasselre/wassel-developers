import { useCallback } from 'react';
import { useUndo } from './UndoProvider';

export interface UndoableActionOptions {
  action: () => void | Promise<void>;
  undo: () => void | Promise<void>;
  message: string;
  duration?: number;
}

export function useUndoableAction() {
  const { show } = useUndo();

  const run = useCallback(async ({ action, ...request }: UndoableActionOptions) => {
    await action();
    show(request);
  }, [show]);

  return { run };
}
