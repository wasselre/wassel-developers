import { Fragment } from 'react';
import { Overlay } from './Overlay';
import { downloadFile, fileKind, fileKindWord, fileSize, type StandardFile } from './files';
import { icons } from './icons';
import { useStandardLanguage, type StandardLanguage } from './language';
import './tokens.css';
import './Files.css';

const TEXT = {
  ar: {
    download: 'تنزيل',
    noPreview: 'لا يمكن عرض هذا النوع هنا. نزّله لفتحه على جهازك.',
    unavailable: 'الملف غير متاح للعرض الآن.',
  },
  en: {
    download: 'Download',
    noPreview: 'This kind of file cannot be shown here. Download it to open it on your device.',
    unavailable: 'The file is not available to view right now.',
  },
} as const;

/** "PDF · 420 كيلوبايت", each fact isolated so Latin and numbers never reorder inside Arabic (B6.6). */
export function FileFacts({ file, language }: { file: Pick<StandardFile, 'name' | 'type' | 'size'>; language: StandardLanguage }) {
  const facts = [fileKindWord(fileKind(file), language), file.size !== undefined ? fileSize(file.size, language) : ''].filter(Boolean);
  return <>{facts.map((fact, index) => <Fragment key={fact}>{index > 0 && ' · '}<bdi>{fact}</bdi></Fragment>)}</>;
}

export interface FilePreviewProps {
  /** The file to show; null keeps the preview closed. */
  file: StandardFile | null;
  onClose: () => void;
}

/** P9.4: a file opens over the page with close and download; images and PDFs show in place, never leaving the page. */
export function FilePreview({ file, onClose }: FilePreviewProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const kind = file ? fileKind(file) : 'other';
  const url = file?.url;

  return (
    <Overlay
      open={Boolean(file)}
      onClose={onClose}
      title={file?.name ?? ''}
      phonePresentation="full-screen"
      primary={url && file ? { label: text.download, onClick: () => downloadFile(url, file.name) } : undefined}
    >
      {file && (
        <div className={`standard-file-preview standard-file-preview--${url ? kind : 'other'}`}>
          {url && kind === 'image' && <img className="standard-file-preview__image" src={url} alt={file.name} />}
          {url && kind === 'pdf' && <iframe className="standard-file-preview__pdf" src={url} title={file.name} />}
          {(!url || kind === 'other') && (
            <div className="standard-file-preview__other">
              <span className="standard-file-preview__icon"><icons.fileText /></span>
              <p className="standard-file-preview__name">{file.name}</p>
              <p className="standard-file-preview__note">{url ? text.noPreview : text.unavailable}</p>
            </div>
          )}
          <p className="standard-file-preview__details"><FileFacts file={file} language={language} /></p>
        </div>
      )}
    </Overlay>
  );
}
