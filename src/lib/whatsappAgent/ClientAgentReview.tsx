import { useEffect, useRef, useState } from 'react';
import { formatRiyadhDateTime } from '@/lib/dateFormat';
import { supabase } from '@/lib/supabase';
import Button from '@/components/ui/Button';
import type { AgentFeed } from '@/pages/Settings/WhatsAppAiPage';
import { preferenceReviewLines } from './preferenceReview';
import { reviewKindLine } from './reviewKinds';
import config from '../../../config/whatsapp-agent.json';
export default function ClientAgentReview({ clientId, isAr }: {
    clientId: string;
    isAr: boolean;
}) {
    const [feed, setFeed] = useState<AgentFeed | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [answers, setAnswers] = useState<Record<string, string>>({});
    const loadVersion = useRef(0);
    const t = (en: string, ar: string) => isAr ? ar : en;
    const call = async <T,>(name: string, args: Record<string, unknown>) => {
        if (!supabase)
            throw new Error('Not configured');
        const { data, error } = await supabase.rpc(name, args);
        if (error)
            throw new Error(error.message);
        return data as T;
    };
    const load = async () => {
        const version = ++loadVersion.current;
        setError('');
        try {
            const result = await call<AgentFeed>('app_wa_agent_feed', { p_client: clientId });
            if (version === loadVersion.current) setFeed(result);
        }
        catch {
            if (version === loadVersion.current) setError(t('Agent review is not available yet, or this client is outside your access.', 'مراجعة المساعد غير متاحة بعد، أو العميل خارج صلاحيتك.'));
        }
    };
    useEffect(() => { setFeed(null); setError(''); setAnswers({}); void load(); return () => { loadVersion.current++; }; }, [clientId]);
    const action = async (name: string, args: Record<string, unknown>) => {
        setBusy(true);
        try {
            await call(name, args);
            await load();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    };
    return <section className="card p-4 mb-4 space-y-3" dir={isAr ? 'rtl' : 'ltr'}><div className="flex items-center justify-between gap-3"><h3 className="font-bold text-[#6b4226]">{t('Project assistant · team review', 'مساعد المشاريع · مراجعة الفريق')}</h3><Button variant="secondary" disabled={busy} onClick={() => void load()}>{t('Refresh', 'تحديث')}</Button></div>{!config.enabled && <p className="text-sm text-charcoal/70">{t('Prepared locally. Automated replies remain inactive.', 'مجهز محلياً. الردود الآلية غير مفعّلة.')}</p>}{error && <p className="text-sm text-charcoal/70" role="status">{error}</p>}{feed && <>
  {!feed.review.length && <p className="text-sm text-charcoal/50">{t('No open questions or review requests for this client.', 'لا توجد أسئلة أو طلبات مراجعة مفتوحة لهذا العميل.')}</p>}
  {feed.review.map(r => <article className="border border-sand rounded-xl p-3 space-y-2" key={r.id}><strong className="text-sm">{r.payload.change === 'cancel' ? t('Cancel a booked visit', 'إلغاء زيارة محجوزة') : r.payload.change === 'reschedule' ? t('Move a booked visit', 'تغيير موعد زيارة محجوزة') : ({ question: t('Question for you', 'سؤال لك'), handoff: t('Human follow-up', 'متابعة بشرية'), visit_request: t('Visit request', 'طلب زيارة'), visit_report: t('Reported visit', 'زيارة مبلّغ عنها'), preferences: t('Preference review', 'مراجعة التفضيلات'), reserve_request: t('Reservation request', 'طلب حجز'), callback_request: t('Call back at a time', 'معاودة اتصال في وقت محدد'), lead_status: t('Lead status', 'حالة العميل المحتمل') } as Record<string, string>)[r.kind]}</strong><p className="text-sm whitespace-pre-wrap">{String(r.payload.question ?? r.payload.note ?? r.payload.customer_evidence ?? '')}</p>{!!r.payload.at && <p className="text-sm">{formatRiyadhDateTime(String(r.payload.at), isAr) || String(r.payload.at)}</p>}
   {r.kind === 'preferences' && <ul className="text-sm space-y-1">{preferenceReviewLines((r.payload.changes ?? {}) as Record<string, unknown>, isAr).map(line => <li key={line}>{line}</li>)}</ul>}
   {reviewKindLine(r.kind, r.payload, isAr) && <p className="text-sm">{reviewKindLine(r.kind, r.payload, isAr)}</p>}
   {r.kind === 'preferences' && <p className="text-sm">{t('Review the stated preference change in the Preferences tab.', 'راجع التغيير المقترح في تبويب التفضيلات.')}</p>}
   {r.kind.startsWith('visit_') && <p className="text-sm">{t('Confirm or record the visit through Sales. This review does not book an appointment.', 'أكد أو سجل الزيارة من المبيعات. هذه المراجعة لا تحجز موعداً.')}</p>}
   {r.status === 'answered' ? <p className="text-sm text-[#6b4226]">{t('Factual answer saved; delivery pending.', 'الإجابة الموثقة محفوظة؛ التسليم معلق.')}</p> : <div className="flex flex-wrap items-end gap-2">{r.kind === 'question' && <><textarea className="form-input w-full" aria-label={t('Answer to relay', 'الإجابة للعميل')} value={answers[r.id] ?? ''} onChange={e => setAnswers(a => ({ ...a, [r.id]: e.target.value }))}/><Button disabled={busy || !answers[r.id]?.trim()} onClick={() => void action('app_wa_agent_review', { p_id: r.id, p_action: 'answer', p_answer: answers[r.id] })}>{t('Save answer for relay', 'حفظ الإجابة للعميل')}</Button></>}<Button variant="secondary" disabled={busy} onClick={() => void action('app_wa_agent_review', { p_id: r.id, p_action: 'handled', p_answer: null })}>{t('Mark reviewed', 'تمت المراجعة')}</Button></div>}
  </article>)}
  {feed.conversations.map(c => <div className="flex flex-wrap gap-2 items-center text-sm" key={c.session + c.chat_wid}><span>{c.status === 'active' ? t('The assistant replies in this chat', 'المساعد يرد في هذه المحادثة') : c.status === 'human' ? t('A person has this chat', 'موظف يتولى هذه المحادثة') : t('The assistant is paused in this chat', 'المساعد متوقف في هذه المحادثة')}</span><Button variant="secondary" disabled={busy || (c.status !== 'active' && !config.enabled)} onClick={() => void action('app_wa_agent_control', { p_session: c.session, p_chat: c.chat_wid, p_action: c.status === 'active' ? 'pause' : 'resume' })}>{c.status === 'active' ? t('Pause', 'إيقاف') : t('Resume for future messages', 'استئناف للرسائل القادمة')}</Button></div>)}
  {feed.deliveries.length > 0 && <p className="text-sm font-bold text-[#8e2f22]">{t('A delivery needs review. Check the original WhatsApp conversation before sending again.', 'توجد رسالة تحتاج مراجعة. راجع محادثة واتساب الأصلية قبل إعادة الإرسال.')}</p>}
  {feed.jobs.length > 0 && <p className="text-sm font-bold text-[#8e2f22]">{t('A generation job failed. The team must review it.', 'تعذر إنشاء رد. يحتاج مراجعة الفريق.')}</p>}
 </>}</section>;
}
