import { Component, Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Overlay } from './Overlay';
import { downloadFile, fileKind, fileKindWord, fileSize, type StandardFile } from './files';
import { icons } from './icons';
import { useStandardLanguage, type StandardLanguage } from './language';
import { FailedState, LoadingShapes } from './States';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './Files.css';

/** The standard pdf.js reader, loaded only when a PDF opens (phones cannot show a PDF in an iframe). */
const PdfView = lazy(() => import('./PdfView'));

const TEXT = {
  ar: {
    download: 'تنزيل',
    noPreview: 'لا يمكن عرض هذا النوع هنا. نزّله لفتحه على جهازك.',
    unavailable: 'الملف غير متاح للعرض الآن. أعد المحاولة بعد قليل أو اطلبه من صاحبه.',
    loading: (name: string) => `جارٍ فتح ${name}`,
    openFailed: 'تعذّر فتح الملف: لا يوجد اتصال. الملف ما زال محفوظاً.',
    downloadFailed: 'لم يبدأ التنزيل: لا يوجد اتصال. اضغط «تنزيل» مرة أخرى.',
  },
  en: {
    download: 'Download',
    noPreview: 'This kind of file cannot be shown here. Download it to open it on your device.',
    unavailable: 'The file is not available to view right now. Try again shortly or ask its owner for it.',
    loading: (name: string) => `Opening ${name}`,
    openFailed: 'The file did not open: no connection. The file is still saved.',
    downloadFailed: 'The download did not start: no connection. Press “Download” again.',
  },
} as const;

/** "PDF · 420 كيلوبايت", each fact isolated so Latin and numbers never reorder inside Arabic (B6.6). */
export function FileFacts({ file, language }: { file: Pick<StandardFile, 'name' | 'type' | 'size'>; language: StandardLanguage }) {
  const facts = [fileKindWord(fileKind(file), language), file.size !== undefined ? fileSize(file.size, language) : ''].filter(Boolean);
  return <>{facts.map((fact, index) => <Fragment key={fact}>{index > 0 && ' · '}<bdi>{fact}</bdi></Fragment>)}</>;
}

/**
 * Falls back to the browser's own reader in an iframe if the reader's code itself cannot load; a PDF that cannot be
 * opened or drawn shows the reader's own failed state with "إعادة المحاولة".
 */
class PdfFallback extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function PdfPreview({ url, name, label }: { url: string; name: string; label: string }) {
  const iframe = <iframe className="standard-file-preview__pdf" src={url} title={name} />;
  return (
    <div className="standard-file-preview__pdf standard-file-preview__pdf--reader" data-pdf-reader>
      <PdfFallback fallback={iframe}>
        <Suspense fallback={<LoadingShapes variant="cards" rows={1} label={label} />}>
          <PdfView url={url} name={name} />
        </Suspense>
      </PdfFallback>
    </div>
  );
}

export interface FilePreviewProps {
  /** Replace a containing standard form while previewing; its state and focus remain intact. */
  replace?: boolean;
  /** The file to show; null keeps the preview closed. */
  file: StandardFile | null;
  onClose: () => void;
  /**
   * Gives a fresh view link when the preview opens (for example the app's signViewUrl), so links are signed per file
   * and on demand and never expire while the screen stays open. It must reject when the link could not be made.
   * Without it the file's own `url` is shown.
   */
  resolveUrl?: (file: StandardFile) => Promise<string>;
  /**
   * Saves the file without leaving the page (for example through signDownloadUrl). It must reject when the download
   * did not start. Without it the view link is downloaded.
   */
  download?: (file: StandardFile) => Promise<void>;
}

type View = { status: 'loading' } | { status: 'failed'; attempt: number } | { status: 'ready'; url: string };
type Resolved = View & { id: string };

/**
 * P9.4: a file opens over the page with close and download; images and PDFs show in place, never leaving the page.
 * PDFs use the standard PdfView, with the browser's iframe only as a fallback. The caller revokes any object URL
 * it created for a file.
 */
export function FilePreview({ file, onClose, resolveUrl, download, replace = false }: FilePreviewProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const kind = file ? fileKind(file) : 'other';
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [downloadFailure, setDownloadFailure] = useState('');
  const callbacks = useRef({ resolveUrl, download });
  callbacks.current = { resolveUrl, download };
  const request = useRef(0);
  const failures = useRef(0);

  const load = useCallback(async (target: StandardFile) => {
    const resolve = callbacks.current.resolveUrl;
    if (!resolve) return;
    const id = ++request.current;
    setResolved({ id: target.id, status: 'loading' });
    try {
      const url = await resolve(target);
      if (request.current === id) setResolved({ id: target.id, status: 'ready', url });
    } catch (reason) {
      if (request.current !== id) return;
      failures.current += 1;
      setResolved({ id: target.id, status: 'failed', attempt: failures.current });
      throw reason;
    }
  }, []);

  const current = useRef(file);
  current.current = file;
  const fileId = file?.id;
  const resolving = Boolean(resolveUrl);
  useEffect(() => {
    setDownloadFailure('');
    failures.current = 0;
    request.current += 1;
    const target = current.current;
    if (target && resolving) load(target).catch(() => undefined);
  }, [fileId, resolving, load]);

  // Without resolveUrl the file's own url is shown as it is now; with it, the link made for this file.
  const view: View | null = !file ? null
    : !resolveUrl ? { status: 'ready', url: file.url ?? '' }
      : resolved?.id === file.id ? resolved : { status: 'loading' };
  const status = view?.status ?? 'ready';

  const url = view?.status === 'ready' ? view.url || undefined : undefined;
  const canDownload = Boolean(file && (download || url));

  const save = async () => {
    if (!file) return;
    setDownloadFailure('');
    try {
      if (callbacks.current.download) await callbacks.current.download(file);
      else if (url) downloadFile(url, file.name);
    } catch (reason) {
      setDownloadFailure(userFacingMessage(reason, text.downloadFailed));
    }
  };

  let body: ReactNode = null;
  if (file) {
    if (status === 'loading') {
      body = <LoadingShapes variant="cards" rows={1} label={text.loading(file.name)} />;
    } else if (view?.status === 'failed') {
      body = <FailedState message={text.openFailed} attempt={view.attempt} onRetry={() => load(file)} />;
    } else if (url && kind === 'image') {
      body = <img className="standard-file-preview__image" src={url} alt={file.name} />;
    } else if (url && kind === 'pdf') {
      body = <PdfPreview url={url} name={file.name} label={text.loading(file.name)} />;
    } else {
      body = (
        <div className="standard-file-preview__other">
          <span className="standard-file-preview__icon"><icons.fileText /></span>
          <p className="standard-file-preview__note">{url || download ? text.noPreview : text.unavailable}</p>
        </div>
      );
    }
  }

  return (
    <Overlay
      open={Boolean(file)}
      replace={replace}
      onClose={onClose}
      title={file?.name ?? ''}
      phonePresentation="full-screen"
      primary={canDownload ? { label: text.download, onClick: save } : undefined}
    >
      {file && (
        <div className={`standard-file-preview standard-file-preview--${status !== 'ready' ? status : url ? kind : 'other'}`}>
          {body}
          {downloadFailure && <p className="standard-file-preview__failure" role="alert">{downloadFailure}</p>}
          <p className="standard-file-preview__details"><FileFacts file={file} language={language} /></p>
        </div>
      )}
    </Overlay>
  );
}
