/**
 * Website → Settings: the domains (with a live check that each reaches the site), the
 * tracking tags and the site's own visit counts, the consent notice, languages, visit
 * hours and reservation requests, the owners' area, the credit line and old addresses.
 * Each group needs its own key (settings.manage, booking.manage, owners.manage; the
 * notice, languages and credit line are site texts: content.edit); app_site_admin
 * checks every value again.
 */
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Plus, Save, Trash2, XCircle } from 'lucide-react';
import { Button, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { normalizeDomain, normalizePath, TAG_KEYS, tagProblem, type SiteTags, type TagKey } from '@/lib/site/settings';
import type { BookingSettings, OwnersSettings, WebsiteApi } from '@/lib/website/client';
import { errorText, minuteSlots, Notice, tFor, Toggle } from './parts';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { TimePicker } from '@/components/ui/standard/TimePicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import type { WebsiteHandle } from './useWebsite';
import { useSiteDraft } from './useSiteDraft';

const TAG_INFO: Record<TagKey, { label: string; example: string }> = {
  gtm: { label: 'Google Tag Manager', example: 'GTM-XXXXXXX' },
  ga4: { label: 'Google Analytics 4', example: 'G-XXXXXXXXXX' },
  google_ads: { label: 'Google Ads', example: 'AW-123456789' },
  google_ads_lead_label: { label: 'Google Ads conversion label', example: 'AbCdEfGh123' },
  meta_pixel: { label: 'Meta Pixel', example: '1234567890123456' },
  snap_pixel: { label: 'Snap Pixel', example: '00000000-0000-0000-0000-000000000000' },
  tiktok_pixel: { label: 'TikTok Pixel', example: 'C1A2B3C4D5E6F7G8H9' },
  x_pixel: { label: 'X Pixel', example: 'o1a2b' },
  x_lead_event: { label: 'X lead event', example: 'tw-o1a2b-o3c4d' },
  clarity: { label: 'Microsoft Clarity', example: 'abcd1234ef' },
};
const DAYS = [
  { ar: 'الأحد', en: 'Sunday' }, { ar: 'الاثنين', en: 'Monday' }, { ar: 'الثلاثاء', en: 'Tuesday' }, { ar: 'الأربعاء', en: 'Wednesday' },
  { ar: 'الخميس', en: 'Thursday' }, { ar: 'الجمعة', en: 'Friday' }, { ar: 'السبت', en: 'Saturday' },
];

/** Loads a tiny image from the domain: it answers only when the domain reaches this company's site. */
function DomainCheck({ host, isAr }: { host: string; isAr: boolean }) {
  const t = tFor(isAr);
  const [state, setState] = useState<'checking' | 'ok' | 'no'>('checking');
  useEffect(() => {
    setState('checking');
    const img = new Image();
    const timer = setTimeout(() => setState('no'), 8000);
    img.onload = () => { clearTimeout(timer); setState('ok'); };
    img.onerror = () => { clearTimeout(timer); setState('no'); };
    img.src = `https://${host}/.well-known/site-check.gif?t=${Date.now()}`;
    return () => clearTimeout(timer);
  }, [host]);
  if (state === 'checking') return <span className="inline-flex items-center gap-1 text-sm text-(--standard-earth)"><Loader2 size={13} className="animate-spin" />{t('نتحقق…', 'Checking…')}</span>;
  return state === 'ok'
    ? <span className="inline-flex items-center gap-1 text-sm text-charcoal font-bold"><CheckCircle2 size={14} />{t('متصل بالموقع', 'Reaches the site')}</span>
    : <span className="inline-flex items-center gap-1 text-sm text-brand-earth font-bold"><XCircle size={14} />{t('لا يصل بعد', 'Not reaching it yet')}</span>;
}

export default function SettingsTab({ api, site, isAr }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean }) {
  const t = tFor(isAr);
  const state = site.state!;
  const settings = state.settings;
  const can = state.can;
  const d = useSiteDraft(api, site, isAr);
  const [domains, setDomains] = useState<string[]>(settings.domains);
  const [primary, setPrimary] = useState(settings.primary_domain);
  const [adding, setAdding] = useState('');
  const [tags, setTags] = useState<SiteTags>(settings.tags);
  const [analytics, setAnalytics] = useState(settings.analytics);
  const [booking, setBooking] = useState<BookingSettings>(settings.booking);
  const [reservations, setReservations] = useState(settings.reservations);
  const [owners, setOwners] = useState<OwnersSettings>(settings.owners);
  const [ownerStats, setOwnerStats] = useState<{ owners: number; signed_in: number } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const tagErrors = TAG_KEYS.filter((k) => tagProblem(k, tags[k] ?? ''));
  useEffect(() => {
    if (!can.owners) return;
    api.ownerPreview().then((r) => setOwnerStats({ owners: r.owners, signed_in: r.signed_in })).catch((e) => console.error('[website] owners', e));
  }, [api, can.owners]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(''); setNotice('');
    try { await fn(); setNotice(t('تم الحفظ.', 'Saved.')); }
    catch (e) { setError(errorText(isAr, e)); }
    finally { setBusy(''); }
  };
  const version = () => site.state!.settings.version;
  const saveSettings = () => run('settings', async () => {
    if (tagErrors.length) throw new Error(t('صحّح وسوم التتبع المعلّمة.', 'Fix the marked tracking tags.'));
    const clean = Object.fromEntries(Object.entries(tags).filter(([, v]) => v));
    const { settings: saved } = await api.settingsSave(version(), { domains, primary_domain: primary, tags: clean, analytics });
    site.patch((s) => ({ ...s, settings: saved }));
  });
  const saveBooking = () => run('booking', async () => {
    const { settings: saved } = await api.bookingSave(version(), { booking, reservations });
    site.patch((s) => ({ ...s, settings: saved }));
  });
  const saveOwners = () => run('owners', async () => {
    const { settings: saved } = await api.ownersSave(version(), owners);
    site.patch((s) => ({ ...s, settings: saved }));
  });
  const add = () => {
    const host = normalizeDomain(adding);
    if (!host) { setError(t('اكتب نطاقًا صحيحًا مثل example.sa', 'Write a valid domain such as example.sa')); return; }
    if (!domains.includes(host)) setDomains([...domains, host].slice(0, 5));
    if (!primary) setPrimary(host);
    setAdding(''); setError('');
  };
  const apex = (h: string) => h.split('.').length === 2;

  return (
    <div>
      {(error || d.error) && <Notice tone="error">{error || d.error}</Notice>}
      {notice && !error && <Notice tone="ok">{notice}</Notice>}

      <Panel title={t('النطاق', 'Domain')} hint={t('العنوان الذي يكتبه عملاؤكم، مثل example.sa. يظهر الموقع على النطاقات المضافة هنا فقط، وكلها تتحوّل إلى النطاق الأساسي.', 'The address your customers type, such as example.sa. The site shows only on the domains added here, and all of them lead to the primary one.')}
        actions={can.settings ? <Button disabled={busy === 'settings'} onClick={() => void saveSettings()}><Save size={15} />{t('حفظ النطاق والوسوم', 'Save domain and tags')}</Button> : undefined}>
        <ul className="grid gap-2 mb-3">
          {domains.map((host) => (
            <li key={host} className="grid gap-2 border border-sand rounded-xl px-3 py-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold" dir="ltr">{host}</span>
                <label className="flex items-center gap-1.5 text-base text-(--standard-earth)"><input type="radio" name="primary-domain" checked={primary === host} disabled={!can.settings} onChange={() => setPrimary(host)} />{t('الأساسي', 'Primary')}</label>
                {settings.domains.includes(host) && <DomainCheck host={host} isAr={isAr} />}
                {can.settings && <button type="button" className="ms-auto text-brand-earth" aria-label={t('إزالة', 'Remove')} onClick={() => { const next = domains.filter((x) => x !== host); setDomains(next); if (primary === host) setPrimary(next[0] ?? ''); }}><Trash2 size={15} /></button>}
              </div>
              <p className="text-sm text-(--standard-earth)" dir="ltr">{apex(host) ? `A  @  76.76.21.21` : `CNAME  ${host.split('.')[0]}  cname.vercel-dns.com`}</p>
            </li>
          ))}
          {!domains.length && <li className="text-sm text-(--standard-earth)">{t('لا يوجد نطاق بعد.', 'No domain yet.')}</li>}
        </ul>
        {can.settings && domains.length < 5 && <div className="flex flex-wrap gap-2">
          <input aria-label={t('النطاق الجديد', 'New domain')} className={`${inputClass} max-w-xs`} dir="ltr" placeholder="example.sa" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <Button tone="secondary" onClick={add}><Plus size={15} />{t('إضافة', 'Add')}</Button></div>}
        <div className="mt-4 rounded-xl bg-sand/20 px-4 py-3 text-sm text-(--standard-earth) leading-relaxed">
          <p className="font-bold text-charcoal mb-1">{t('ربط النطاق', 'Connecting the domain')}</p>
          <p>{t('1. أضف النطاق هنا واحفظ، ثم اطلب من فريق وصل إضافته إلى خادم موقعكم.', '1. Add the domain here and save, then ask Wassel\'s team to add it to your site\'s server.')}</p>
          <p>{t('2. أضف عند مزوّد النطاق السجل الظاهر تحت كل نطاق.', '2. At your domain provider, add the record shown under each domain.')}</p>
          <p>{t('3. حين يظهر «متصل بالموقع» أضف العناوين القديمة أدناه، ثم شغّل الموقع من «نظرة عامة».', '3. Once it says "Reaches the site", add the old addresses below, then put the site online from Overview.')}</p>
        </div>
      </Panel>

      <Panel title={t('وسوم التتبع وعدّ الزيارات', 'Tracking tags and visit counts')} hint={t('معرّفات حساباتكم فقط، لا شيفرات. يرسل الموقع لكل منصة الزيارات والمشاهدات والطلبات وحجوزات الزيارة.', 'Your account ids only, no code. The site reports visits, views, requests and visit bookings to each platform.')}>
        <div className="grid md:grid-cols-2 gap-3 mb-4">
          {TAG_KEYS.map((key) => <Field key={key} label={TAG_INFO[key].label}>
            <input className={`${inputClass} ${tagErrors.includes(key) ? 'border-brand-earth/30' : ''}`} dir="ltr" placeholder={TAG_INFO[key].example} disabled={!can.settings}
              value={tags[key] ?? ''} onChange={(e) => setTags({ ...tags, [key]: e.target.value.trim() })} /></Field>)}
        </div>
        <Toggle checked={analytics} disabled={!can.settings} onChange={setAnalytics} label={t('عدّ زيارات الموقع في التطبيق', 'Count the site\'s visits in the app')}
          hint={t('بلا ملفات تعريف ارتباط وبلا حفظ عناوين الأجهزة؛ النتائج في تبويب «الزوار والنتائج».', 'No cookies and no device addresses kept; results in the Visitors and results tab.')} />
      </Panel>

      <Panel title={t('تنبيه الموافقة', 'Consent notice')} hint={t('يظهر للزائر قبل تشغيل وسوم الإعلانات والقياس، ولا تعمل حتى يوافق. يحفظ تلقائيًا.', 'Shown to visitors before the ad and analytics tags run; they wait until the visitor agrees. Saves itself.')}>
        <Toggle checked={d.draft.consent.enabled} disabled={!can.content} onChange={(v) => d.update({ consent: { ...d.draft.consent, enabled: v } })} label={t('اطلب موافقة الزائر قبل الوسوم', 'Ask visitors to agree before the tags')} />
        {d.draft.consent.enabled && <div className="grid md:grid-cols-2 gap-3 mt-3">
          <textarea aria-label={t('نص تنبيه الموافقة بالعربية', 'Consent notice, Arabic')} className={inputClass} dir="rtl" rows={2} maxLength={400} disabled={!can.content} value={d.draft.consent.text.ar} placeholder="نص التنبيه بالعربية" onChange={(e) => d.update({ consent: { ...d.draft.consent, text: { ...d.draft.consent.text, ar: e.target.value } } })} />
          <textarea aria-label={t('نص تنبيه الموافقة بالإنجليزية', 'Consent notice, English')} className={inputClass} dir="ltr" rows={2} maxLength={400} disabled={!can.content} value={d.draft.consent.text.en} placeholder="The notice in English" onChange={(e) => d.update({ consent: { ...d.draft.consent, text: { ...d.draft.consent.text, en: e.target.value } } })} />
        </div>}
      </Panel>

      <Panel title={t('اللغات والسطر الأخير', 'Languages and the footer line')} hint={t('تصل إلى الموقع مع النشر القادم.', 'They reach the site with the next release.')}>
        <div className="grid gap-3">
          <Toggle checked={d.draft.english} disabled={!can.content} onChange={(v) => d.update({ english: v })} label={t('النسخة الإنجليزية من الموقع', 'The English version of the site')} />
          <ChoiceButtons label={t('اللغة الأولى', 'First language')} value={d.draft.default_lang} onChange={(v) => d.update({ default_lang: v as 'ar' | 'en' })}
            options={[{ value: 'ar', label: 'العربية', disabled: !can.content }, { value: 'en', label: 'English', disabled: !can.content }]} />
          <Toggle checked={d.draft.credit_line} disabled={!can.content} onChange={(v) => d.update({ credit_line: v })} label={t('إظهار «صُنع بواسطة وصل» في التذييل', 'Show "Made with Wassel" in the footer')}
            hint={t('مطفأ: يحمل كل ما يراه عملاؤكم اسم شركتكم وحده.', 'Off: everything your customers see carries your company\'s name alone.')} />
        </div>
      </Panel>

      <Panel title={t('مواعيد الزيارات وطلبات الحجز', 'Visit hours and reservation requests')} hint={t('يختار الزائر يومًا ووقتًا من هذه الساعات، ناقصًا ما حُجز في المبيعات. يصل كل طلب إلى المبيعات ليؤكده المستشار.', 'Visitors pick a day and time from these hours, less what Sales has booked. Every request reaches Sales for an adviser to confirm.')}
        actions={can.booking ? <Button disabled={busy === 'booking'} onClick={() => void saveBooking()}><Save size={15} />{t('حفظ', 'Save')}</Button> : undefined}>
        <div className="grid gap-4">
          <Toggle checked={booking.enabled} disabled={!can.booking} onChange={(v) => setBooking({ ...booking, enabled: v })} label={t('حجز موعد الزيارة من الموقع', 'Book a visit from the site')} />
          {booking.enabled && <>
            <div className="grid gap-2">{DAYS.map((day, i) => {
              const ranges = booking.days[String(i)] ?? [];
              const setRanges = (r: Array<[string, string]>) => setBooking({ ...booking, days: { ...booking.days, [String(i)]: r } });
              return <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-24 font-bold">{isAr ? day.ar : day.en}</span>
                {ranges.map((r, j) => <span key={j} className="inline-flex items-center gap-1" dir="ltr">
                  {/* P2/B6: the standard time picker with a label per box; minuteSlots keeps the stored minute (23:57 stays). */}
                  <TimePicker label={t(`${day.ar}: من`, `${day.en}: from`)} value={r[0]} disabled={!can.booking} allowPast from="00:00" to="23:59" slots={minuteSlots(r[0])}
                    onChange={(v) => setRanges(ranges.map((x, k) => (k === j ? [v, x[1]] : x)))} />–
                  <TimePicker label={t(`${day.ar}: إلى`, `${day.en}: to`)} value={r[1]} disabled={!can.booking} allowPast from="00:00" to="23:59" slots={minuteSlots(r[1])}
                    onChange={(v) => setRanges(ranges.map((x, k) => (k === j ? [x[0], v] : x)))} />
                  {can.booking && <button type="button" className="text-brand-earth min-h-10 min-w-10 inline-flex items-center justify-center" aria-label={t('حذف الفترة', 'Delete these hours')} onClick={() => setRanges(ranges.filter((_, k) => k !== j))}><Trash2 size={14} /></button>}</span>)}
                {!ranges.length && <span className="text-(--standard-earth) text-sm">{t('مغلق', 'Closed')}</span>}
                {can.booking && ranges.length < 4 && <button type="button" className="min-h-10 text-base font-bold text-(--standard-earth)" onClick={() => setRanges([...ranges, ['10:00', '14:00']])}>+ {t('فترة', 'Hours')}</button>}
              </div>;
            })}</div>
            <div className="grid sm:grid-cols-4 gap-3">
              <div className="sm:col-span-4"><ChoiceButtons label={t('مدة الموعد', 'Visit length')} value={String(booking.slot_minutes)} onChange={(v) => setBooking({ ...booking, slot_minutes: Number(v) })}
                options={[...new Set([15, 20, 30, 45, 60, 90, 120, booking.slot_minutes])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: t(`${n} دقيقة`, `${n} min`), disabled: !can.booking }))} /></div>
              <Field label={t('زوار في الموعد الواحد', 'Visitors per time')}><input type="number" min={1} max={50} className={inputClass} value={booking.capacity} disabled={!can.booking} onChange={(e) => setBooking({ ...booking, capacity: Number(e.target.value) || 1 })} /></Field>
              <Field label={t('أقل مهلة قبل الموعد (ساعات)', 'Notice before a visit (hours)')}><input type="number" min={0} max={168} className={inputClass} value={booking.notice_hours} disabled={!can.booking} onChange={(e) => setBooking({ ...booking, notice_hours: Number(e.target.value) || 0 })} /></Field>
              <Field label={t('أيام متاحة للحجز', 'Days open for booking')}><input type="number" min={1} max={60} className={inputClass} value={booking.horizon_days} disabled={!can.booking} onChange={(e) => setBooking({ ...booking, horizon_days: Number(e.target.value) || 1 })} /></Field>
            </div>
            <div className="grid md:grid-cols-2 gap-3">
              <Field label={t('مكان الزيارة بالعربية', 'Where, in Arabic')}><input className={inputClass} dir="rtl" maxLength={200} value={booking.place.ar} disabled={!can.booking} onChange={(e) => setBooking({ ...booking, place: { ...booking.place, ar: e.target.value } })} /></Field>
              <Field label={t('مكان الزيارة بالإنجليزية', 'Where, in English')}><input className={inputClass} dir="ltr" maxLength={200} value={booking.place.en} disabled={!can.booking} onChange={(e) => setBooking({ ...booking, place: { ...booking.place, en: e.target.value } })} /></Field>
            </div>
            <Field label={t('أيام مغلقة (تاريخ في كل سطر)', 'Closed days (one date a line)')}><textarea className={inputClass} dir="ltr" rows={2} disabled={!can.booking} value={booking.closed.join('\n')}
              onChange={(e) => setBooking({ ...booking, closed: e.target.value.split(/\s+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).slice(0, 120) })} placeholder="2026-12-01" /></Field>
          </>}
          <Toggle checked={reservations === 'request'} disabled={!can.booking} onChange={(v) => setReservations(v ? 'request' : 'off')} label={t('«اطلب حجز هذه الوحدة» في صفحات الوحدات المتاحة', '"Ask to reserve this unit" on available unit pages')}
            hint={t('يصل الطلب إلى المبيعات بأولوية عالية، ويرسل المستشار رابط الحجز المعتاد للتوقيع.', 'The request reaches Sales with high priority, and the adviser sends the usual reservation link to sign.')} />
        </div>
      </Panel>

      <Panel title={t('منطقة الملاك', 'Owners\' area')} hint={t('يدخل من لديه حجز مؤكد أو وحدة مباعة برمز يصل إلى جواله، ويتابع وحدته ودفعاته ومستنداته وتقدّم البناء، ويرسل طلبات الصيانة.', 'Buyers with a confirmed reservation or a bought unit sign in with a code sent to their mobile, follow their home, payments, documents and construction, and send maintenance requests.')}
        actions={can.owners ? <Button disabled={busy === 'owners'} onClick={() => void saveOwners()}><Save size={15} />{t('حفظ', 'Save')}</Button> : undefined}>
        <div className="grid gap-3">
          <Toggle checked={owners.enabled} disabled={!can.owners} onChange={(v) => setOwners({ ...owners, enabled: v })} label={t('تشغيل منطقة الملاك', 'Open the owners\' area')} />
          {owners.enabled && <div className="grid sm:grid-cols-2 gap-2 ps-7">
            <Toggle checked={owners.payments !== false} disabled={!can.owners} onChange={(v) => setOwners({ ...owners, payments: v })} label={t('الدفعات', 'Payments')} />
            <Toggle checked={owners.documents !== false} disabled={!can.owners} onChange={(v) => setOwners({ ...owners, documents: v })} label={t('المستندات', 'Documents')} />
            <Toggle checked={owners.progress !== false} disabled={!can.owners} onChange={(v) => setOwners({ ...owners, progress: v })} label={t('تقدّم البناء', 'Construction updates')} />
            <Toggle checked={owners.requests !== false} disabled={!can.owners} onChange={(v) => setOwners({ ...owners, requests: v })} label={t('طلبات الصيانة والأسئلة', 'Maintenance requests and questions')} />
          </div>}
          {ownerStats && <p className="text-sm text-(--standard-earth)">{t(`الملاك: ${ownerStats.owners} · داخلون الآن: ${ownerStats.signed_in}`, `Owners: ${ownerStats.owners} · signed in now: ${ownerStats.signed_in}`)}</p>}
          <p className="text-lg text-(--standard-earth)">{t('يُرسل الرمز بقالب واتساب الرسمي أو برسالة نصية، كرابط الحجز. بدونهما لا يعمل الدخول.', 'The code goes by the official WhatsApp template or SMS, as with the reservation link. Without either, sign-in cannot work.')}</p>
        </div>
      </Panel>

      <Redirects api={api} isAr={isAr} can={can.settings} />
    </div>
  );
}

/** Old addresses: one per line, "old, new". Full links are reduced to their paths. */
function Redirects({ api, isAr, can }: { api: WebsiteApi; isAr: boolean; can: boolean }) {
  const t = tFor(isAr);
  const [rows, setRows] = useState<Array<{ from_path: string; to_path: string; hits: number }> | null>(null);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = async () => {
    try {
      const all: Array<{ from_path: string; to_path: string; hits: number }> = [];
      let after = '';
      for (;;) {
        const { redirects } = await api.redirects(after);
        all.push(...redirects);
        if (redirects.length < 1000) break;
        after = redirects[redirects.length - 1]!.from_path;
      }
      setRows(all);
    } catch (e) { setError(errorText(isAr, e)); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = useMemo(() => paste.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [from = '', to = ''] = line.split(/\s*[,\t]\s*|\s+->\s+|\s+/).filter(Boolean);
    const f = normalizePath(from), tt = normalizePath(to);
    return { line, from: f, to: tt, ok: !!f && !!tt && f !== '/' && f !== tt };
  }), [paste]);
  const bad = parsed.filter((p) => !p.ok);
  const save = async () => {
    if (!parsed.length || bad.length) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { saved } = await api.saveRedirects(parsed.map((p) => ({ from: p.from!, to: p.to! })));
      setPaste(''); setNotice(t(`حُفظ ${saved} عنوانًا.`, `${saved} addresses saved.`)); await load();
    } catch (e) { setError(errorText(isAr, e)); }
    finally { setBusy(false); }
  };
  const remove = async (from: string) => {
    setBusy(true); setError('');
    try { await api.saveRedirects([], [from]); await load(); }
    catch (e) { setError(errorText(isAr, e)); }
    finally { setBusy(false); }
  };
  return (
    <Panel title={t('العناوين القديمة', 'Old addresses')} hint={t('روابط موقعكم السابق وما يقابلها، حتى لا يصل من يفتحها إلى صفحة غير موجودة. تُضاف عناوين الصفحات المعاد تسميتها تلقائيًا عند النشر.', 'Your previous site\'s links and where they now go, so nobody lands on a missing page. Renamed pages add theirs when published.')}>
      {error && <Notice tone="error">{error}</Notice>}
      {notice && !error && <Notice tone="ok">{notice}</Notice>}
      {can && <div className="grid gap-2 mb-4">
        <label className="grid gap-1.5 text-base font-bold text-(--standard-earth)">{t('سطر لكل عنوان: العنوان القديم، ثم الجديد', 'One per line: the old address, then the new one')}
          <textarea className={inputClass} dir="ltr" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'https://old-site.sa/listings/865393, /ar/projects/sample-52\n/en/listing/865393, /en/projects/sample-52'} /></label>
        {bad.length > 0 && <p className="text-sm text-brand-earth">{t('أسطر غير مفهومة', 'Lines not understood')}: {bad.map((b) => b.line).join(' | ')}</p>}
        <div><Button disabled={busy || !parsed.length || bad.length > 0} onClick={() => void save()}><Save size={15} />{t('حفظ العناوين', 'Save addresses')}</Button></div>
      </div>}
      {rows === null ? <LoadingShapes variant="list" label={t('جارٍ التحميل', 'Loading')} />
        : !rows.length ? <EmptyState message={t('لا توجد عناوين قديمة.', 'No old addresses.')} />
          : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-sm text-(--standard-earth)"><th className="text-start py-1">{t('القديم', 'Old')}</th><th className="text-start py-1">{t('الجديد', 'New')}</th><th className="text-start py-1">{t('مرات الفتح', 'Opened')}</th><th /></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.from_path} className="border-t border-sand"><td className="py-1.5 pe-3" dir="ltr">{r.from_path}</td><td className="py-1.5 pe-3" dir="ltr">{r.to_path}</td><td className="py-1.5 pe-3">{r.hits}</td>
              <td className="py-1.5 text-end">{can && <button type="button" className="text-brand-earth" aria-label={t('حذف', 'Delete')} disabled={busy} onClick={() => void remove(r.from_path)}><Trash2 size={14} /></button>}</td></tr>)}</tbody></table></div>}
    </Panel>
  );
}
