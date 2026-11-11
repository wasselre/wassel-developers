import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

function storageKey(key: string) {
  return `standard-draft:${key}`;
}

function readDraft<T>(key: string, initialValue: T): T {
  try {
    const stored = window.localStorage.getItem(storageKey(key));
    return stored === null ? initialValue : JSON.parse(stored) as T;
  } catch {
    return initialValue;
  }
}

export function useDraft<T>(key: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const [draft, setDraft] = useState<T>(() => readDraft(key, initialValue));
  const previousKey = useRef(key);

  useEffect(() => {
    if (previousKey.current === key) return;
    setDraft(readDraft(key, initialValue));
  }, [initialValue, key]);

  useEffect(() => {
    if (previousKey.current !== key) {
      previousKey.current = key;
      return;
    }
    try {
      window.localStorage.setItem(storageKey(key), JSON.stringify(draft));
    } catch {
      return;
    }
  }, [draft, key]);

  return [draft, setDraft];
}
