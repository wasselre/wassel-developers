/**
 * Website → Requests: every request sent from the site (interest, visit with its chosen
 * time, call back, reservation, download), where it came from and what happened to it
 * in Sales; a refused one waits here with the reason and can be sent again. Below, the
 * owners' requests from the owners' area, answered here (the answer shows to the owner).
 * Lists follow the role's scope (own, team, all) by the owner of the request's client.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CalendarClock, MessageSquareReply, RefreshCw, Send } from 'lucide-react';
import { FIELD_NAMES, type FormField, type LeadKind } from '@/lib/site/blocks';
import { Button, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import type { LeadStatus, OwnerRequest, SiteLead, WebsiteApi } from '@/lib/website/client';
import { errorText, formatWhen, Notice, tFor } from './parts';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import type { WebsiteHandle } from './useWebsite';
import { Choose } from './builder/fields';

const KINDS: Record<LeadKind, { ar: string; en: string }> = {
  interest: { ar: 'اهتمام', en: 'Interest' }, visit: { ar: 'زيارة', en: 'Visit' }, callback: { ar: 'اتصال', en: 'Call back' },
  contact: { ar: 'رسالة', en: 'Message' }, brochure: { ar: 'تنزيل', en: 'Download' }, reservation: { ar: 'حجز', en: 'Reservation' },
};
const STATUS: Record<LeadStatus, { ar: string; en: string; cls: string }> = {
  received: { ar: 'وصل', en: 'Received', cls: 'bg-sand/40 text-(--standard-earth)' }, in_sales: { ar: 'في المبيعات', en: 'In Sales', cls: 'bg-sand-light text-charcoal' },
  needs_review: { ar: 'يحتاج مراجعة', en: 'Needs review', cls: 'bg-sand-light text-brand-earth' }, spam: { ar: 'مزعج', en: 'Spam', cls: 'bg-brand-cream text-brand-earth' },
};
const CATEGORY: Record<OwnerRequest['category'], { ar: string; en: string }> = {
  maintenance: { ar: 'صيانة', en: 'Maintenance' }, snag: { ar: 'ملاحظة استلام', en: 'Handover snag' }, question: { ar: 'سؤال', en: 'Question' },
  documents: { ar: 'مستندات', en: 'Documents' }, other: { ar: 'أخرى', en: 'Other' },
};
const OSTATUS: Record<OwnerRequest['status'], { ar: string; en: string }> = { open: { ar: 'جديد', en: 'Open' }, in_progress: { ar: 'قيد المتابعة', en: 'In progress' }, done: { ar: 'تم', en: 'Done' }, cancelled: { ar: 'أُلغي', en: 'Cancelled' } };
// The form's choices are stored as their values (api/_lib/site/layout.ts leadForm).
const PAYING: Record<string, { ar: string; en: string }> = { cash: { ar: 'كاش', en: 'Cash' }, finance: { ar: 'تمويل بنكي', en: 'Bank finance' }, unsure: { ar: 'لم يحدد بعد', en: 'Not sure yet' } };

/** One extra answer from the form, under the field's name. */
function answer(isAr: boolean, key: string, value: string): string {
  const name = FIELD_NAMES[key as FormField];
  const said = key === 'financing' && PAYING[value] ? (isAr ? PAYING[value].ar : PAYING[value].en)
    : key === 'budget' && /^\d+$/.test(value) ? Number(value).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US') : value;
  return `${name ? (isAr ? name.ar : name.en) : key}: ${said}`;
}

function OwnerRequests({ api, isAr, canManage }: { api: WebsiteApi; isAr: boolean; canManage: boolean }) {
  const t = tFor(isAr);
  const [rows, setRows] = useState<OwnerRequest[] | null>(null);
  const [status, setStatus] = useState<OwnerRequest['status'] | ''>('open');
  const [reply, setReply] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { setRows((await api.ownerRequests({ status })).requests); } catch (e) { setError(errorText(isAr, e)); } }, [api, status, isAr]);
  useEffect(() => { void load(); }, [load]);
  const update = async (r: OwnerRequest, patch: { status?: OwnerRequest['status']; reply?: string }) => {
    try { await api.ownerRequestUpdate(r.id, patch); await load(); } catch (e) { setError(errorText(isAr, e)); }
  };
  return (
    <Panel title={t('طلبات الملاك', 'Owners\' requests')} hint={t('من منطقة الملاك في الموقع. كل طلب مهمة صيانة في المبيعات أيضًا؛ ردّكم هنا يظهر للمالك.', 'From the owners\' area on the site. Each is also a maintenance task in Sales; your answer here shows to the owner.')}
      actions={<Choose label={t('عرض الطلبات بالحالة', 'Show requests by status')} value={status} onChange={(v) => setStatus(v as OwnerRequest['status'] | '')}
        options={[{ value: '', label: t('الكل', 'All') }, ...(Object.keys(OSTATUS) as OwnerRequest['status'][]).map((s) => ({ value: s, label: isAr ? OSTATUS[s].ar : OSTATUS[s].en }))]} />}>
      {error && <Notice tone="error">{error}</Notice>}
      {rows === null ? <LoadingShapes variant="list" label={t('جارٍ التحميل', 'Loading')} /> : rows.length ? <ul className="grid gap-2">{rows.map((r) => (
        <li key={r.id} className="border border-sand/60 rounded-xl p-3 bg-white grid gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm"><b>{isAr ? CATEGORY[r.category].ar : CATEGORY[r.category].en}</b>
            <span>{r.client_name}</span><span className="text-(--standard-earth)" dir="ltr">{r.client_phone}</span><span className="text-(--standard-earth)">{[r.project_name, r.unit_code].filter(Boolean).join(' · ')}</span>
            <span className="ms-auto text-sm text-(--standard-earth)">{formatWhen(isAr, r.created_at)}</span></div>
          <p className="text-sm whitespace-pre-wrap">{r.message}</p>
          {r.reply && <p className="text-sm bg-sand/15 rounded-lg px-3 py-2"><b>{t('ردّكم', 'Your answer')}:</b> {r.reply}</p>}
          {canManage && <div className="flex flex-wrap gap-2 items-center">
            <Choose label={t('حالة الطلب', 'Request status')} value={r.status} onChange={(v) => void update(r, { status: v as OwnerRequest['status'] })}
              options={(Object.keys(OSTATUS) as OwnerRequest['status'][]).map((s) => ({ value: s, label: isAr ? OSTATUS[s].ar : OSTATUS[s].en }))} />
            <input className={`${inputClass} flex-1 min-w-[200px]`} aria-label={t('ردّ يظهر للمالك', 'An answer the owner will see')} maxLength={2000} placeholder={t('ردّ يظهر للمالك', 'An answer the owner will see')} value={reply[r.id] ?? ''} onChange={(e) => setReply({ ...reply, [r.id]: e.target.value })} />
            <Button tone="secondary" disabled={!reply[r.id]?.trim()} onClick={() => void update(r, { reply: reply[r.id], status: r.status === 'open' ? 'in_progress' : r.status }).then(() => setReply({ ...reply, [r.id]: '' }))}><MessageSquareReply size={15} />{t('ردّ', 'Answer')}</Button>
          </div>}
        </li>))}</ul> : <EmptyState message={t('لا طلبات.', 'No requests.')} />}
    </Panel>
  );
}

export default function RequestsTab({ api, site, isAr }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean }) {
  const t = tFor(isAr);
  const can = site.state!.can;
  const [status, setStatus] = useState<LeadStatus | ''>(site.state!.review ? 'needs_review' : '');
  const [kind, setKind] = useState<LeadKind | ''>('');
  const [rows, setRows] = useState<SiteLead[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async (before?: SiteLead) => {
    setError('');
    try {
      const { leads } = await api.leads({ status, kind, before, limit: 50 });
      setRows((r) => (before && r ? [...r, ...leads] : leads)); setMore(leads.length === 50);
    } catch (e) { setError(errorText(isAr, e)); }
  }, [api, status, kind, isAr]);
  useEffect(() => { if (can.leads !== 'none') void load(); }, [load, can.leads]);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await load(); void site.reload(); } catch (e) { setError(errorText(isAr, e)); } };

  return (
    <div>
      {can.leads !== 'none' && <Panel title={t('طلبات الموقع', 'Requests from the site')} actions={<>
        <Choose label={t('نوع الطلب', 'Request kind')} value={kind} onChange={(v) => setKind(v as LeadKind | '')}
          options={[{ value: '', label: t('كل الأنواع', 'Every kind') }, ...(Object.keys(KINDS) as LeadKind[]).map((k) => ({ value: k, label: isAr ? KINDS[k].ar : KINDS[k].en }))]} />
        <Choose label={t('حالة الطلب', 'Request status')} value={status} onChange={(v) => setStatus(v as LeadStatus | '')}
          options={[{ value: '', label: t('كل الحالات', 'Every status') }, ...(Object.keys(STATUS) as LeadStatus[]).map((s) => ({ value: s, label: isAr ? STATUS[s].ar : STATUS[s].en }))]} />
        <Button tone="secondary" label={t('تحديث', 'Refresh')} onClick={() => void load()}><RefreshCw size={15} /></Button></>}>
        {error && <Notice tone="error">{error}</Notice>}
        {rows === null ? <LoadingShapes variant="list" label={t('جارٍ التحميل', 'Loading')} /> : rows.length ? <ul className="grid gap-2">{rows.map((l) => (
          <li key={l.id} className="border border-sand/60 rounded-xl p-3 bg-white grid gap-1.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold px-2 py-0.5 rounded-full bg-copper/10 text-(--standard-earth)">{isAr ? KINDS[l.kind].ar : KINDS[l.kind].en}</span>
              <b>{l.name}</b><span className="text-(--standard-earth)" dir="ltr">{l.phone}</span>
              <span className={`text-sm font-bold px-2 py-0.5 rounded-full ${STATUS[l.status].cls}`}>{isAr ? STATUS[l.status].ar : STATUS[l.status].en}</span>
              <span className="ms-auto text-sm text-(--standard-earth)">{formatWhen(isAr, l.created_at)}</span>
            </div>
            {l.visit_at && <p className="inline-flex items-center gap-1.5 font-bold text-(--standard-earth)"><CalendarClock size={15} />{t('الموعد المطلوب', 'Asked for')}: {formatWhen(isAr, l.visit_at)}</p>}
            <p className="text-(--standard-earth)">{[l.project_name, l.unit_code, l.source && `${t('المصدر', 'Source')}: ${l.source}`, (l.campaign || l.attribution?.utm_campaign) && `${t('الحملة', 'Campaign')}: ${l.campaign || l.attribution?.utm_campaign}`].filter(Boolean).join(' · ')}</p>
            {l.fields && Object.keys(l.fields).length > 0 && <p className="text-(--standard-earth)">{Object.entries(l.fields).map(([k, v]) => answer(isAr, k, String(v))).join(' · ')}</p>}
            {l.message && <p className="whitespace-pre-wrap" dir="auto">{l.message}</p>}
            {l.error && <p className="text-brand-earth text-sm">{t('السبب', 'Reason')}: <bdi>{l.error}</bdi></p>}
            <div className="flex flex-wrap gap-2 mt-1">
              {l.client_id && <Link className="text-sm font-bold text-(--standard-earth)" to={`/model/clients/${l.client_id}`}>{l.client_name || t('العميل', 'The client')}</Link>}
              {can.leads_manage && l.status === 'needs_review' && <Button tone="secondary" onClick={() => void act(() => api.retryLead(l.id))}><Send size={15} />{t('أرسل إلى المبيعات', 'Send to Sales')}</Button>}
              {can.leads_manage && <Button tone="secondary" onClick={() => void act(() => api.markSpam(l.id, l.status !== 'spam'))}><Ban size={15} />{l.status === 'spam' ? t('ليس مزعجًا', 'Not spam') : t('مزعج', 'Spam')}</Button>}
            </div>
          </li>))}</ul> : <EmptyState message={t('لا طلبات.', 'No requests.')} />}
        {more && rows && <div className="mt-3"><Button tone="secondary" onClick={() => void load(rows[rows.length - 1])}>{t('المزيد', 'More')}</Button></div>}
      </Panel>}
      {can.owner_requests !== 'none' && <OwnerRequests api={api} isAr={isAr} canManage />}
    </div>
  );
}
