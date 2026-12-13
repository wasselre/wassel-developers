import { useCallback, useState } from 'react';
import { addMarketingMaterial } from '@/lib/files/material';
import type { FileRow } from '@/types';

interface Waiting { files: FileRow[]; project: string }

/**
 * After an upload on Marketing material: the files are saved by then, and this puts them on the page. When that fails
 * they wait here for Try again, with the project that was chosen when their upload started.
 */
export function useMaterialUpload(onShown: (files: FileRow[]) => void) {
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [notAdded, setNotAdded] = useState<'refused' | 'elsewhere' | null>(null);

  const put = useCallback(async ({ files, project }: Waiting) => {
    const answer = await addMarketingMaterial(files.map((f) => f.id), project);
    if (answer.refused.length || answer.elsewhere.length) {
      setNotAdded(answer.refused.length ? 'refused' : 'elsewhere');
      setAttempt((n) => n + 1);
    }
    const left = new Set([...answer.refused, ...answer.elsewhere]);
    onShown(files.filter((f) => !left.has(f.id)));
  }, [onShown]);

  const add = useCallback(async (files: FileRow[], project: string) => {
    setNotAdded(null);
    try { await put({ files, project }); } catch (e) {
      console.error('[material] uploaded, but not added to the page:', e);
      setWaiting((all) => [...all, { files, project }]);
      setAttempt((n) => n + 1);
    }
  }, [put]);

  /** Rejects when some still could not be added, so the message stays. */
  const retry = useCallback(async () => {
    const failed: Waiting[] = [];
    let reason: unknown;
    for (const one of waiting) { try { await put(one); } catch (e) { failed.push(one); reason = e; } }
    setWaiting(failed);
    if (failed.length) { console.error('[material] still not added to the page:', reason); throw new Error('material add failed'); }
  }, [put, waiting]);

  return {
    add, retry, attempt, failed: waiting.length > 0, notAdded,
    close: useCallback(() => setWaiting([]), []), closeNote: useCallback(() => setNotAdded(null), []),
  };
}
