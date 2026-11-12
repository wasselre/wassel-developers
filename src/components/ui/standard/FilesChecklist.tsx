import { useId, useState } from 'react';
import { StatusChip, type StatusTone } from './Chips';
import { FileInputLabel } from './FileAdder';
import { canOpenFile, FileRow, UploadProgress } from './FileList';
import { FilePreview, type FilePreviewProps } from './FilePreview';
import { progressPercent, type StandardFile } from './files';
import { icons } from './icons';
import { standardDirection, useStandardLanguage } from './language';
import { Num } from './Num';
import './tokens.css';
import './Files.css';

export type PaperState = 'missing' | 'uploaded' | 'accepted';

export interface ChecklistItem {
  key: string;
  /** The paper's name ("صورة الهوية"). */
  label: string;
  state: PaperState;
  /** A line under the name ("قبلها عبدالله · 6 نوفمبر", "مطلوب لإكمال الحجز"). */
  note?: string;
  /** 0–1 while the caller uploads this paper. */
  progress?: number;
  /** Why the last upload failed (W4); the row keeps its add button. */
  error?: string;
  /**
   * The paper's files (ID front and back, a three-page statement), shown in the row with progress, a failed file
   * kept with "إعادة المحاولة", and a tap to preview, so a paper is one place and needs no separate list.
   */
  files?: StandardFile[];
  /** The paper can take more than one file; adding then adds to its files instead of replacing them. */
  multiple?: boolean;
}

export interface FilesChecklistProps extends Pick<FilePreviewProps, 'resolveUrl' | 'download'> {
  items: ChecklistItem[];
  /** The person chose files for one paper; uploading stays with the caller. */
  onAdd: (itemKey: string, files: File[]) => void;
  /** Starts the caller's upload again for one failed file of a paper (P9.3). */
  onRetry: (itemKey: string, fileId: string) => void | Promise<void>;
  title: string;
  /** A line under the title, for example the client and unit. */
  context?: string;
  accept?: string;
}

const TEXT = {
  ar: {
    states: { missing: 'ناقص', uploaded: 'تم الرفع', accepted: 'مقبول' },
    summary: (missing: number, total: number) => `ناقص ${missing} من ${total}`,
    complete: 'اكتملت الأوراق',
    add: 'إضافة',
    replace: 'استبدال',
    addLabel: (name: string) => `إضافة ${name}`,
    replaceLabel: (name: string) => `استبدال ${name}`,
    uploading: 'جارٍ الرفع',
    progress: (name: string) => `رفع ${name}`,
    count: (count: number) => (count === 1 ? 'ملف واحد' : count === 2 ? 'ملفان' : count <= 10 ? `${count} ملفات` : `${count} ملفاً`),
    files: (name: string) => `ملفات ${name}`,
  },
  en: {
    states: { missing: 'Missing', uploaded: 'Uploaded', accepted: 'Accepted' },
    summary: (missing: number, total: number) => `${missing} of ${total} missing`,
    complete: 'All papers are in',
    add: 'Add',
    replace: 'Replace',
    addLabel: (name: string) => `Add ${name}`,
    replaceLabel: (name: string) => `Replace ${name}`,
    uploading: 'Uploading',
    progress: (name: string) => `Uploading ${name}`,
    count: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    files: (name: string) => `${name} files`,
  },
} as const;

const TONES: Record<PaperState, StatusTone> = { missing: 'danger', uploaded: 'sand', accepted: 'success' };

/**
 * P9.1: the required papers with their state and "ناقص 2 من 4"; each row has its own add button, and its files show
 * in the row with progress, retry and preview (P9.3, P9.4).
 */
export function FilesChecklist({
  items,
  onAdd,
  onRetry,
  title,
  context,
  accept = 'image/*,application/pdf',
  resolveUrl,
  download,
}: FilesChecklistProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const titleId = useId();
  const missing = items.filter((item) => item.state === 'missing').length;
  const [openId, setOpenId] = useState<string | null>(null);
  const open = items.flatMap((item) => item.files ?? []).find((file) => file.id === openId && canOpenFile(file, resolveUrl)) ?? null;

  return (
    <section className="standard-files-checklist" dir={standardDirection(language)} aria-labelledby={titleId}>
      <div className="standard-files-checklist__top">
        <div>
          <h3 id={titleId} className="standard-files-checklist__title">{title}</h3>
          {context && <p className="standard-files-checklist__context">{context}</p>}
        </div>
        <StatusChip tone={missing ? 'danger' : 'success'}>
          {missing ? <Num>{text.summary(missing, items.length)}</Num> : text.complete}
        </StatusChip>
      </div>
      <div className="standard-files-checklist__bars" aria-hidden="true">
        {items.map((item) => <span key={item.key} className={`standard-files-checklist__bar standard-files-checklist__bar--${item.state}`} />)}
      </div>
      <ul className="standard-files-checklist__list">
        {items.map((item) => {
          const uploading = item.progress !== undefined;
          const canAdd = !uploading && item.state !== 'accepted';
          const files = item.files ?? [];
          const adds = item.multiple || item.state === 'missing';
          const StateIcon = item.state === 'accepted' ? icons.done : item.state === 'uploaded' ? icons.time : icons.alert;
          return (
            <li key={item.key} className={`standard-files-checklist__row standard-files-checklist__row--${item.state}`} data-state={item.state}>
              <span className={`standard-files-checklist__icon standard-files-checklist__icon--${item.state}`}><StateIcon /></span>
              <div className="standard-files-checklist__text">
                <div className="standard-files-checklist__name-line">
                  <span className="standard-files-checklist__name">{item.label}</span>
                  <StatusChip tone={TONES[item.state]}>{text.states[item.state]}</StatusChip>
                </div>
                {files.length > 0 && <span className="standard-files-checklist__count"><Num>{text.count(files.length)}</Num></span>}
                {uploading
                  ? (
                    <>
                      <span className="standard-files-checklist__note">{text.uploading} <Num>{`${progressPercent(item.progress)}%`}</Num></span>
                      <UploadProgress progress={item.progress} label={text.progress(item.label)} />
                    </>
                  )
                  : item.note && <span className="standard-files-checklist__note">{item.note}</span>}
                {item.error && !uploading && <span className="standard-files-checklist__error" role="alert">{item.error}</span>}
                {files.length > 0 && (
                  <ul className="standard-file-list standard-files-checklist__files" aria-label={text.files(item.label)}>
                    {files.map((file) => (
                      <FileRow
                        key={file.id}
                        file={file}
                        onOpen={canOpenFile(file, resolveUrl) ? () => setOpenId(file.id) : undefined}
                        onRetry={() => onRetry(item.key, file.id)}
                      />
                    ))}
                  </ul>
                )}
              </div>
              {canAdd && (
                <FileInputLabel
                  className="standard-button standard-button--secondary standard-file-button standard-files-checklist__add"
                  accept={accept}
                  multiple={item.multiple}
                  ariaLabel={adds ? text.addLabel(item.label) : text.replaceLabel(item.label)}
                  onAdd={(picked) => onAdd(item.key, picked)}
                >
                  {adds && <icons.plus />}
                  <span aria-hidden="true">{adds ? text.add : text.replace}</span>
                </FileInputLabel>
              )}
            </li>
          );
        })}
      </ul>
      <FilePreview file={open} onClose={() => setOpenId(null)} resolveUrl={resolveUrl} download={download} />
    </section>
  );
}
