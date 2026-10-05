import { CACHE_NAMESPACE } from './policy';

export function scopedStorage(getStorage: () => Storage, prefix = CACHE_NAMESPACE): Storage {
  const keys = () => {
    const storage = getStorage();
    return Array.from({ length: storage.length }, (_, i) => storage.key(i))
      .filter((key): key is string => key !== null && key.startsWith(prefix));
  };
  return {
    get length() { return keys().length; },
    key(index: number) { return keys()[index]?.slice(prefix.length) ?? null; },
    clear() { for (const key of keys()) getStorage().removeItem(key); },
    getItem(key: string) { return getStorage().getItem(prefix + key); },
    setItem(key: string, value: string) { getStorage().setItem(prefix + key, value); },
    removeItem(key: string) { getStorage().removeItem(prefix + key); },
  };
}

export const appLocalStorage = scopedStorage(() => window.localStorage);
export const appSessionStorage = scopedStorage(() => window.sessionStorage);
