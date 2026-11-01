/**
 * The board's first zone (board.attention.view): escalated alarms, overdue escalations, connection
 * faults and open rulings, live, whatever the period. "Nothing needs you" is said only when the
 * checks have really run; while calls and messages are not captured the screen says so.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, CheckCircle2, Unplug } from 'lucide-react';
import { HEALTH_LABELS } from '@/lib/levelZero/responses';
import { loadAttention, type Attention } from '@/lib/salesBoard/client';
import { attentionCount, attentionState } from '@/lib/salesBoard/labels';
import AlarmRow from './AlarmRow';

export default function AttentionZone({ isAr, timeZone, version, onChanged }: { isAr: boolean; timeZone: string; version: number; onChanged: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [data, setData] = useState<Attention | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void loadAttention().then((d) => { if (!cancelled) { setData(d); setError(''); } })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [version]);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }) : '—');
  const state = data ? attentionState(data, Date.now()) : null;
  return (
    <section className="grid gap-2" aria-label={t('What needs you now', 'ما يحتاجك الآن')}>
      <h3 className="text-base font-bold text-[#6b4226]">{t('What needs you now', 'ما يحتاجك الآن')}{data && state === 'needs_you' ? ` · ${attentionCount(data).toLocaleString(isAr ? 'ar-SA' : 'en-GB')}` : ''}</h3>
      {error && <p role="alert" className="lz-banner">{error}</p>}
      {!data && !error && <p role="status" className="app-muted">{t('Loading…', 'جارٍ التحميل…')}</p>}
      {data && !data.capture_enabled && <p className="lz-banner">{t('Calls and messages are not being captured, so nothing here covers them.', 'تسجيل المكالمات والرسائل متوقف، فلا يشملها شيء هنا.')}</p>}
      {state === 'nothing' && <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800"><CheckCircle2 size={16} />{t('Nothing needs you', 'لا شيء يحتاجك الآن')}</p>}
      {state === 'not_checked' && <p className="lz-banner">{t('The checks have not run recently, so this may be missing something.', 'لم تعمل الفحوصات مؤخراً، فقد يفوت هذا العرض شيء.')}</p>}
      {data && state === 'needs_you' && <ul className="grid gap-2">
        {data.rulings.map((a) => <AlarmRow key={a.id} alarm={a} isAr={isAr} timeZone={timeZone} answers={data.answers_enabled} onChanged={onChanged} />)}
        {data.escalations.map((a) => <AlarmRow key={a.id} alarm={a} isAr={isAr} timeZone={timeZone} answers={data.answers_enabled} onChanged={onChanged} />)}
        {data.overdue.map((o) => <li key={o.task_id} className="lz-row rounded-xl border border-[#e8d9c066] bg-white p-3">
          <span><strong>{t('Task overdue past the line', 'مهمة تأخرت عن الحد')} · {o.client_name ?? '—'}</strong>
            <small>{t('Due', 'موعدها')} {when(o.due_at)} · {o.assignee ? (isAr ? o.assignee.ar : o.assignee.en) : t('Unassigned', 'بلا مسؤول')}</small></span>
          <button type="button" className="app-secondary" aria-label={t('Open', 'فتح')} onClick={() => navigate(`/model/followups/${o.task_id}`)}><ArrowUpRight size={15} /></button>
        </li>)}
        {data.faults.channels.map((h) => <li key={h.channel_key} className="lz-row rounded-xl border border-red-200 bg-red-50 p-3">
          <span><strong className="inline-flex items-center gap-1"><Unplug size={14} />{isAr ? h.label_ar : h.label_en}</strong>
            <small>{HEALTH_LABELS[h.status][isAr ? 1 : 0]}{h.last_ok_at ? ` · ${t('last good update', 'آخر تحديث')} ${when(h.last_ok_at)}` : ''}{h.error ? ` · ${h.error}` : ''}</small></span>
        </li>)}
        {data.faults.alerts.map((a) => <li key={a.id} className="lz-row rounded-xl border border-red-200 bg-red-50 p-3">
          <span><strong className="inline-flex items-center gap-1"><Unplug size={14} />{t('System alert', 'تنبيه نظام')}</strong><small dir="ltr">{a.kind} · {when(a.created_at)}</small></span>
        </li>)}
      </ul>}
    </section>
  );
}
