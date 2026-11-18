import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Folder, FolderRoot } from 'lucide-react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FailedState } from '@/components/ui/standard/States';
import { listFolders, moveFile } from '@/lib/files/client';
import type { FileRow, FolderRow } from '@/types';
import { useAppStore } from '@/stores/appStore';

interface Props {
  files: FileRow[];
  open: boolean;
  onClose: () => void;
  onMoved: () => void;
}

/**
 * Bulk version of MoveToFolderModal — accepts an array of files and moves
 * them sequentially. Folders in the selection are NOT moved here (separate
 * feature) — the caller filters them out before opening.
 */
export default function BulkMoveModal({ files, open, onClose, onMoved }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const [allFolders, setAllFolders] = useState<FolderRow[]>([]);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  /** Files already moved in this dialog: a retry moves only the rest, and closing refreshes the list. */
  const moved = useRef(new Set<string>());
  const [moveFailure, setMoveFailure] = useState<{ attempt: number; failed: number } | null>(null);
  const [foldersFailure, setFoldersFailure] = useState(0);
  const [foldersRetry, setFoldersRetry] = useState(0);

  useEffect(() => {
    if (!open) return;
    moved.current = new Set();
    setMoveFailure(null);
    // Default cursor: the folder the first file is in (matches MoveToFolderModal).
    setCursorId(files[0]?.folder_id ?? null);
  }, [open, files]);

  useEffect(() => {
    if (!open) return;
    void (async () => {
      const roots = await listFolders(null);
      const seen = new Map<string, FolderRow>();
      roots.forEach((f) => seen.set(f.id, f));
      const queue: string[] = roots.map((f) => f.id);
      while (queue.length > 0) {
        const id = queue.shift()!;
        const kids = await listFolders(id);
        kids.forEach((k) => {
          if (!seen.has(k.id)) {
            seen.set(k.id, k);
            queue.push(k.id);
          }
        });
      }
      setAllFolders(Array.from(seen.values()));
      setFoldersFailure(0);
    })().catch(() => setFoldersFailure((n) => n + 1));
  }, [open, files, foldersRetry]);

  const close = () => {
    if (moved.current.size > 0) onMoved();
    onClose();
  };

  const visibleChildren = allFolders.filter((f) => f.parent_folder_id === cursorId);
  const cursor = allFolders.find((f) => f.id === cursorId) ?? null;

  const onPick = async () => {
    if (files.length === 0) return;
    setWorking(true);
    let failed = 0;
    for (const f of files) {
      // Skip rows already moved in this dialog or already in the target folder.
      if (moved.current.has(f.id) || (f.folder_id ?? null) === cursorId) continue;
      try {
        await moveFile(f.id, cursorId);
        moved.current.add(f.id);
      } catch {
        failed += 1;
      }
    }
    setWorking(false);
    if (failed > 0) {
      // A refusal keeps the dialog open: it says what did not move and the retry moves only those.
      setMoveFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, failed }));
      return;
    }
    addToast(t('files.bulk.move_summary', { ok: files.length, total: files.length }), 'success');
    setMoveFailure(null);
    close();
  };

  if (files.length === 0) return null;

  const title = isAr
    ? `نقل ${files.length} ملف`
    : `Move ${files.length} file${files.length === 1 ? '' : 's'}`;

  return (
    <Overlay
      open={open}
      onClose={close}
      closeBlocked={working}
      title={title}
      primary={{ label: t('files.move.button'), onClick: () => onPick(), busy: working }}
    >
      <div className="space-y-3">
        {moveFailure && (
          <FailureBanner
            attempt={moveFailure.attempt}
            message={isAr
              ? `لم يُنقل ${moveFailure.failed} من ${files.length}. بقيت في مكانها. أعد المحاولة لنقلها وحدها.`
              : `${moveFailure.failed} of ${files.length} could not be moved and stayed where they were. Try again to move only those.`}
            onRetry={onPick}
            onClose={() => setMoveFailure(null)}
          />
        )}
        {foldersFailure > 0 && (
          <FailedState
            attempt={foldersFailure}
            message={isAr ? 'تعذّر تحميل المجلدات. لم يُنقل شيء. أعد المحاولة.' : 'The folders could not be loaded. Nothing was moved. Try again.'}
            onRetry={() => setFoldersRetry((n) => n + 1)}
          />
        )}
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-cream/60 text-sm">
          <FolderRoot size={16} className="text-copper" />
          <button
            onClick={() => setCursorId(null)}
            className="min-h-11 px-2 rounded-lg font-bold text-charcoal hover:text-copper hover:bg-cream"
          >
            {t('files.move.root')}
          </button>
          {cursor && (
            <>
              <ChevronRight size={14} className="text-charcoal/30" />
              <span className="text-charcoal truncate">{cursor.name}</span>
            </>
          )}
        </div>
        <ul className="max-h-64 overflow-y-auto space-y-1">
          {visibleChildren.length === 0 && (
            <li className="text-sm text-charcoal/40 px-3 py-2">{t('files.empty.folder')}</li>
          )}
          {visibleChildren.map((f) => (
            <li key={f.id}>
              <button
                onClick={() => setCursorId(f.id)}
                className="w-full min-h-11 flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-cream transition-colors text-start"
              >
                <Folder size={16} className="text-copper" />
                <span className="flex-1 truncate font-bold text-charcoal">{f.name}</span>
                <ChevronRight size={14} className="text-charcoal/30" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Overlay>
  );
}
