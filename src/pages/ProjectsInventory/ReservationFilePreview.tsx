/**
 * A reservation file the staff must check (the client's payment receipt, a
 * paper-signed form): a thumbnail for an image, a PDF mark for a PDF, a clear
 * "view" button that opens it inside the app, and a download link.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Eye, FileText, Loader2, X } from 'lucide-react';
import ImagePreview from '@/components/ui/ImagePreview';

const PdfViewer = lazy(() => import('@/components/ui/PdfViewer'));

export interface ViewableFile { url: string; mime_type: string }

export default function ReservationFilePreview({ fileId, name, viewLabel, isAr, view, note }: {
  fileId: string; name: string; viewLabel: string; isAr: boolean; note?: string;
  /** A short-lived signed URL for the file (the caller's file access decides). */
  view: (fileId: string) => Promise<ViewableFile>;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [file, setFile] = useState<ViewableFile | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    setFile(null); setFailed(false);
    view(fileId).then((f) => { if (alive) setFile(f); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [fileId, view]);
  // While the viewer is open, Escape closes only the viewer (not the panel behind it).
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [open]);
  const image = !!file?.mime_type.startsWith('image/');
  const pdf = file?.mime_type === 'application/pdf';

  return <div className="mt-1 flex items-center gap-3 rounded-lg border border-sand/70 bg-white p-2">
    <button type="button" onClick={() => setOpen(true)} disabled={!file} aria-label={viewLabel}
      className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-sand/60 bg-cream/40">
      {!file && !failed ? <Loader2 size={16} className="animate-spin text-copper" />
        : image ? <img src={file!.url} alt="" className="h-full w-full object-cover" />
        : <FileText size={24} className="text-copper" />}
    </button>
    <div className="min-w-0 flex-1 space-y-1">
      <p className="truncate text-[12px] font-semibold text-charcoal" title={name}>{name}</p>
      {note && <p className="text-[11px] text-charcoal/55">{note}</p>}
      {failed ? <p className="text-[11px] text-red-600">{t('تعذر فتح الملف.', 'The file could not be opened.')}</p>
        : <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setOpen(true)} disabled={!file}
            className="inline-flex items-center gap-1 rounded-lg bg-[#6b4226] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"><Eye size={13} />{viewLabel}</button>
          {file && <a href={file.url} download={name} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-copper"><Download size={12} />{t('تحميل', 'Download')}</a>}
        </div>}
    </div>
    {open && file && image && <ImagePreview url={file.url} alt={name} onClose={() => setOpen(false)} />}
    {open && file && !image && (pdf ? <PdfModal url={file.url} name={name} isAr={isAr} onClose={() => setOpen(false)} />
      : <OpenOutside url={file.url} onDone={() => setOpen(false)} />)}
  </div>;
}

function PdfModal({ url, name, isAr, onClose }: { url: string; name: string; isAr: boolean; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return createPortal(<div className="fixed inset-0 z-100 flex flex-col bg-black/85" role="dialog" aria-modal="true" aria-label={name}>
    <div className="flex items-center justify-between gap-3 p-3 text-white">
      <span className="truncate text-sm">{name}</span>
      <button type="button" onClick={onClose} className="rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label={isAr ? 'إغلاق' : 'Close'}><X size={18} /></button>
    </div>
    <div className="min-h-0 flex-1 overflow-hidden bg-white">
      <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="animate-spin text-copper" /></div>}><PdfViewer url={url} isAr={isAr} /></Suspense>
    </div>
  </div>, document.body);
}

/** A file type the app cannot show (e.g. HEIC on some browsers) opens in a new tab. */
function OpenOutside({ url, onDone }: { url: string; onDone: () => void }) {
  useEffect(() => { window.open(url, '_blank', 'noopener'); onDone(); }, [url, onDone]);
  return null;
}
