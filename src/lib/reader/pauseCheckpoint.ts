/**
 * A known pause, kept the moment it happens (release review on TEST, 18 Nov). While any file of a project is
 * paused by the AI limit, this browser keeps the whole review beside the server's draft: every file's state and
 * every row with the person's corrections, updated synchronously at each draft write. A refresh before the slower
 * server save lands (no draft yet, an empty one, or an older one) then restores the pause, its retry time and the
 * review around it, instead of taking an older state for a cut-off or a finished file and asking the AI early.
 *
 * Which is newer is decided by the file itself, not by clocks: each file state carries the identity of the file
 * read (name, size and time changed) and when its run started. The server's state outranks the kept pause only
 * when it is the same file and either a later run or the same run moved past the pause (finished, or paused again
 * later). A same-name file from an earlier upload, the same file's state from before the paused run (an older
 * partly read draft), or a draft from before identities were kept, never does. Run times are compared only for
 * the same file; within one browser a new run of a file lets its pause go first. Kept per signed-in person and project.
 */
import { appLocalStorage } from '@/lib/isolation/storage';
import type { ReaderFileState, ReaderRow } from './rows';

interface Snapshot {
  files: ReaderFileState[];
  rows: ReaderRow[];
  /** The paused files, by name, with the identity of the file each pause belongs to. */
  paused: Record<string, { id: string; run: number }>;
}

const keyOf = (person: string, projectId: string): string => `reader-pause:${person}:${projectId}`;
const isPause = (f: ReaderFileState): boolean => !!f.pending && !!f.retryAt;

function read(person: string, projectId: string): Snapshot | null {
  try {
    const s = JSON.parse(appLocalStorage.getItem(keyOf(person, projectId)) ?? 'null') as Snapshot | null;
    return s && Array.isArray(s.files) && Array.isArray(s.rows) && s.paused ? s : null;
  } catch { return null; }
}
function write(person: string, projectId: string, snapshot: Snapshot | null): void {
  try {
    if (snapshot && Object.keys(snapshot.paused).length) appLocalStorage.setItem(keyOf(person, projectId), JSON.stringify(snapshot));
    else appLocalStorage.removeItem(keyOf(person, projectId));
  } catch { /* storage refused or full: the server draft alone decides, as before */ }
}

/**
 * At every draft write: while a file is paused, keep the review as it stands now. A pause is kept until its file
 * leaves the paused state (finished, or read again) or is let go below.
 */
export function keepPauseSnapshot(person: string, projectId: string, files: readonly ReaderFileState[], rows: readonly ReaderRow[]): void {
  const before = read(person, projectId);
  const paused: Record<string, { id: string; run: number }> = {};
  for (const f of files) {
    if (isPause(f)) paused[f.name] = { id: f.id ?? '', run: f.run ?? 0 };
    else if (before?.paused[f.name] !== undefined && (f.status === 'reading' || f.status === 'waiting')) paused[f.name] = before.paused[f.name]!;
  }
  write(person, projectId, Object.keys(paused).length ? { files: [...files], rows: [...rows], paused } : null);
}

/** Lets go of the named files' pauses (read again or removed), or of the project's whole snapshot (discard, all saved). */
export function forgetPauses(person: string, projectId: string, names?: readonly string[]): void {
  const snap = read(person, projectId);
  if (!snap || !names) { write(person, projectId, null); return; }
  for (const n of names) delete snap.paused[n];
  write(person, projectId, snap);
}

/** The server's state has moved past the kept pause: the same file, finished or paused again later. */
function moved(server: ReaderFileState | undefined, pause: { id: string; run: number }, kept: ReaderFileState | undefined): boolean {
  if (!server || !pause.id || server.id !== pause.id || server.run === undefined || server.run < pause.run) return false;
  if (server.run > pause.run) return true;
  if (server.status === 'reading' || server.status === 'waiting' || server.status === 'stopped') return false;
  // The same pause on the server (equal retry time) is not progress: the kept review has the newer corrections.
  return !(isPause(server) && kept?.retryAt && server.retryAt! <= kept.retryAt);
}

/**
 * The review to restore: the kept snapshot while any of its pauses is still the newest thing known about its file,
 * else the server's draft (null when neither has anything). In a kept snapshot, a file the paused run had not reached
 * yet is paused too (the run stops the AI for its remaining files), so it waits for the same time.
 */
export function restoreReview(person: string, projectId: string, server: { files?: ReaderFileState[] | null; rows?: ReaderRow[] | null } | null): { files: ReaderFileState[]; rows: ReaderRow[] } | null {
  const serverFiles = server?.files ?? [];
  const serverRows = Array.isArray(server?.rows) ? server!.rows! : [];
  const snap = read(person, projectId);
  if (snap) {
    const byName = new Map(serverFiles.map((f) => [f.name, f]));
    const keptByName = new Map(snap.files.map((f) => [f.name, f]));
    const live = Object.entries(snap.paused).some(([name, pause]) => !moved(byName.get(name), pause, keptByName.get(name)));
    if (live) {
      const retryAt = snap.files.filter(isPause).map((f) => f.retryAt!).sort().pop() ?? null;
      const files = snap.files.map((f) => ((f.status === 'reading' || f.status === 'waiting') && retryAt
        ? { ...f, status: 'partial' as const, pending: Math.max(1, f.pages - f.done), retryAt }
        : f));
      return { files, rows: snap.rows };
    }
    write(person, projectId, null);
  }
  return serverRows.length || serverFiles.length ? { files: serverFiles, rows: serverRows } : null;
}
