/**
 * Website → Overview: is the site online and on which address, what is waiting to be
 * published (with an undo for each item), publish now or at a chosen hour, the history
 * of releases with a one-click roll back, what is still missing, and this week's numbers.
 * Publishing, scheduling, rolling back and online/offline need website.publish.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, CheckCircle2, Circle, ExternalLink, Eye, History, Power, Rocket, RotateCcw, Undo2, X } from 'lucide-react';
import { Button, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import type { Analytics, Change, Release, WebsiteApi } from '@/lib/website/client';
import { errorText, formatWhen, Notice, tFor, useConfirm, minuteSlots } from './parts';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import type { WebsiteHandle } from './useWebsite';

export default function OverviewTab({ api, site, isAr, openTab }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean; openTab: (id: string) => void }) {
  const t = tFor(isAr);
  const state = site.state!;
  const s = state.settings;
  const [busy, setBusy] = useState('');
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState('');
  const [history, setHistory] = useState<Release[] | null>(null);
  const [stats, setStats] = useState<Analytics | null>(null);
  const address = s.primary_domain || s.domains[0] || '';
  useEffect(() => {
    if (!state.can.analytics) return;
    api.analytics(7).then(setStats).catch((e) => console.error('[website] week numbers', e));
  }, [api, state.can.analytics]);

  const act = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key); setError(''); setNotice('');
    try { const msg = await fn(); if (msg) setNotice(msg); await site.reload(); }
    catch (e) { setError(errorText(isAr, e)); }
    finally { setBusy(''); }
  };
  // For confirmed actions: the dialog awaits this and shows the plain refusal itself (P5).
  const strict = (key: string, fn: () => Promise<string | void>) => async () => {
    setBusy(key); setError(''); setNotice('');
    try { const msg = await fn(); if (msg) setNotice(msg); await site.reload(); }
    catch (e) { throw new Error(errorText(isAr, e)); }
    finally { setBusy(''); }
  };
  const preview = async () => {
    const tab = window.open('about:blank', '_blank');
    try { const url = await api.previewLink(isAr ? 'ar' : 'en'); if (tab) tab.location.href = url; else window.location.href = url; }
    catch (e) { tab?.close(); setError(errorText(isAr, e)); }
  };
  const publish = () => act('publish', async () => {
    const at = when ? new Date(`${when}:00+03:00`).toISOString() : undefined;
    const { release } = await api.publish(note, at);
    setNote(''); setWhen('');
    setHistory(null);
    return at ? t(`جُدول الإصدار ${release.id} ليوم ${formatWhen(true, release.publish_at)}.`, `Release ${release.id} is scheduled for ${formatWhen(false, release.publish_at)}.`)
      : t(`نُشر الإصدار ${release.id}. يظهر في الموقع خلال دقيقة.`, `Release ${release.id} is live. The site shows it within a minute.`);
  });
  const online = (on: boolean) => {
    const run = strict('online', async () => {
    await api.setOnline(s.version, on);
    return on ? t('الموقع يعمل الآن على نطاقكم.', 'The site is now online on your domain.') : t('أُوقف الموقع.', 'The site is offline.');
    });
    if (on) { void run().catch((e: Error) => setError(e.message)); return; }
    void confirm({ title: t('إيقاف الموقع؟', 'Take the site offline?'), consequence: t('سيظهر لزوار الموقع «قريبًا» بدل صفحاته حتى تعيد تشغيله.', 'Visitors will see "coming soon" instead of the pages until you put it back online.'), action: t('إيقاف الموقع', 'Take offline') , run });
  };
  const loadHistory = async () => { try { setHistory((await api.releases()).releases); } catch (e) { setError(errorText(isAr, e)); } };

  const itemName = (c: Change) => {
    if (c.item === 'site') return t('التصميم والقوائم ونصوص كل الصفحات', 'Design, menus and texts on every page');
    const name = c.title ? (isAr ? c.title.ar : c.title.en) || c.title.ar || c.title.en : '';
    const kind = c.item === 'project' ? t('صفحة مشروع', 'Project page') : c.kind === 'post' ? t('خبر', 'News') : c.kind === 'landing' ? t('صفحة حملة', 'Landing page') : t('صفحة', 'Page');
    return `${kind}: ${name || c.slug || ''}`;
  };
  const changeWord = (c: Change) => ({ added: t('جديد', 'new'), changed: t('معدّل', 'changed'), removed: t('سيُزال', 'to be removed') }[c.change]);

  const company = state.company;
  const projectPages = state.projects.filter((p) => p.site?.enabled);
  const draft = state.draft.data as { english?: boolean };
  const checks: Array<{ done: boolean; label: string; to?: string; tab?: string }> = [
    { done: !!(company?.name_ar || company?.name_en) && !!company?.logo_path, label: t('اسم الشركة وشعارها في ملف الشركة', 'The company name and logo in the company profile'), to: '/settings/company' },
    { done: state.pages.some((p) => p.kind === 'home'), label: t('صفحة رئيسية بأقسامكم (لا الافتراضية)', 'A home page with your own sections'), tab: 'pages' },
    { done: projectPages.length > 0, label: t('صفحة مشروع واحدة على الأقل', 'At least one project page'), tab: 'projects' },
    { done: draft.english === false || projectPages.every((p) => p.site?.name_en), label: t('أسماء المشاريع بالإنجليزية', 'English project names'), tab: 'projects' },
    { done: !!state.live, label: t('نشر أول إصدار', 'Publish a first release') },
    { done: s.domains.length > 0, label: t('نطاق الشركة', 'The company domain'), tab: 'settings' },
    { done: s.published, label: t('تشغيل الموقع', 'Put the site online') },
  ];

  return (
    <div>
      {dialog}{error && <Notice tone="error">{error}</Notice>}
      {notice && !error && <Notice tone="ok">{notice}</Notice>}
      <Panel title={t('حالة الموقع', 'Site status')} actions={<>
        <Button tone="secondary" onClick={() => void preview()}><Eye size={15} />{t('معاينة المسودات', 'Preview the drafts')}</Button>
        {state.can.publish && (s.published
          ? <Button tone="secondary" disabled={busy === 'online'} onClick={() => void online(false)}><Power size={15} />{t('إيقاف الموقع', 'Take offline')}</Button>
          : <Button disabled={busy === 'online' || !state.live} onClick={() => void online(true)}><Power size={15} />{t('تشغيل الموقع', 'Put online')}</Button>)}
      </>}>
        <div className="grid sm:grid-cols-3 gap-3 text-sm">
          <div className="rounded-xl bg-sand/15 p-3"><p className="text-sm text-(--standard-earth)">{t('الحالة', 'Status')}</p>
            <p className={`font-bold ${s.published ? 'text-charcoal' : 'text-brand-earth'}`}>{s.published ? t('يعمل', 'Online') : t('متوقف — يظهر «قريبًا»', 'Offline — shows "coming soon"')}</p></div>
          <div className="rounded-xl bg-sand/15 p-3"><p className="text-sm text-(--standard-earth)">{t('العنوان', 'Address')}</p>
            {address ? <a className="font-bold inline-flex items-center gap-1 text-(--standard-earth)" dir="ltr" href={`https://${address}`} target="_blank" rel="noopener noreferrer">{address}<ExternalLink size={13} /></a>
              : <button type="button" className="font-bold text-(--standard-earth)" onClick={() => openTab('settings')}>{t('أضف النطاق', 'Add the domain')}</button>}</div>
          <div className="rounded-xl bg-sand/15 p-3"><p className="text-sm text-(--standard-earth)">{t('الإصدار المعروض', 'Release on show')}</p>
            <p className="font-bold">{state.live ? `#${state.live.id} · ${formatWhen(isAr, state.live.publish_at)}` : t('لم يُنشر شيء بعد', 'Nothing published yet')}</p>
            {state.live?.by && <p className="text-sm text-(--standard-earth)">{state.live.by}{state.live.note ? ` · ${state.live.note}` : ''}</p>}</div>
        </div>
        {state.scheduled.length > 0 && <ul className="mt-3 grid gap-2">{state.scheduled.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm rounded-xl border border-sand px-3 py-2">
          <CalendarClock size={15} className="text-(--standard-earth)" /><span>{t(`الإصدار ${r.id} مجدول ليوم`, `Release ${r.id} scheduled for`)} <b>{formatWhen(isAr, r.publish_at)}</b>{r.note ? ` · ${r.note}` : ''}</span>
          {state.can.publish && <button type="button" className="ms-auto inline-flex items-center gap-1 text-base font-bold text-brand-earth" onClick={() => void act('cancel', async () => { await api.cancelRelease(r.id); return t('أُلغي الإصدار المجدول.', 'The scheduled release is cancelled.'); })}><X size={13} />{t('إلغاء', 'Cancel')}</button>}</li>)}</ul>}
      </Panel>

      <Panel title={t('بانتظار النشر', 'Waiting to be published')} hint={t('ما عُدّل منذ آخر نشر. لا يراه الزوار قبل النشر.', 'What changed since the last release. Visitors do not see it until it is published.')}>
        {state.changes.length ? <ul className="grid gap-1.5 mb-4">{state.changes.map((c, i) => <li key={`${c.item}-${c.id ?? i}`} className="flex items-center gap-2 text-sm rounded-xl bg-sand/10 px-3 py-2">
          <span className={`text-sm font-bold px-2 py-0.5 rounded-full ${c.change === 'added' ? 'bg-sand-light text-charcoal' : c.change === 'removed' ? 'bg-brand-cream text-brand-earth' : 'bg-sand-light text-brand-earth'}`}>{changeWord(c)}</span>
          <span className="flex-1 min-w-0 truncate">{itemName(c)}</span>
          {state.can.publish && state.live && <button type="button" className="inline-flex items-center gap-1 text-base font-bold text-(--standard-earth) hover:text-(--standard-earth)" title={t('أرجع هذا الجزء كما هو منشور', 'Bring this back to what is live')}
            onClick={() => void confirm({ title: t('إرجاع هذا الجزء؟', 'Bring this part back?'), consequence: t('سيعود هذا الجزء كما هو في الموقع الآن وتضيع تعديلاته.', 'This part goes back to what is live now and its edits are lost.'), action: t('إرجاع', 'Bring back'), run: strict('restore', async () => { await api.restore({ item: c.item, id: c.id }); }) })}><Undo2 size={13} />{t('تراجع', 'Undo')}</button>}
        </li>)}</ul> : <p className="text-sm text-(--standard-earth) mb-4">{t('لا شيء بانتظار النشر.', 'Nothing is waiting.')}</p>}
        {state.can.publish && <div className="grid sm:grid-cols-[1fr_auto_auto] gap-2 items-end">
          <label className="grid gap-1 text-base font-bold text-(--standard-earth)">{t('ملاحظة (اختياري)', 'Note (optional)')}<input className={inputClass} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('مثال: أسعار نوفمبر', 'e.g. November prices')} /></label>
          {/* P2: the standard date-and-time picker (Latin digits, Riyadh time as before); empty still means now. */}
          <DateTimePicker label={t('موعد النشر (فارغ: الآن)', 'When (empty: now)')} value={when} onChange={setWhen} clearable optional
            from="00:00" to="23:59" slots={minuteSlots()} confirmLabel={t('تأكيد موعد النشر', 'Confirm the release time')} />
          <Button disabled={busy === 'publish' || (!state.changes.length && !!state.live)} onClick={() => void publish()}>{when ? <CalendarClock size={15} /> : <Rocket size={15} />}{when ? t('جدولة', 'Schedule') : t('نشر الآن', 'Publish now')}</Button>
        </div>}
      </Panel>

      {stats && <Panel title={t('آخر 7 أيام', 'The last 7 days')} actions={<Button tone="secondary" onClick={() => openTab('analytics')}>{t('كل الأرقام', 'All numbers')}</Button>}>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">{[
          [t('زيارات', 'Visits'), stats.totals.visits], [t('طلبات', 'Requests'), stats.requests.total], [t('طلبات زيارة', 'Visit requests'), stats.requests.visit],
          [t('نقرات واتساب', 'WhatsApp taps'), stats.totals.whatsapp], [t('مواعيد في المبيعات', 'Appointments in Sales'), stats.funnel.appointments],
        ].map(([label, n]) => <div key={String(label)} className="rounded-xl bg-sand/15 p-3"><p className="text-2xl font-bold text-chocolate">{n}</p><p className="text-sm text-(--standard-earth)">{label}</p></div>)}</div>
      </Panel>}

      <Panel title={t('ما ينقص الموقع', 'What the site still needs')}>
        <ul className="grid gap-2">{checks.map((c) => <li key={c.label} className="flex items-center gap-2 text-sm">
          {c.done ? <CheckCircle2 size={17} className="text-charcoal shrink-0" /> : <Circle size={17} className="text-(--standard-earth) shrink-0" />}
          <span className={c.done ? 'text-(--standard-earth) line-through' : ''}>{c.label}</span>
          {!c.done && c.to && <Link to={c.to} className="text-sm font-bold text-(--standard-earth) ms-auto">{t('افتح', 'Open')}</Link>}
          {!c.done && c.tab && <button type="button" className="text-base font-bold text-(--standard-earth) ms-auto" onClick={() => openTab(c.tab!)}>{t('افتح', 'Open')}</button>}
        </li>)}</ul>
      </Panel>

      <Panel title={t('سجل الإصدارات', 'Release history')} actions={history ? undefined : <Button tone="secondary" onClick={() => void loadHistory()}><History size={15} />{t('اعرض', 'Show')}</Button>}>
        {history ? <ul className="grid gap-2">{history.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm rounded-xl border border-sand/70 px-3 py-2">
          <b>#{r.id}</b><span className="text-(--standard-earth)">{formatWhen(isAr, r.publish_at)}</span>{r.by && <span className="text-(--standard-earth)">· {r.by}</span>}{r.note && <span>· {r.note}</span>}
          {r.cancelled_at && <span className="text-sm text-brand-earth">{t('أُلغي', 'cancelled')}</span>}
          <span className="text-sm text-(--standard-earth)">{t(`${r.changes.length} تغييرات`, `${r.changes.length} changes`)}</span>
          {state.can.publish && !r.cancelled_at && r.id !== state.live?.id && new Date(r.publish_at) <= new Date() && <button type="button" className="ms-auto inline-flex items-center gap-1 text-base font-bold text-(--standard-earth)"
            onClick={() => void confirm({ title: t('الرجوع إلى هذا الإصدار؟', 'Roll back to this release?'), consequence: t(`سيعود الموقع كما كان في الإصدار ${r.id}، ويُسجَّل ذلك إصدارًا جديدًا.`, `The site goes back to how it was in release ${r.id}, recorded as a new release.`), action: t('ارجع إليه', 'Roll back'), run: strict('rollback', async () => { const { release } = await api.rollback(r.id); setHistory(null); return t(`الموقع الآن كما في الإصدار ${r.id} (إصدار جديد ${release.id}).`, `The site is now as in release ${r.id} (new release ${release.id}).`); }) })}><RotateCcw size={13} />{t('ارجع إليه', 'Roll back to it')}</button>}
        </li>)}{!history.length && <li className="text-sm text-(--standard-earth)">{t('لا إصدارات بعد.', 'No releases yet.')}</li>}</ul>
          : <p className="text-sm text-(--standard-earth)">{t('كل نشر يُحفظ هنا ويمكن الرجوع إليه بضغطة.', 'Every release is kept here and can be rolled back to in one click.')}</p>}
      </Panel>
    </div>
  );
}
