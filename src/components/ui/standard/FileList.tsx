import { useState } from 'react';
import { Button, IconButton } from './Button';
import { FilePreview } from './FilePreview';
import { fileKind, fileKindWord, fileSize, progressPercent, type StandardFile } from './files';
import { icons } from './icons';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { Num } from './Num';
import './tokens.css';
import './Files.css';

const TEXT = {
  ar: {
    uploading: 'جارٍ الرفع',
    failed: 'لم يُرفع: انقطع الاتصال. الملف ما زال هنا.',
    remove: (name: string) => `إزالة ${name}`,
    open: (name: string) => `عرض ${name}`,
    progress: (name: string) => `رفع ${name}`,
  },
  en: {
    uploading: 'Uploading',
    failed: 'Not uploaded: the connection dropped. The file is still here.',
    remove: (name: string) => `Remove ${name}`,
    open: (name: string) => `View ${name}`,
    progress: (name: string) => `Uploading ${name}`,
  },
} as const;

export interface FileListProps {
  files: StandardFile[];
  /** Starts the caller's upload again for a failed file (P9.3). */
  onRetry: (id: string) => void | Promise<void>;
  onRemove?: (id: string) => void;
  /** The list's name for screen readers ("ملفات سارة"). */
  label?: string;
}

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

/** P9.3–P9.4: progress per file, failed files stay with "إعادة المحاولة", and tapping a file previews it over the page. */
export function FileList({ files, onRetry, onRemove, label }: FileListProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const [openId, setOpenId] = useState<string | null>(null);
  const open = files.find((file) => file.id === openId && file.status === 'done') ?? null;

  return (
    <>
      <ul className="standard-file-list" dir={standardDirection(language)} aria-label={label}>
        {files.map((file) => {
          const kind = fileKind(file);
          const facts = [fileKindWord(kind, language), file.size !== undefined ? fileSize(file.size, language) : ''].filter(Boolean).join(' · ');
          const percent = progressPercent(file.progress);
          const identity = (
            <>
              <span className={`standard-file-row__icon standard-file-row__icon--${file.status}`}><FileKindIcon file={file} /></span>
              <span className="standard-file-row__text">
                <span className="standard-file-row__name">{file.name}</span>
                <span className="standard-file-row__meta">
                  {file.status === 'uploading'
                    ? <>{text.uploading} <Num>{`${percent}%`}</Num></>
                    : file.meta ?? facts}
                </span>
              </span>
            </>
          );
          return (
            <li key={file.id} className={`standard-file-row standard-file-row--${file.status}`} data-status={file.status}>
              <div className="standard-file-row__main">
                {file.status === 'done'
                  ? (
                    <button type="button" className="standard-file-row__open" aria-label={text.open(file.name)} aria-haspopup="dialog" onClick={() => setOpenId(file.id)}>
                      {identity}
                    </button>
                  )
                  : <div className="standard-file-row__open standard-file-row__open--static">{identity}</div>}
                {onRemove && file.status !== 'uploading' && (
                  <IconButton label={text.remove(file.name)} icon={<icons.close />} onClick={() => onRemove(file.id)} />
                )}
              </div>
              {file.status === 'uploading' && <UploadProgress progress={file.progress} label={text.progress(file.name)} />}
              {file.status === 'failed' && (
                <div className="standard-file-row__failure">
                  <p role="alert">{file.error ?? text.failed}</p>
                  <Button tone="secondary" icon={<icons.retry />} onClick={() => onRetry(file.id)}>{standardText[language].retry}</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <FilePreview file={open} onClose={() => setOpenId(null)} />
    </>
  );
}
