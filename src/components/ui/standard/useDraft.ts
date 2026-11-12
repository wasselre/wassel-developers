import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useAppStore } from '@/stores/appStore';
import { draftStorageKey, readDraft, removeDraft, writeDraft } from './drafts';

export { clearAllStandardDrafts } from './drafts';

export interface DraftOptions {
  /** The record's updated_at on an edit form. A draft written against an older version is dropped. */
  baseVersion?: string | null;
}

function same(left: unknown, right: unknown) {
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return left === right;
  }
}

/**
 * L4.4: keeps a form's typing as a draft for this person in this company. Nothing is written until the first real
 * change; drafts expire after seven days or when the record changed since; clearDraft() is for a successful save.
 */
export function useDraft<T>(key: string, initialValue: T, options: DraftOptions = {}): [T, Dispatch<SetStateAction<T>>, () => void] {
  // Keyed on the signed-in auth user, never the currentUserId restored from the device at start (O-8): until the
  // session is known, drafts sit under 'signed-out' and the person's own draft loads once their id arrives.
  const userId = useAppStore((state) => state.authUid);
  const storageKey = useMemo(() => draftStorageKey(userId, key), [key, userId]);
  const baseVersion = options.baseVersion ?? null;
  const initialRef = useRef(initialValue);
  initialRef.current = initialValue;
  const [state, setState] = useState(() => {
    const stored = readDraft<T>(storageKey, baseVersion);
    return { key: storageKey, value: stored ? stored.value : initialValue, changed: false };
  });

  // A different person, record or key reads its own draft.
  if (state.key !== storageKey) {
    const stored = readDraft<T>(storageKey, baseVersion);
    setState({ key: storageKey, value: stored ? stored.value : initialRef.current, changed: false });
  }

  useEffect(() => {
    if (state.changed && state.key === storageKey) writeDraft(storageKey, state.value, baseVersion);
  }, [baseVersion, state, storageKey]);

  const setDraft = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    setState((current) => {
      const value = typeof next === 'function' ? (next as (previous: T) => T)(current.value) : next;
      if (same(value, current.value)) return current;
      return { ...current, value, changed: true };
    });
  }, []);

  const clearDraft = useCallback(() => {
    removeDraft(storageKey);
    setState({ key: storageKey, value: initialRef.current, changed: false });
  }, [storageKey]);

  return [state.value, setDraft, clearDraft];
}
