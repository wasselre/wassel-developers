/**
 * The one way the reader screen writes or clears a project's kept draft (release review, recheck 2): writes and
 * clears run one after another, and a clear makes every write asked for before it stale, so a slow earlier save
 * can never bring a discarded or fully saved reading back. A write asked for after the clear runs after it and stays.
 */
import { discardDraft, saveDraft } from './data';
import type { ReaderFileState, ReaderRow } from './rows';

export interface DraftIo {
  save: (projectId: string, files: ReaderFileState[], rows: ReaderRow[]) => Promise<unknown>;
  discard: (projectId: string) => Promise<unknown>;
}

export interface DraftWriter {
  /** Keeps this review as the draft, unless the draft is cleared before the write's turn comes. */
  save: (files: ReaderFileState[], rows: ReaderRow[]) => Promise<void>;
  /** Removes the draft once every earlier write has finished or been skipped. */
  clear: () => Promise<void>;
}

export function draftWriter(projectId: string, io: DraftIo = { save: saveDraft, discard: discardDraft }): DraftWriter {
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;
  const inTurn = (step: () => Promise<unknown>): Promise<void> => {
    const done = tail.then(step).then(() => undefined);
    tail = done.catch((err) => console.error('[reader] draft not kept', err));
    return done;
  };
  return {
    save: (files, rows) => {
      const asked = generation;
      return inTurn(async () => { if (asked === generation) await io.save(projectId, files, rows); }).catch(() => undefined);
    },
    clear: () => {
      generation += 1;
      return inTurn(() => io.discard(projectId));
    },
  };
}
