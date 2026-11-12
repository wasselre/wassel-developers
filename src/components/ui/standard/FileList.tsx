import { useState } from 'react';
import { Button, IconButton } from './Button';
import { FileFacts, FilePreview, type FilePreviewProps } from './FilePreview';
import { fileKind, progressPercent, type StandardFile } from './files';
import { icons } from './icons';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { Num } from './Num';
import { useUndo } from './UndoProvider';
import './tokens.css';
import './Files.css';

const TEXT = {
  ar: {
    uploading: 'جارٍ الرفع',
    failed: 'لم يُرفع. الملف ما زال هنا.',
    remove: (name: string) => `إزالة ${name}`,
    removed: (name: string) => `أزلنا ${name}`,
    open: (name: string) => `عرض ${name}`,
    progress: (name: string) => `رفع ${name}`,
  },
  en: {
    uploading: 'Uploading',
    failed: 'Not uploaded. The file is still here.',
    remove: (name: string) => `Remove ${name}`,
    removed: (name: string) => `Removed ${name}`,
    open: (name: string) => `View ${name}`,
    progress: (name: string) => `Uploading ${name}`,
  },
} as const;

export function FileKindIcon({ file }: { file: Pick<StandardFile, 'name' | 'type'> }) {
  const kind = fileKind(file);
  const Icon = kind === 'image' ? icons.image : kind === 'pdf' ? icons.fileText : icons.file;
  return <Icon className="standard-file-row__kind" />;
}

export function UploadProgress({ progress, label }: { progress?: number; label: string }) {
  const percent = progressPercent(progress);
  return (
    <span
      className="standard-file-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span className="standard-file-progress__value" style={{ inlineSize: `${percent}%` }} />
    </span>
  );
}

/** Whether a finished file can be opened: it has a link, or the caller can make one when it opens. */
export function canOpenFile(file: StandardFile, resolveUrl?: FilePreviewProps['resolveUrl']) {
  return file.status === 'done' && Boolean(file.url || resolveUrl);
}

export interface FileRowProps {
  file: StandardFile;
  /** Opens the preview; leave out when the file cannot be opened. */
  onOpen?: () => void;
  onRetry: () => void | Promise<void>;
  onRemove?: () => void;
}

/** One file: its name and facts, progress while uploading, and "إعادة المحاولة" when it failed (P9.3). */
export function FileRow({ file, onOpen, onRetry, onRemove }: FileRowProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const percent = progressPercent(file.progress);
  const identity = (
    <>
      <span className={`standard-file-row__icon standard-file-row__icon--${file.status}`}><FileKindIcon file={file} /></span>
      <span className="standard-file-row__text">
        <bdi className="standard-file-row__name">{file.name}</bdi>
        <span className="standard-file-row__meta">
          {file.status === 'uploading'
            ? <>{text.uploading} <Num>{`${percent}%`}</Num></>
            : file.meta ?? <FileFacts file={file} language={language} />}
        </span>
      </span>
    </>
  );
  return (
    <li className={`standard-file-row standard-file-row--${file.status}`} data-status={file.status}>
      <div className="standard-file-row__main">
        {onOpen
          ? (
            <button type="button" className="standard-file-row__open" aria-label={text.open(file.name)} aria-haspopup="dialog" onClick={onOpen}>
              {identity}
            </button>
          )
          : <div className="standard-file-row__open standard-file-row__open--static">{identity}</div>}
        {onRemove && file.status !== 'uploading' && (
          <IconButton label={text.remove(file.name)} icon={<icons.close />} onClick={onRemove} />
        )}
      </div>
      {file.status === 'uploading' && <UploadProgress progress={file.progress} label={text.progress(file.name)} />}
      {file.status === 'failed' && (
        <div className="standard-file-row__failure">
          <p role="alert">{file.error ?? text.failed}</p>
          <Button tone="secondary" icon={<icons.retry />} onClick={() => onRetry()}>{standardText[language].retry}</Button>
        </div>
      )}
    </li>
  );
}

type Removal =
  | { onRemove?: undefined; onRestore?: undefined }
  | {
    /**
     * Takes the file out of the list at once; the app's undo bar then offers to bring it back (S5, P5.2). The screen
     * must not delete the stored file yet (for example with deleteFile): it deletes it only once the undo time has
     * passed without "تراجع", so that onRestore can still bring the same file back.
     */
    onRemove: (id: string) => void | Promise<void>;
    /** Brings a removed file back when the person presses "تراجع". */
    onRestore: (file: StandardFile) => void | Promise<void>;
  };

export type FileListProps = Removal & Pick<FilePreviewProps, 'resolveUrl' | 'download'> & {
  files: StandardFile[];
  /** Starts the caller's upload again for a failed file (P9.3). */
  onRetry: (id: string) => void | Promise<void>;
  /** The list's name for screen readers ("ملفات سارة"). */
  label?: string;
};

/**
 * P9.3–P9.4: progress per file, failed files stay with "إعادة المحاولة", and tapping a file previews it over the page.
 * A file opens only when it has a `url` or the list has `resolveUrl`. Removing a file can be undone through the app's
 * undo bar, so it needs the UndoProvider, and the screen waits to delete the stored file until the undo time has
 * passed. The caller revokes any object URL it created for a file.
 */
export function FileList({ files, onRetry, onRemove, onRestore, label, resolveUrl, download }: FileListProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const { show } = useUndo();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = files.find((file) => file.id === openId && canOpenFile(file, resolveUrl)) ?? null;

  const remove = async (file: StandardFile) => {
    if (!onRemove || !onRestore) return;
    await onRemove(file.id);
    show({ message: text.removed(file.name), undo: () => onRestore(file) });
  };

  return (
    <>
      <ul className="standard-file-list" dir={standardDirection(language)} aria-label={label}>
        {files.map((file) => (
          <FileRow
            key={file.id}
            file={file}
            onOpen={canOpenFile(file, resolveUrl) ? () => setOpenId(file.id) : undefined}
            onRetry={() => onRetry(file.id)}
            // A removal that fails is the caller's to report; the undo bar only follows a removal that happened.
            onRemove={onRemove ? () => { remove(file).catch(() => undefined); } : undefined}
          />
        ))}
      </ul>
      <FilePreview file={open} onClose={() => setOpenId(null)} resolveUrl={resolveUrl} download={download} />
    </>
  );
}
