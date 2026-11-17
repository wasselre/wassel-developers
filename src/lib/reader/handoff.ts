/**
 * Files chosen in the "Add project" flow, handed to the new project's reader tab, which starts reading
 * them when it opens. Kept in memory only: a reload loses them, and the person adds the files again.
 */
export type ReaderMode = 'ai' | 'import';
const pending = new Map<string, { files: File[]; mode: ReaderMode }>();

export function handFiles(projectId: string, files: File[], mode: ReaderMode): void {
  pending.set(projectId, { files, mode });
}

export function takeFiles(projectId: string): { files: File[]; mode: ReaderMode } | null {
  const found = pending.get(projectId) ?? null;
  pending.delete(projectId);
  return found;
}
