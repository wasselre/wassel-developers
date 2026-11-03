/**
 * The site's media library: every photo, PDF and video uploaded for the site, ready to
 * reuse in any block. Photos are resized in the browser (a full copy and a small one for
 * phones); a description in both languages is what screen readers and search engines read.
 */
import { useCallback, useEffect, useState } from 'react';
import { FileText, Film, ImageUp, Loader2, Trash2 } from 'lucide-react';
import type { MediaKind } from '@/lib/site/blocks';
import Modal from '@/components/ui/Modal';
import { Button, inputClass } from '@/pages/Settings/Workspaces/ui';
import type { MediaItem, WebsiteApi } from '@/lib/website/client';
import { errorText, tFor } from '../parts';

export default function MediaLibrary({ api, open, accept, isAr, canUpload, onClose, onPick }: {
  api: WebsiteApi; open: boolean; accept: MediaKind; isAr: boolean; canUpload: boolean; onClose: () => void; onPick: (path: string) => void;
}) {
  const t = tFor(isAr);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<MediaItem | null>(null);
  const [more, setMore] = useState(false);

  const load = useCallback(async (before?: MediaItem) => {
    setError('');
    try {
      const { media } = await api.mediaList(accept, before);
      setItems((x) => (before ? [...x, ...media] : media));
      setMore(media.length === 60);
    } catch (e) {
      console.error('[website] media library', e);
      setError(errorText(isAr, e));
    }
  }, [api, accept, isAr]);
  useEffect(() => { if (open) { setChosen(null); void load(); } }, [open, load]);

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
    if (!window.confirm(t('سيختفي الملف من كل صفحة تستخدمه. هل تريد حذفه؟', 'The file will disappear from every page that uses it. Delete it?'))) return;
    setBusy(true); setError('');
    try { await api.mediaDelete(item); setItems((x) => x.filter((m) => m.path !== item.path)); setChosen(null); }
    catch (e) { setError(errorText(isAr, e)); }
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
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-4xl"
      footer={<div className="flex flex-wrap gap-2 justify-between w-full">
        {canUpload ? <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-white border border-sand cursor-pointer">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <ImageUp size={15} />}{t('رفع من الجهاز', 'Upload from this device')}
          <input type="file" multiple accept={types} className="sr-only" disabled={busy} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
        </label> : <span />}
        <div className="flex gap-2"><Button tone="secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</Button>
          <Button disabled={!chosen} onClick={() => chosen && onPick(chosen.path)}>{t('استخدام المختار', 'Use the chosen one')}</Button></div>
      </div>}>
      {error && <p role="alert" className="text-sm text-red-700 mb-3">{error}</p>}
      {accept === 'image' && <p className="text-xs text-charcoal/50 mb-3">{t('تُصغَّر الصور تلقائيًا (حتى 2000 بكسل) مع نسخة صغيرة للجوال.', 'Photos are resized automatically (up to 2000 px) with a small copy for phones.')}</p>}
      <div className="grid md:grid-cols-[1fr_260px] gap-4">
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 content-start max-h-[55vh] overflow-y-auto">
          {items.map((m) => (
            <button key={m.path} type="button" onClick={() => setChosen(m)} onDoubleClick={() => onPick(m.path)}
              className={`relative aspect-[4/3] rounded-lg overflow-hidden border-2 ${chosen?.path === m.path ? 'border-copper' : 'border-transparent'} bg-sand/10`}>
              {m.kind === 'image'
                ? <img src={(api.mediaUrl(m.path) ?? '').replace(/\.webp$/, '-sm.webp')} alt={isAr ? m.alt_ar : m.alt_en} loading="lazy" className="w-full h-full object-cover" />
                : <span className="absolute inset-0 grid place-items-center text-charcoal/60 p-2 text-center text-[11px]">{m.kind === 'doc' ? <FileText size={26} /> : <Film size={26} />}<span className="truncate w-full">{m.name}</span></span>}
            </button>
          ))}
          {!items.length && <p className="col-span-full text-sm text-charcoal/50 py-10 text-center">{t('لا توجد ملفات بعد. ارفع أول ملف.', 'Nothing here yet. Upload the first file.')}</p>}
          {more && <button type="button" className="col-span-full text-sm font-semibold text-copper py-2" onClick={() => void load(items[items.length - 1])}>{t('المزيد', 'More')}</button>}
        </div>
        {chosen && <div className="grid gap-3 content-start text-sm">
          {chosen.kind === 'image' && <img src={api.mediaUrl(chosen.path) ?? ''} alt="" className="w-full rounded-lg border border-sand" />}
          <p className="text-xs text-charcoal/50 break-all">{chosen.name}{chosen.width ? ` · ${chosen.width}×${chosen.height}` : ''}</p>
          {chosen.kind === 'image' && canUpload && <>
            <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{t('وصف الصورة بالعربية', 'Description in Arabic')}
              <input className={inputClass} dir="rtl" defaultValue={chosen.alt_ar} key={`${chosen.path}-ar`} onBlur={(e) => e.target.value !== chosen.alt_ar && void saveAlt(chosen, { alt_ar: e.target.value })} /></label>
            <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{t('وصف الصورة بالإنجليزية', 'Description in English')}
              <input className={inputClass} dir="ltr" defaultValue={chosen.alt_en} key={`${chosen.path}-en`} onBlur={(e) => e.target.value !== chosen.alt_en && void saveAlt(chosen, { alt_en: e.target.value })} /></label>
          </>}
          {canUpload && <Button tone="danger" onClick={() => void remove(chosen)}><Trash2 size={15} />{t('حذف الملف', 'Delete the file')}</Button>}
        </div>}
      </div>
    </Modal>
  );
}
