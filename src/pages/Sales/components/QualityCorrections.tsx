/**
 * My Work: the employee's own quality reviews with corrections to read
 * (Level Zero phase 5). Acknowledging records that the correction was read.
 * Hidden when there is nothing open (or the reviews are unavailable).
 */
import { useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { RUBRIC, acknowledgeReview, loadMyReviews, type MyReview } from '@/lib/levelZero/report';
import '../levelZero.css';

export default function QualityCorrections({ isAr }: { isAr: boolean }) {
  const [reviews, setReviews] = useState<MyReview[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void loadMyReviews().then(setReviews).catch(() => setReviews([])); }, []);
  const open = reviews.filter((r) => r.status === 'open' && (r.corrections || Object.values(r.scores).includes('fail')));
  if (!open.length) return null;
  const ack = async (id: string) => {
    setBusy(id); setError('');
    try { await acknowledgeReview(id); setReviews((list) => list.map((r) => (r.id === id ? { ...r, status: 'acknowledged' } : r))); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  return (
    <section className="lz-scope alk-panel" aria-label={isAr ? 'تصحيحات الجودة' : 'Quality corrections'}>
      <h3 className="flex items-center gap-2"><ClipboardCheck size={18} />{isAr ? 'تصحيحات من مراجعة الجودة' : 'Corrections from your quality reviews'}</h3>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="lz-list">
        {open.map((r) => (
          <div key={r.id} className="lz-row">
            <span>
              <strong>{r.subject_kind === 'call' ? (isAr ? 'مكالمة' : 'Call') : (isAr ? 'محادثة' : 'Conversation')}{r.client_name ? ` · ${r.client_name}` : ''}</strong>
              <small>{RUBRIC.filter(([k]) => r.scores[k] === 'fail').map(([, en, ar]) => (isAr ? ar : en)).join(isAr ? '، ' : ', ') || (isAr ? 'ملاحظات' : 'Notes')}</small>
              {r.corrections && <small>{r.corrections}</small>}
              <small>{isAr ? 'المراجِع: ' : 'Reviewer: '}{r.reviewer ? (isAr ? r.reviewer.ar : r.reviewer.en) : '—'}</small>
            </span>
            <button type="button" className="alk-secondary" disabled={busy === r.id} onClick={() => void ack(r.id)}>{isAr ? 'اطلعت عليها' : 'I have read this'}</button>
          </div>
        ))}
      </div>
    </section>
  );
}
