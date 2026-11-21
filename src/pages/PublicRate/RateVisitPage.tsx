import { companyLogoUrl, useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName } from '@/lib/companyProfile/format';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Star, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { customerStandardStyle, useCustomerTheme, useCustomerFence, customerReadFailure } from '../public/CustomerStandard';

export interface VisitContext { project_name: string | null; visit_date: string | null }
export interface RateVisitApi { context: (token: string) => Promise<VisitContext | null>; submit: (token: string, rating: number) => Promise<boolean> }
const liveApi: RateVisitApi = {
  context: async (token) => { if (!supabase) return null; const { data, error } = await supabase.rpc('get_visit_for_rating', { p_token: token }); if (error) throw error; return (Array.isArray(data) ? data[0] : data) as VisitContext | null; },
  submit: async (token, rating) => { if (!supabase) throw new Error('unavailable'); const { data, error } = await supabase.rpc('submit_visit_rating', { p_token: token, p_rating: rating }); if (error) throw error; return Boolean((data as { ok?: boolean } | null)?.ok); },
};
const STR = {
  title: { ar: 'كيف كانت تجربة زيارتك؟', en: 'How was your visit experience?' },
  subtitle: { ar: 'يسعدنا تقييمك من 1 إلى 5', en: 'Please rate it from 1 to 5' },
  visitTo: { ar: 'زيارة مشروع', en: 'Visit to' },
  on: { ar: 'بتاريخ', en: 'on' },
  submit: { ar: 'إرسال التقييم', en: 'Submit rating' },
  thanks: { ar: 'شكرًا لك! تم استلام تقييمك.', en: 'Thank you! Your rating has been received.' },
  notfound: { ar: 'هذا الرابط غير صالح أو منتهي الصلاحية.', en: 'This link is invalid or has expired.' },
  error: { ar: 'تعذّر إرسال التقييم، يرجى المحاولة مرة أخرى.', en: 'Could not submit your rating — please try again.' },
  loading: { ar: 'جارٍ التحميل…', en: 'Loading…' },
} as const;

/** The same anonymous RPCs and 1–5 score; no guest information or secret-link drafts are stored. */
export default function RateVisitPage({ api = liveApi }: { api?: RateVisitApi } = {}) {
  const { token = '' } = useParams<{ token: string }>();
  return <RatingForToken key={token} token={token} api={api} />;
}
function RatingForToken({ token, api }: { token: string; api: RateVisitApi }) {
  const isAr = useAppStore((state) => state.language === 'ar'), current = useCustomerFence(token);
  const tr = (key: keyof typeof STR) => isAr ? STR[key].ar : STR[key].en;
  const company = useCompanyProfile(), logo = companyLogoUrl(company), companyName = companyDisplayName(company, isAr ? 'ar' : 'en');
  useCustomerTheme(company);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'submitting' | 'done' | 'not-found' | 'read-error' | 'submit-error'>('loading');
  const [context, setContext] = useState<VisitContext | null>(null), [rating, setRating] = useState(0), [attempt, setAttempt] = useState(0);
  const request = useRef(0), operation = useRef(false);
  useEffect(() => { document.documentElement.dir = isAr ? 'rtl' : 'ltr'; document.documentElement.lang = isAr ? 'ar' : 'en'; }, [isAr]);
  const load = async () => {
    const id = ++request.current; if (!token) { setPhase('not-found'); return true; }
    try {
      const row = await api.context(token); if (!current() || request.current !== id) return false;
      setContext(row); setPhase(row ? 'ready' : 'not-found'); return true;
    } catch { if (current() && request.current === id) { setPhase('read-error'); setAttempt((value) => value + 1); } return false; }
  };
  useEffect(() => { void load(); return () => { request.current += 1; }; }, [token]);
  const submit = async () => {
    if (!current() || !token || operation.current || !Number.isInteger(rating) || rating < 1 || rating > 5 || !['ready', 'submit-error'].includes(phase)) return false;
    operation.current = true; setPhase('submitting');
    try { const ok = await api.submit(token, rating); if (!current()) return false; if (!ok) throw new Error('rating_refused'); setPhase('done'); return true; }
    catch { if (current()) { setPhase('submit-error'); setAttempt((value) => value + 1); } return false; }
    finally { operation.current = false; }
  };
  const date = context?.visit_date ? new Date(context.visit_date) : null;
  const visitDate = date && Number.isFinite(date.getTime()) ? formatDate(toDateValue(date), new Date(), isAr ? 'ar' : 'en') : '';
  const ready = ['ready', 'submitting', 'submit-error'].includes(phase);
  return <div className="customer-standard min-h-screen flex flex-col bg-cream-light" style={customerStandardStyle(company)}>
    <header className="px-6 py-6 flex justify-center">{logo ? <img src={logo} alt={companyName} className="h-12" /> : <span>{companyName}</span>}</header>
    <main className="flex-1 flex items-center justify-center px-4 pb-12"><section className="customer-panel max-w-md text-center grid gap-4">
      <h1>{tr('title')}</h1>
      {phase === 'loading' && <LoadingShapes variant="cards" />}
      {phase === 'not-found' && <p>{tr('notfound')}</p>}
      {phase === 'read-error' && <FailureBanner placement="in-place" message={customerReadFailure(isAr)} attempt={attempt} onRetry={async () => { if (!await load()) throw new Error('rating_read_refused'); }} />}
      {phase === 'done' && <div role="status"><CheckCircle2 size={32} aria-hidden /><p>{tr('thanks')}</p></div>}
      {ready && <>
        <p>{tr('subtitle')}</p>
        {(context?.project_name || visitDate) && <p>{context?.project_name && <>{tr('visitTo')} {context.project_name}</>}{context?.project_name && visitDate && ' · '}{visitDate && <>{tr('on')} {visitDate}</>}</p>}
        <div className="flex justify-center gap-2" dir="ltr" aria-hidden>{[1, 2, 3, 4, 5].map((value) => <Star key={value} size={24} style={{ color: 'var(--color-copper)' }} fill={value <= rating ? 'currentColor' : 'none'} />)}</div>
        <ChoiceButtons label={isAr ? 'تقييمك' : 'Your rating'} value={String(rating)} options={[1, 2, 3, 4, 5].map((value) => ({ value: String(value), label: `${value} / 5`, disabled: phase === 'submitting' }))} onChange={(value) => setRating(Number(value))} />
        {phase === 'submit-error' && <FailureBanner placement="in-place" message={tr('error')} attempt={attempt} onRetry={async () => { if (!await submit()) throw new Error('rating_retry_refused'); }} />}
        <div className="customer-controls"><Button fullWidth busy={phase === 'submitting'} disabled={rating < 1 || phase === 'submitting'} onClick={() => submit()}>{tr('submit')}</Button></div>
      </>}
    </section></main>
  </div>;
}
