/**
 * «تعديل الصورة»: light, contrast, warmth, saturation and straightening, on the picture's own pixels in the browser
 * (src/lib/marketingContent/picture.ts). Nothing is painted in, so the property stays as it is. Saving uploads the
 * result as a new file and records it as a new version of the same picture: same project, client and rights, its parent
 * the picture it was made from, and the edit kept with it. The original is never changed.
 */
import { useEffect, useRef, useState } from 'react';
import { signViewUrl, uploadFile } from '@/lib/files/client';
import { contentApi, type PictureEdit } from '@/lib/marketingContent/api';
import { adjustPixels, autoEdit, cleanEdit, isNoEdit, keptScale, LIMITS, NO_EDIT } from '@/lib/marketingContent/picture';
import { failureText } from '@/lib/marketingContent/words';
import { Button } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { RangeField } from '@/components/ui/standard/RangeField';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import './content.css';

const PREVIEW_MAX = 900;

/** Draws the picture turned and cropped, then adjusted, onto a canvas of at most `max` pixels on its long side. */
function render(img: HTMLImageElement, edit: PictureEdit, canvas: HTMLCanvasElement, max: number) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const fit = Math.min(1, max / Math.max(w, h));
  const kept = keptScale(w, h, edit.angle);
  canvas.width = Math.max(1, Math.round(w * kept * fit));
  canvas.height = Math.max(1, Math.round(h * kept * fit));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((edit.angle * Math.PI) / 180);
  ctx.drawImage(img, (-w * fit) / 2, (-h * fit) / 2, w * fit, h * fit);
  ctx.restore();
  if (edit.light || edit.contrast || edit.warmth || edit.saturation) {
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    adjustPixels(data.data, edit);
    ctx.putImageData(data, 0, 0);
  }
}

export function PictureEditor({ fileId, assetId, title, onClose, onSaved }: {
  fileId: string; assetId: string; title: string; onClose: () => void; onSaved: () => void;
}) {
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [mime, setMime] = useState('image/jpeg');
  const [loadFailed, setLoadFailed] = useState(false);
  const [edit, setEdit] = useState<PictureEdit>(NO_EDIT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { url, mime_type } = await signViewUrl(fileId);
        const picture = new Image();
        picture.crossOrigin = 'anonymous';
        picture.onload = () => { if (live) { setImg(picture); setMime(mime_type === 'image/png' ? 'image/png' : 'image/jpeg'); } };
        picture.onerror = () => { if (live) setLoadFailed(true); };
        picture.src = url;
      } catch { if (live) setLoadFailed(true); }
    })();
    return () => { live = false; };
  }, [fileId]);

  useEffect(() => { if (img && canvas.current) render(img, edit, canvas.current, PREVIEW_MAX); }, [img, edit]);

  const set = (k: keyof typeof LIMITS) => (v: number) => setEdit((old) => cleanEdit({ ...old, [k]: v, auto: false }));
  const auto = () => {
    if (!img) return;
    const probe = document.createElement('canvas');
    render(img, NO_EDIT, probe, 256);
    const ctx = probe.getContext('2d');
    if (!ctx) return;
    setEdit({ ...autoEdit(ctx.getImageData(0, 0, probe.width, probe.height).data), angle: edit.angle });
  };

  async function save() {
    if (!img) return;
    setBusy(true); setError('');
    try {
      const full = document.createElement('canvas');
      render(img, edit, full, Math.max(img.naturalWidth, img.naturalHeight));
      const blob = await new Promise<Blob | null>((resolve) => full.toBlob(resolve, mime, 0.92));
      if (!blob) throw new Error('encode');
      const base = title.replace(/\.[a-z0-9]+$/i, '') || 'picture';
      const file = new File([blob], `${base}-edited.${mime === 'image/png' ? 'png' : 'jpg'}`, { type: mime });
      const uploaded = await uploadFile(file);
      await contentApi.addVersion(assetId, uploaded.id, edit);
      onSaved();
    } catch (e) {
      setError(failureText(e, lang, ['لم تُحفظ النسخة الجديدة. الصورة الأصلية لم تتغير؛ أعد المحاولة.', 'The new version was not saved. The original is unchanged; try again.']));
    } finally { setBusy(false); }
  }

  const sliders: { k: keyof typeof LIMITS; ar: string; en: string; step: number; unit?: string }[] = [
    { k: 'light', ar: 'الإضاءة', en: 'Light', step: 1 },
    { k: 'contrast', ar: 'التباين', en: 'Contrast', step: 1 },
    { k: 'warmth', ar: 'الدفء', en: 'Warmth', step: 1 },
    { k: 'saturation', ar: 'تشبّع الألوان', en: 'Saturation', step: 1 },
    { k: 'angle', ar: 'الاستقامة', en: 'Straighten', step: 0.5, unit: '°' },
  ];
  const signed = (v: number, unit = '') => `${v > 0 ? '+' : ''}${v}${unit}`;

  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={t('تعديل الصورة', 'Edit the picture')} size="wide" replace
      primary={{ label: t('حفظ نسخة جديدة', 'Save as a new version'), onClick: save, busy,
        disabledReason: !img ? t('انتظر حتى تُحمَّل الصورة.', 'Wait for the picture to load.') : isNoEdit(edit) ? t('عدّل شيئًا أولًا.', 'Change something first.') : undefined }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      <div className="mct-editor">
        <div className="mct-editor__stage">
          {loadFailed
            ? <p className="mct-error" role="alert">{t('تعذّر فتح الصورة. أغلق وأعد المحاولة.', 'The picture could not be opened. Close and try again.')}</p>
            : img ? <canvas ref={canvas} role="img" aria-label={t(`معاينة ${title} بعد التعديل`, `Preview of ${title} after the edit`)} />
              : <LoadingShapes variant="record-body" />}
        </div>
        <div className="mct-editor__controls">
          <p className="mct-note">{t('تعديلات على ضوء الصورة وألوانها واستقامتها فقط؛ لا يُضاف إليها شيء ولا يُحذف منها، فيبقى العقار كما هو. تُحفظ نسخة جديدة وتبقى الأصلية.',
            'Light, colour and straightening only: nothing is added or removed, so the property stays as it is. A new version is saved and the original stays.')}</p>
          <Button tone="secondary" onClick={auto} disabledReason={!img ? t('انتظر حتى تُحمَّل الصورة.', 'Wait for the picture to load.') : undefined}>{t('تحسين تلقائي', 'Auto improve')}</Button>
          {sliders.map((x) => (
            <RangeField key={x.k} label={t(x.ar, x.en)} value={edit[x.k]} min={-LIMITS[x.k]} max={LIMITS[x.k]} step={x.step}
              valueText={signed(edit[x.k], x.unit)} minText={signed(-LIMITS[x.k], x.unit)} maxText={signed(LIMITS[x.k], x.unit)}
              onChange={set(x.k)} disabled={!img || busy} />
          ))}
          <Button tone="quiet" onClick={() => setEdit(NO_EDIT)} disabledReason={isNoEdit(edit) ? t('لا تعديل بعد.', 'Nothing is changed yet.') : busy ? t('انتظر حتى ينتهي الحفظ.', 'Wait for the save to finish.') : undefined}>{t('إرجاع الأصل', 'Back to the original')}</Button>
          {error && <p className="mct-error" role="alert">{error}</p>}
        </div>
      </div>
    </Overlay>
  );
}
