/**
 * One inspection on a phone: each checklist item's condition, its reading, its photos.
 * The database decides when it is complete (app_private.pm_inspection_missing), the same
 * rule however it is called (scenario PM10).
 */
import { useContext, useState } from 'react';
import { Camera, CheckCircle2 } from 'lucide-react';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { CONDITIONS, word } from '@/lib/propertyManagement/labels';
import { Loading, Pill, Refusal, text, useAct, useIsAr, usePmLoad, useT } from './parts';

interface Item { key: string; label_ar: string; label_en: string; photo_required: boolean; reading: boolean }

export default function InspectionPanel({ id, onDone }: { id: string; onDone: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: i, error, reload } = usePmLoad((a) => a.inspection(id), [id]);
  const [results, setResults] = useState<Record<string, { condition?: string; note?: string; reading?: string }>>({});
  const [outcome, setOutcome] = useState('');
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!i) return <Loading />;
  const items = i.items as Item[];
  const saved = (i.results ?? {}) as Record<string, { condition?: string; note?: string; reading?: string }>;
  const photos = (i.photos as Row[]) ?? [];
  const missing = (i.missing as string[]) ?? [];
  const value = (k: string) => ({ ...saved[k], ...results[k] });
  const open = i.status === 'open' && Boolean(i.can_edit);
  const upload = async (key: string, file: File) => {
    await act(async () => { const fileId = await api.upload(file); await api.inspectionAction('photo_link', { id, item_key: key, file_id: fileId }); }, reload);
  };
  return <div className="space-y-3 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="text-[#6B4226]">{text(i.kind) === 'move_in' ? t('فحص الاستلام', 'Move-in inspection') : text(i.kind) === 'move_out' ? t('فحص التسليم', 'Move-out inspection') : t('فحص دوري', 'Routine inspection')}</strong>
      <span className="text-xs text-charcoal/60">{text(i.unit)} · {t('نسخة القائمة', 'Checklist version')} {String(i.template_version)}</span>
      <Pill tone={i.status === 'completed' ? 'good' : 'warn'} text={i.status === 'completed' ? t('مكتمل', 'Completed') : t('مفتوح', 'Open')} />
    </div>
    <ul className="space-y-2">{items.map((it) => {
      const v = value(it.key);
      const its = photos.filter((p) => p.item_key === it.key);
      return <li key={it.key} className="rounded-lg border border-[#e3ccb855] p-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-xs">{isAr ? it.label_ar : it.label_en}</strong>
          {it.photo_required && <Pill tone={its.length > 0 ? 'good' : 'warn'} text={t(`صورة مطلوبة · ${its.length}`, `Photo required · ${its.length}`)} />}
        </div>
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <select className="form-input text-xs" disabled={!open} value={v.condition ?? ''} aria-label={t('الحالة', 'Condition')}
            onChange={(e) => setResults((r) => ({ ...r, [it.key]: { ...value(it.key), condition: e.target.value } }))}>
            <option value="">{t('الحالة', 'Condition')}</option>{Object.keys(CONDITIONS).map((c) => <option key={c} value={c}>{word(CONDITIONS, c, isAr)}</option>)}
          </select>
          {it.reading && <input className="form-input w-32 text-xs" disabled={!open} placeholder={t('القراءة', 'Reading')} value={v.reading ?? ''}
            onChange={(e) => setResults((r) => ({ ...r, [it.key]: { ...value(it.key), reading: e.target.value } }))} />}
          <input className="form-input min-w-[140px] flex-1 text-xs" disabled={!open} placeholder={t('ملاحظة', 'Note')} value={v.note ?? ''}
            onChange={(e) => setResults((r) => ({ ...r, [it.key]: { ...value(it.key), note: e.target.value } }))} />
          {open && <label className="app-secondary cursor-pointer"><Camera size={13} />{t('صورة', 'Photo')}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(it.key, f); e.target.value = ''; }} /></label>}
        </div>
      </li>;
    })}</ul>
    {open && <div className="flex flex-wrap items-end gap-2">
      <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.inspectionAction('save', { id, results }), async () => { setResults({}); await reload(); })}>{t('حفظ', 'Save')}</button>
      {i.kind === 'move_out' && <label className="grid gap-1 text-xs">{t('ما تحتاجه الوحدة بعده', 'What the unit needs next')}
        <select className="form-input text-xs" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="">—</option><option value="ready">{t('جاهزة', 'Ready')}</option><option value="cleaning">{t('تنظيف', 'Cleaning')}</option><option value="repair">{t('صيانة', 'Repair')}</option>
        </select></label>}
      <button type="button" className="app-secondary" disabled={busy}
        onClick={() => void act(async () => { if (Object.keys(results).length) await api.inspectionAction('save', { id, results }); await api.inspectionAction('complete', { id, outcome: outcome || undefined }); }, async () => { await reload(); onDone(); })}>
        <CheckCircle2 size={13} />{t('إكمال الفحص', 'Complete the inspection')}</button>
    </div>}
    {missing.length > 0 && open && <p className="text-xs text-amber-800">{t('ينقص', 'Still missing')}: {missing.map((m) => {
      // "photo:kitchen" → "Kitchen: photo", in the person's language.
      const [kind, key] = m.split(':');
      const item = items.find((it) => it.key === key);
      const what = kind === 'photo' ? t('صورة', 'photo') : kind === 'reading' ? t('القراءة', 'reading') : t('الحالة', 'condition');
      return `${item ? (isAr ? item.label_ar : item.label_en) : key}: ${what}`;
    }).join(isAr ? '، ' : ', ')}</p>}
    <Refusal text={actError} />
  </div>;
}
