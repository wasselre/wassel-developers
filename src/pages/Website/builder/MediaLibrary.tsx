/**
 * The site's media library: every photo, PDF and video uploaded for the site, ready to
 * reuse in any block. Photos are resized in the browser (a full copy and a small one for
 * phones); a description in both languages is what screen readers and search engines read.
 */
import { useCallback, useEffect, useState } from 'react';
import { FileText, Film, ImageUp, Loader2, Trash2 } from 'lucide-react';
import type { MediaKind } from '@/lib/site/blocks';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { Button, inputClass } from '@/pages/Settings/Workspaces/ui';
import type { MediaItem, WebsiteApi } from '@/lib/website/client';
import { errorText, tFor } from '../parts';
import './builder.css';

// P3: the library is the standard Overlay (one accessible dialog above the full-screen builder, focus trap, Escape, focus back).
export default function MediaLibrary({ api, open, accept, isAr, canUpload, onClose, onPick }: {
  api: WebsiteApi; open: boolean; accept: MediaKind; isAr: boolean; canUpload: boolean; onClose: () => void; onPick: (path: string) => void;
}) {
  const t = tFor(isAr);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [failures, setFailures] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<MediaItem | null>(null);
  const [more, setMore] = useState(false);
  // Deleting asks in place, so no second dialog opens over this one; the question stays until the delete really happened.
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');

  const load = useCallback(async (before?: MediaItem) => {
    const { media } = await api.mediaList(accept, before);
    setItems((x) => (before ? [...x, ...media] : media));
    setMore(media.length === 60);
  }, [api, accept]);
  const first = useCallback(async () => {
    setStatus('loading');
    try { await load(); setStatus('ready'); }
    catch (e) { console.error('[website] media library', e); setError(errorText(isAr, e)); setFailures((n) => n + 1); setStatus('failed'); throw e; }
  }, [load, isAr]);
  useEffect(() => { if (open) { setChosen(null); setConfirmPath(null); setDeleteError(''); setError(''); first().catch(() => {}); } }, [open, first]);
  const loadMore = async () => {
    setBusy(true); setError('');
    try { await load(items[items.length - 1]); } catch (e) { setError(errorText(isAr, e)); } finally { setBusy(false); }
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setError('');
    try {
      const added: MediaItem[] = [];
      for (const file of Array.from(files).slice(0, 20)) added.push(accept === 'image' ? await api.uploadImage(file) : await api.uploadFile(file));
      setItems((x) => [...added, ...x]);
      if (added.length === 1) setChosen(added[0]!);
    } catch (e) {
      console.error('[website] upload', e);
      setError(errorText(isAr, e));
    } finally { setBusy(false); }
  };

  const remove = async (item: MediaItem) => {
    setBusy(true); setDeleteError('');
    try {
      await api.mediaDelete(item);
      setItems((x) => x.filter((m) => m.path !== item.path));
      setChosen(null); setConfirmPath(null);
    } catch (e) { setDeleteError(errorText(isAr, e)); }
    finally { setBusy(false); }
  };

  const saveAlt = async (item: MediaItem, patch: Partial<MediaItem>) => {
    try {
      const { media } = await api.mediaUpdate(item.path, patch);
      setItems((x) => x.map((m) => (m.path === media.path ? media : m)));
      setChosen(media);
    } catch (e) { setError(errorText(isAr, e)); }
  };

  const types = accept === 'image' ? 'image/png,image/jpeg,image/webp' : accept === 'doc' ? 'application/pdf' : 'video/mp4';
  const title = accept === 'image' ? t('الصور', 'Photos') : accept === 'doc' ? t('ملفات PDF', 'PDF files') : t('الفيديو', 'Videos');
  const nameOf = (m: MediaItem) => (isAr ? m.alt_ar : m.alt_en) || m.name;
  return (
    <Overlay open={open} onClose={onClose} title={title} size="wide" phonePresentation="full-screen" closeBlocked={busy}
      closeDisabledReason={t('انتظر حتى ينتهي العمل الجاري', 'Wait for the current work to finish')}
      primary={{ label: t('استخدام المختار', 'Use the chosen one'), onClick: () => { if (chosen) onPick(chosen.path); },
        disabledReason: busy ? t('انتظر حتى ينتهي العمل الجاري', 'Wait for the current work to finish') : confirmPath ? t('أكمل سؤال الحذف أولًا', 'Finish the delete question first') : !chosen ? t('اختر ملفًا أولًا', 'Choose a file first') : undefined }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, disabledReason: busy ? t('انتظر حتى ينتهي العمل الجاري', 'Wait for the current work to finish') : undefined }}>
      {status === 'loading' ? <LoadingShapes variant="cards" label={t('جارٍ تحميل الملفات', 'Loading the files')} />
        : status === 'failed' ? <FailedState message={error} onRetry={first} attempt={failures} />
        : <div className="website-builder grid gap-3">
          {error && <p role="alert" className="text-sm text-brand-earth">{error}</p>}
          {canUpload && <label className="inline-flex items-center gap-1.5 px-3 min-h-11 sm:min-h-10 rounded-xl text-sm font-semibold bg-white border border-sand cursor-pointer w-fit focus-within:ring-2 focus-within:ring-copper">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <ImageUp size={15} />}{t('رفع من الجهاز (حتى 20 ملفًا)', 'Upload from this device (up to 20 files)')}
            <input type="file" multiple accept={types} className="sr-only" disabled={busy} aria-label={t('رفع ملفات من الجهاز', 'Upload files from this device')} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
          </label>}
          {accept === 'image' && <p className="text-xs text-charcoal/50">{t('تُصغَّر الصور تلقائيًا (حتى 2000 بكسل) مع نسخة صغيرة للجوال.', 'Photos are resized automatically (up to 2000 px) with a small copy for phones.')}</p>}
          <div className="grid md:grid-cols-[1fr_260px] gap-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 content-start max-h-[55vh] overflow-y-auto">
              {items.map((m) => (
                <button key={m.path} type="button" aria-pressed={chosen?.path === m.path} aria-label={nameOf(m)} disabled={busy}
                  onClick={() => { setChosen(m); setConfirmPath(null); setDeleteError(''); }} onDoubleClick={() => !busy && onPick(m.path)}
                  className={`relative aspect-[4/3] min-h-11 rounded-lg overflow-hidden border-2 ${chosen?.path === m.path ? 'border-copper' : 'border-transparent'} bg-sand/10`}>
                  {m.kind === 'image'
                    ? <img src={(api.mediaUrl(m.path) ?? '').replace(/\.webp$/, '-sm.webp')} alt="" loading="lazy" className="w-full h-full object-cover" />
                    : <span className="absolute inset-0 grid place-items-center text-charcoal/60 p-2 text-center text-[11px]">{m.kind === 'doc' ? <FileText size={26} /> : <Film size={26} />}<span className="truncate w-full">{m.name}</span></span>}
                </button>
              ))}
              {!items.length && <div className="col-span-full"><EmptyState message={t('لا توجد ملفات بعد. ارفع أول ملف.', 'Nothing here yet. Upload the first file.')} /></div>}
              {more && <button type="button" disabled={busy} className="col-span-full min-h-11 sm:min-h-10 text-sm font-semibold text-copper" onClick={() => void loadMore()}>{t('المزيد', 'More')}</button>}
            </div>
            {chosen && <div className="grid gap-3 content-start text-sm">
              {chosen.kind === 'image' && <img src={api.mediaUrl(chosen.path) ?? ''} alt="" className="w-full rounded-lg border border-sand" />}
              <p className="text-xs text-charcoal/50 break-all">{chosen.name}{chosen.width ? ` · ${chosen.width}×${chosen.height}` : ''}</p>
              {chosen.kind === 'image' && canUpload && <>
                <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{t('وصف الصورة بالعربية', 'Description in Arabic')}
                  <input className={inputClass} dir="rtl" defaultValue={chosen.alt_ar} key={`${chosen.path}-ar`} disabled={busy} onBlur={(e) => e.target.value !== chosen.alt_ar && void saveAlt(chosen, { alt_ar: e.target.value })} /></label>
                <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{t('وصف الصورة بالإنجليزية', 'Description in English')}
                  <input className={inputClass} dir="ltr" defaultValue={chosen.alt_en} key={`${chosen.path}-en`} disabled={busy} onBlur={(e) => e.target.value !== chosen.alt_en && void saveAlt(chosen, { alt_en: e.target.value })} /></label>
              </>}
              {canUpload && (confirmPath === chosen.path
                ? <div role="group" aria-label={t('تأكيد حذف الملف', 'Confirm deleting the file')} className="grid gap-2 border border-sand bg-white rounded-xl p-3">
                  <p className="text-sm text-charcoal">{t('سيختفي الملف من كل صفحة تستخدمه، ولا يعود بعد الحذف.', 'The file disappears from every page that uses it and cannot be brought back.')}</p>
                  {deleteError && <p role="alert" className="text-sm text-brand-earth">{deleteError}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button tone="danger" disabled={busy} onClick={() => void remove(chosen)}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}{deleteError ? t('أعد محاولة الحذف', 'Try the delete again') : t('حذف الملف', 'Delete the file')}</Button>
                    <Button tone="secondary" disabled={busy} onClick={() => { setConfirmPath(null); setDeleteError(''); }}>{t('إلغاء', 'Cancel')}</Button>
                  </div>
                </div>
                : <Button tone="danger" disabled={busy} onClick={() => { setConfirmPath(chosen.path); setDeleteError(''); }}><Trash2 size={15} />{t('حذف الملف', 'Delete the file')}</Button>)}
            </div>}
          </div>
        </div>}
    </Overlay>
  );
}
