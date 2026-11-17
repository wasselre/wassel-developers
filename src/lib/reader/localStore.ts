/**
 * What a reading keeps in this browser so a refresh or a closed tab does not lose work (owner, 17 Nov):
 * the files added to a project's reader, and every AI answer by file, page and step. A reading that was
 * cut off starts again by itself; pages the AI already read come from here and are not paid for twice.
 * Kept on this device only; the server keeps the review table (the draft). Every access is guarded: when
 * the browser refuses storage (a private window, a full disk), reading still works, without the resume.
 */
const DB = 'wassel-project-reader';
const FILES = 'files';
const ANSWERS = 'answers';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
        if (!db.objectStoreNames.contains(ANSWERS)) db.createObjectStore(ANSWERS);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, mode);
      const req = work(tx.objectStore(store));
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    } catch {
      resolve(null);
    }
  });
}

/** A file's identity across reloads: same name, size and time it was last changed. */
export const fileKey = (file: File): string => `${file.name}|${file.size}|${file.lastModified}`;

interface StoredFile { name: string; type: string; lastModified: number; blob: Blob; mode: 'ai' | 'import' }

export async function keepFile(projectId: string, file: File, mode: 'ai' | 'import'): Promise<void> {
  const value: StoredFile = { name: file.name, type: file.type, lastModified: file.lastModified, blob: file, mode };
  await run(FILES, 'readwrite', (s) => s.put(value, `${projectId}|${file.name}`));
}

export async function keptFile(projectId: string, name: string): Promise<{ file: File; mode: 'ai' | 'import' } | null> {
  const v = await run<StoredFile>(FILES, 'readonly', (s) => s.get(`${projectId}|${name}`) as IDBRequest<StoredFile>);
  return v ? { file: new File([v.blob], v.name, { type: v.type, lastModified: v.lastModified }), mode: v.mode } : null;
}

export async function forgetFile(projectId: string, name: string): Promise<void> {
  await run(FILES, 'readwrite', (s) => s.delete(`${projectId}|${name}`));
}

export async function forgetProjectFiles(projectId: string): Promise<void> {
  await run(FILES, 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${projectId}|`, `${projectId}|￿`)));
}

export async function keptAnswer<T>(key: string): Promise<T | null> {
  return run<T>(ANSWERS, 'readonly', (s) => s.get(key) as IDBRequest<T>);
}

export async function keepAnswer(key: string, value: unknown): Promise<void> {
  await run(ANSWERS, 'readwrite', (s) => s.put(value, key));
}
