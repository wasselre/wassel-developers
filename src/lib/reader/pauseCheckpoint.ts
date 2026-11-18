/**
 * A known pause, kept the moment it happens (release review on TEST, 18 Nov): when the AI limit pauses a file,
 * its state is written to this browser at once, so a refresh before the slower draft save reaches the server
 * still knows the pause and its retry time, instead of taking the server's older "reading" for a cut-off and
 * asking the AI again early. Kept per signed-in person, project and file name; written synchronously.
 */
import { appLocalStorage } from '@/lib/isolation/storage';
import type { ReaderFileState } from './rows';

export interface PauseCheckpoint {
  status: ReaderFileState['status'];
  pages: number;
  done: number;
  aiPages: number;
  pending: number;
  retryAt: string;
  /** The refusal's own words, as the run reported them. */
  message: string | null;
}

const keyOf = (person: string, projectId: string): string => `reader-pause:${person}:${projectId}`;

function read(person: string, projectId: string): Record<string, PauseCheckpoint> {
  try { return JSON.parse(appLocalStorage.getItem(keyOf(person, projectId)) ?? '{}') as Record<string, PauseCheckpoint>; } catch { return {}; }
}
function write(person: string, projectId: string, pauses: Record<string, PauseCheckpoint>): void {
  try {
    if (Object.keys(pauses).length) appLocalStorage.setItem(keyOf(person, projectId), JSON.stringify(pauses));
    else appLocalStorage.removeItem(keyOf(person, projectId));
  } catch { /* storage refused: the server draft alone decides, as before */ }
}

/** After each progress: a file paused with a retry time is kept; a file that finished another way is let go. */
export function notePauses(person: string, projectId: string, files: readonly ReaderFileState[], message: string | null): void {
  const pauses = read(person, projectId);
  let changed = false;
  for (const f of files) {
    if (f.pending && f.retryAt) {
      pauses[f.name] = { status: f.status, pages: f.pages, done: f.done, aiPages: f.aiPages, pending: f.pending, retryAt: f.retryAt, message };
      changed = true;
    } else if (pauses[f.name] && f.status !== 'reading' && f.status !== 'waiting') {
      delete pauses[f.name];
      changed = true;
    }
  }
  if (changed) write(person, projectId, pauses);
}

/** Lets go of the named files' pauses (they are read again or removed), or of all the project's (discard, all saved). */
export function forgetPauses(person: string, projectId: string, names?: readonly string[]): void {
  if (!names) { write(person, projectId, {}); return; }
  const pauses = read(person, projectId);
  for (const n of names) delete pauses[n];
  write(person, projectId, pauses);
}

/**
 * The server's draft files, with a kept pause in place of the file's older state there: a pause is let go
 * whenever its file starts reading again, is removed, discarded or all saved, so what the server holds
 * beside it predates it (reading, stopped, or the partly read state from before the run). Only a file the
 * server already has as read, or with this pause or a later one, keeps the server's state. A pause whose
 * time has passed restores as paused-and-due, so the reading continues at once. Saved counts stay the server's.
 */
export function withPauses(person: string, projectId: string, files: readonly ReaderFileState[]): ReaderFileState[] {
  const pauses = read(person, projectId);
  return files.map((f) => {
    const p = pauses[f.name];
    if (!p || f.status === 'read' || f.status === 'not_read' || (f.pending && f.retryAt && f.retryAt >= p.retryAt)) return f;
    return { ...f, status: p.status, pages: p.pages, done: p.done, aiPages: p.aiPages, pending: p.pending, retryAt: p.retryAt };
  });
}
