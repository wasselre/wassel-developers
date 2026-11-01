/**
 * Quality review form (Level Zero phase 5): the sampled call or conversation,
 * the five-point rubric (pass / fail / not applicable) and the corrections.
 * Opened from a quality_review task (all its subjects) or from the Level Zero
 * board (one assignment). The reviewer's scores are the result; the database
 * validates and completes the task when every subject of it is reviewed.
 */
import { useEffect, useState } from 'react';
import Modal from '@/components/ui/Modal';
import { RUBRIC, loadQualityQueue, reviewError, saveQualityReview, type QualityQueueItem, type Score, type Scores } from '@/lib/levelZero/report';
import '../levelZero.css';

const SCORES: Array<[Score, string, string]> = [['pass', 'Pass', 'مستوفى'], ['fail', 'Fail', 'غير مستوفى'], ['na', 'N/A', 'لا ينطبق']];

export default function QualityReviewForm({ assignmentId, taskId, isAr, onClose, onSaved, timeZone = 'Asia/Riyadh' }: {
  assignmentId?: string | null; taskId?: string | null; isAr: boolean; onClose: () => void; onSaved?: () => void;
  /** The workspace timezone (from the board); display only. */
  timeZone?: string;
}) {
  const [items, setItems] = useState<QualityQueueItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    loadQualityQueue(taskId ?? null)
      .then((q) => { if (alive) setItems(q.items.filter((i) => !assignmentId || i.assignment_id === assignmentId)); })
      .catch((e) => { if (alive) { setError(e instanceof Error ? e.message : String(e)); setItems([]); } });
    return () => { alive = false; };
  }, [assignmentId, taskId]);
  const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' }) : '—');
  return (
    <Modal open onClose={onClose} title={isAr ? 'مراجعة الجودة' : 'Quality review'} maxWidth="max-w-3xl">
      <div dir={isAr ? 'rtl' : 'ltr'} className="lz-scope grid gap-4">
        {error && <p role="alert" className="lz-banner">{error}</p>}
        {!items ? <p role="status">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p>
          : !items.length ? <p>{isAr ? 'لا توجد مراجعات بانتظارك هنا.' : 'Nothing to review here.'}</p>
          : items.map((item) => <ReviewItem key={item.assignment_id} item={item} isAr={isAr} fmt={fmt} onSaved={(saved) => {
            setItems((list) => list?.map((x) => (x.assignment_id === item.assignment_id ? { ...x, review: saved } : x)) ?? null);
            onSaved?.();
          }} />)}
      </div>
    </Modal>
  );
}

function ReviewItem({ item, isAr, fmt, onSaved }: { item: QualityQueueItem; isAr: boolean; fmt: (iso: string | null | undefined) => string; onSaved: (r: NonNullable<QualityQueueItem['review']>) => void }) {
  const [scores, setScores] = useState<Partial<Scores>>(item.review?.scores ?? {});
  const [corrections, setCorrections] = useState(item.review?.corrections ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = !!item.review;
  const s = item.subject;
  const submit = async () => {
    const problem = reviewError(scores, corrections, isAr);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try { onSaved(await saveQualityReview(item.assignment_id, scores as Scores, corrections.trim())); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <section className="app-panel" aria-label={isAr ? 'عنصر المراجعة' : 'Review item'}>
      <h3 className="flex flex-wrap items-center justify-between gap-2">
        <span>{item.subject_kind === 'call' ? (isAr ? 'مكالمة' : 'Call') : (isAr ? 'محادثة واتساب' : 'WhatsApp conversation')} · {isAr ? item.employee.ar : item.employee.en}</span>
        {done && <span className="lz-pill lz-ok">{isAr ? 'تمت المراجعة' : 'Reviewed'}</span>}
      </h3>
      <p className="text-sm">{item.client_name ?? s?.customer_phone ?? '—'} · {fmt(item.subject_at)}</p>
      {s?.kind === 'call' && (
        <dl className="grid grid-cols-2 gap-2 text-sm my-2">
          <div><dt className="text-xs opacity-60">{isAr ? 'الاتجاه' : 'Direction'}</dt><dd>{s.direction === 'outbound' ? (isAr ? 'صادرة' : 'Outbound') : (isAr ? 'واردة' : 'Inbound')}</dd></div>
          <div><dt className="text-xs opacity-60">{isAr ? 'المدة' : 'Duration'}</dt><dd>{s.duration_seconds != null ? `${Math.round(s.duration_seconds / 60)} ${isAr ? 'د' : 'min'}` : '—'}</dd></div>
          <div className="col-span-2"><dt className="text-xs opacity-60">{isAr ? 'الملخص' : 'Summary'}</dt><dd>{s.summary || (isAr ? 'لا يوجد ملخص؛ استمع للتسجيل من سجل المكالمات.' : 'No summary; listen to the recording in the call history.')}</dd></div>
        </dl>
      )}
      {s?.kind === 'conversation' && (
        <div className="lz-thread my-2" aria-label={isAr ? 'المحادثة' : 'Conversation'}>
          {(s.messages ?? []).length ? s.messages!.map((m, i) => <div key={i} className={`lz-msg ${m.direction === 'outbound' ? 'lz-out' : ''}`}><small className="block opacity-60">{fmt(m.at)}{m.by ? ` · ${m.by}` : ''}</small>{m.text || (isAr ? '(بدون نص)' : '(no text)')}</div>)
            : <p className="text-sm">{isAr ? 'لا توجد رسائل مسجلة.' : 'No captured messages.'}</p>}
        </div>
      )}
      <div className="lz-rubric" role="group" aria-label={isAr ? 'معايير الجودة' : 'Quality rubric'}>
        {RUBRIC.map(([key, en, ar]) => (
          <div key={key} className="lz-rubric-row">
            <span className="text-sm">{isAr ? ar : en}</span>
            <span className="lz-seg">{SCORES.map(([v, sen, sar]) => (
              <button key={v} type="button" disabled={done || busy} className={`lz-${v}`} aria-pressed={scores[key] === v} aria-label={`${isAr ? ar : en}: ${isAr ? sar : sen}`}
                onClick={() => setScores({ ...scores, [key]: v })}>{isAr ? sar : sen}</button>
            ))}</span>
          </div>
        ))}
      </div>
      <label className="grid gap-1 text-sm mt-3">{isAr ? 'التصحيحات (مطلوبة لكل نقطة غير مستوفاة)' : 'Corrections (required for every failed point)'}
        <textarea rows={3} maxLength={2000} disabled={done || busy} value={corrections} onChange={(e) => setCorrections(e.target.value)} className="form-input" />
      </label>
      {error && <p role="alert" className="text-sm text-red-700 mt-2">{error}</p>}
      {!done && <div className="flex justify-end mt-3"><button type="button" className="app-button" disabled={busy} onClick={() => void submit()}>{busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ المراجعة' : 'Save review')}</button></div>}
    </section>
  );
}
