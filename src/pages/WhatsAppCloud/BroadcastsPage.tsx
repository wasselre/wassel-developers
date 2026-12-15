// Settings → WhatsApp → Broadcasts: an approved template to conversations the sender can open.
// Meta is paid by the customer's card by default; wallet-paid Meta billing is a separate opt-in.
import { formatFull } from '@/components/ui/standard/dates';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { standardLinkClassName } from '@/components/ui/standard/Link';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BarChart3, ExternalLink, FolderOpen, Megaphone, Plus, Save, Send, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import {
  audienceCount, cancelBroadcast, estimateBroadcast, loadBroadcasts, loadOfficialLines, loadHeldLines, loadTags, loadTemplates,
  saveBroadcast, scheduleBroadcast, templateBody, templateSendError, unscheduleBroadcast,
  type CloudBroadcast, type CloudBroadcastEstimate, type CloudTag, type CloudTemplate, type OfficialLine,
} from '@/lib/whatsappCloud/data';
import { templateLayout } from '@/lib/whatsappCloud/templateParts';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { count } from './format';
import { riyalText } from '@/lib/whatsappLineOrders/format';
import BroadcastSpendCard, { META_PRICING_URL, metaWhatsAppBillingUrl } from './BroadcastSpendCard';
import BroadcastResults from './BroadcastResults';
import { TemplatePhone, templateMessage } from './TemplatePhone';
import './BroadcastsPage.css';

const STATUS: Record<CloudBroadcast['status'], [string, string, StatusTone]> = {
  draft: ['Draft', 'مسودة', 'sand'], scheduled: ['Scheduled', 'مجدولة', 'sand'], sending: ['Sending', 'قيد الإرسال', 'sand'],
  done: ['Sent', 'أُرسلت', 'success'], cancelled: ['Cancelled', 'أُلغيت', 'quiet'],
};
/** Meta's template categories, in plain words. */
const CATEGORY: Record<string, [string, string]> = {
  MARKETING: ['Marketing', 'تسويقية'], UTILITY: ['Utility', 'خدمية'], AUTHENTICATION: ['Authentication', 'تحقق'],
};
/** Meta's template states other than approved: why the template cannot be picked. */
const NOT_READY: Record<string, [string, string]> = {
  PENDING: ['Waiting for Meta', 'بانتظار ميتا'], IN_APPEAL: ['Waiting for Meta', 'بانتظار ميتا'], REJECTED: ['Rejected by Meta', 'رفضته ميتا'],
  PAUSED: ['Paused by Meta', 'أوقفته ميتا'], DISABLED: ['Disabled by Meta', 'عطّلته ميتا'],
};
const LANGUAGE: Record<string, [string, string]> = { ar: ['Arabic', 'العربية'], en: ['English', 'الإنجليزية'] };

/** «العربية» / «English (US)»: the template's language in words, the region code kept when there is one. */
export function languageName(code: string, ar: boolean): string {
  const [base, region] = code.split(/[_-]/);
  const name = LANGUAGE[base?.toLowerCase() ?? '']?.[ar ? 1 : 0] ?? code;
  return region && LANGUAGE[base?.toLowerCase() ?? ''] ? `${name} (${region.toUpperCase()})` : name;
}

/** Up to 7 templates show at once; more get a search box above them (P4.2). */
const SEARCH_FROM = 8;
const TEMPLATES_TAB = '/whatsapp-workspace/templates';

type Draft = Partial<CloudBroadcast> & { name: string; session_name: string; template_name: string; template_language: string; params: string[]; audience: CloudBroadcast['audience'] };
type Review = { broadcast: CloudBroadcast; estimate: CloudBroadcastEstimate };
type Confirmation = { id: string; action: 'cancel' | 'stop' };

/** "0.05 ر.س" / "SAR 0.05" (design standard B6.2). */
const money = (value: number, ar: boolean, digits = 2) => riyalText(value, ar, digits);

/** «الجمعة 11 ديسمبر · 7:16 ص», Riyadh time (B6.3, B6.4). */
function dateLabel(value: string, ar: boolean): string {
  return formatFull(new Date(value), new Date(), ar ? 'ar' : 'en');
}

/** The template the Templates tab asked for (?template=<name>&lang=<code>), if any. */
export function linkedTemplate(): { name: string; language: string } | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const query = new URLSearchParams(window.location.search);
  const name = query.get('template')?.trim();
  const language = query.get('lang')?.trim();
  return name && language ? { name, language } : null;
}

/** Drops ?template and ?lang once used, so going back or reloading does not open the form again. */
function forgetLinkedTemplate() {
  if (typeof window === 'undefined' || !window.location || !window.history) return;
  const url = new URL(window.location.href);
  url.searchParams.delete('template');
  url.searchParams.delete('lang');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

/** The open results sheet is kept in the address (?results=<id>), so Back from a conversation finds it again. */
function resultsInAddress(): string | null {
  return typeof window === 'undefined' || !window.location ? null : new URLSearchParams(window.location.search ?? '').get('results');
}
function keepResults(id: string | null) {
  if (typeof window === 'undefined' || !window.location || !window.history) return;
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('results', id); else { url.searchParams.delete('results'); url.searchParams.delete('group'); }
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

/** Riyadh wall time for the picker («YYYY-MM-DDTHH:mm»), or '' for a time already past (no daylight saving there). */
function riyadhPickerTime(at: string | null): string {
  const time = at ? Date.parse(at) : NaN;
  return Number.isFinite(time) && time > Date.now() ? new Date(time + 3 * 3_600_000).toISOString().slice(0, 16) : '';
}

/** Opens the Templates tab in place (the router listens to history changes). */
function openTemplatesTab() {
  window.history.pushState({}, '', TEMPLATES_TAB);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export default function BroadcastsPage() {
  const ar = useAppStore((state) => state.language === 'ar');
  const t = (en: string, arText: string) => ar ? arText : en;
  const canSend = useHas('sales', 'broadcasts.send');
  const hasResendKey = useHas('whatsapp', 'whatsapp.broadcasts.resend');
  const canResend = hasResendKey && canSend;
  const capability = cloudCapability();
  const [broadcasts, setBroadcasts] = useState<CloudBroadcast[]>([]);
  const [tags, setTags] = useState<CloudTag[]>([]);
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [heldLines, setHeldLines] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reach, setReach] = useState<number | null>(null);
  // The count could not be read: said in words with a retry (UI-3), never a «Counting…» that stays.
  const [reachFailed, setReachFailed] = useState(false);
  const [reachAttempt, setReachAttempt] = useState(0);
  const [optedOut, setOptedOut] = useState(0);
  // A marketing template leaves out those who have not agreed to marketing (docs/whatsapp/workspace.md "Consent").
  const [withoutConsent, setWithoutConsent] = useState(0);
  const [consentRequired, setConsentRequired] = useState(true);
  const [when, setWhen] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [resultsFor, setResultsForState] = useState<CloudBroadcast | null>(null);
  const setResultsFor = (broadcast: CloudBroadcast | null) => { keepResults(broadcast?.id ?? null); setResultsForState(broadcast); };
  const [askedResults, setAskedResults] = useState(resultsInAddress);
  const [message, setMessage] = useState<{ ok: boolean; text: string; attempt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // The draft as it was opened, so a copy or a return to drafts never silently replaces unsaved changes (UI-1).
  const [opened, setOpened] = useState('');
  const [reveal, setReveal] = useState(0);
  const formArea = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);

  const fail = (error: unknown) => setMessage((last) => ({ ok: false, text: templateSendError(error, ar), attempt: (last?.attempt ?? 0) + 1 }));
  const reload = useCallback(() => loadBroadcasts().then(setBroadcasts).catch(fail).finally(() => setLoaded(true)), []);
  useEffect(() => {
    void reload();
    void loadTags().then(setTags).catch((error: unknown) => console.error('[broadcasts] tags:', error));
    void loadTemplates().then(setTemplates).catch((error: unknown) => console.error('[broadcasts] templates:', error)).finally(() => setTemplatesLoaded(true));
    void loadOfficialLines().then(setLines).catch((error: unknown) => console.error('[broadcasts] lines:', error));
    void loadHeldLines().then(setHeldLines).catch((error: unknown) => console.error('[broadcasts] paused lines:', error));
  }, [reload]);

  // Back from a conversation opened in the results: the same broadcast's results open again.
  useEffect(() => {
    if (!askedResults || !loaded) return;
    setAskedResults(null);
    const found = broadcasts.find((broadcast) => broadcast.id === askedResults && broadcast.status !== 'draft');
    if (found) setResultsForState(found); else keepResults(null);
  }, [askedResults, loaded, broadcasts]);

  // «Use in a broadcast» on the Templates tab opens this tab with ?template=<name>&lang=<code>: start a new broadcast
  // with that template picked, when it is approved and its line is here; otherwise the link is ignored.
  const [linked, setLinked] = useState(linkedTemplate);
  const linesLoaded = lines.length > 0;
  useEffect(() => {
    if (!linked || !templatesLoaded || !linesLoaded) return;
    setLinked(null);
    forgetLinkedTemplate();
    const template = templates.find((item) => item.status === 'APPROVED' && item.name === linked.name && item.language === linked.language);
    const line = template && lines.find((item) => item.waba_id === template.waba_id);
    if (!canSend || !template || !line) return;
    edit({ name: '', session_name: line.session_name, template_name: template.name, template_language: template.language, params: [], audience: { include_tags: [], exclude_tags: [], wrote_within_days: null } });
  }, [linked, templatesLoaded, linesLoaded]);

  const lineWaba = lines.find((line) => line.session_name === draft?.session_name)?.waba_id;
  const lineTemplates = useMemo(() => templates.filter((template) => template.waba_id === lineWaba), [templates, lineWaba]);
  const usable = useMemo(() => lineTemplates.filter((template) => template.status === 'APPROVED'), [lineTemplates]);
  const chosen = usable.find((template) => template.name === draft?.template_name && template.language === draft?.template_language);
  const paramCount = chosen ? templateBody(chosen).params : 0;

  useEffect(() => {
    if (!draft) return;
    const audience = draft.audience;
    setReachFailed(false);
    if (!audience.resend_of && audience.include_tags.length === 0 && audience.wrote_within_days === null) { setReach(null); setOptedOut(0); return; }
    // A colleague's send-again draft, without the key: the database refuses it, the line below says why.
    if (audience.resend_of && !hasResendKey) { setReach(null); setOptedOut(0); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      const template = draft.session_name && draft.template_name && draft.template_language
        ? { session: draft.session_name, name: draft.template_name, language: draft.template_language } : undefined;
      void audienceCount(audience, template).then((result) => {
        if (alive) { setReach(result.count); setOptedOut(Number(result.opted_out) || 0); setWithoutConsent(Number(result.without_consent) || 0); setConsentRequired(result.consent_required !== false); }
      }).catch((error: unknown) => {
        console.error('[broadcasts] audience:', error);
        if (alive) { setReach(null); setReachFailed(true); }
      });
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [draft?.audience, draft?.session_name, draft?.template_name, draft?.template_language, reachAttempt, hasResendKey]);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setMessage(null);
    try { await work(); setMessage({ ok: true, text: done, attempt: 0 }); await reload(); }
    catch (error) { fail(error); }
    finally { setBusy(false); }
  };
  const edit = (next: Draft) => { setReach(null); setOptedOut(0); setWhen(''); setMessage(null); setReview(null); setConfirmation(null); setDraft(next); setOpened(JSON.stringify(next)); };
  const changed = !!draft && JSON.stringify(draft) !== opened;
  // The earlier broadcast's name; one no longer in the loaded list is «the earlier broadcast».
  const resendName = draft?.audience.resend_of
    ? broadcasts.find((item) => item.id === draft.audience.resend_of)?.name ?? t('the earlier broadcast', 'الرسالة السابقة') : '';
  // Opened from a row's menu: bring the form into view with its name field focused.
  useEffect(() => {
    if (!reveal) return;
    const area = formArea.current;
    area?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    area?.querySelector<HTMLInputElement>('.broadcasts-form input')?.focus({ preventScroll: true });
  }, [reveal]);
  const update = (next: Draft) => { setDraft(next); setReview(null); };
  const filled = draft?.params.slice(0, paramCount).filter((value) => value?.trim()).length ?? 0;
  const shown = templateMessage(chosen?.components ?? null);
  // W7: a greyed button says what is still missing.
  const missing = !draft ? '' : !draft.name.trim() ? t('Write a name first.', 'اكتب اسماً أولاً.')
    : !chosen ? t('Choose an approved template.', 'اختر قالباً معتمداً.')
      : filled < paramCount ? t('Fill in the template values.', 'أكمل قيم القالب.')
        : !reach ? t('Choose who receives it: at least one customer.', 'اختر من يستلمها: عميل واحد على الأقل.') : '';
  const ready = !!draft && !missing;
  const save = () => {
    if (!draft || !chosen) return;
    void run(async () => {
      await saveBroadcast({ ...draft, params: draft.params.slice(0, paramCount) });
      setDraft(null); setReview(null);
    }, t('Draft saved.', 'حُفظت المسودة.'));
  };
  const prepareReview = () => {
    if (!draft || !ready) return;
    void run(async () => {
      const saved = await saveBroadcast({ ...draft, params: draft.params.slice(0, paramCount) });
      const estimate = await estimateBroadcast(saved.id);
      setDraft({ ...saved });
      setReview({ broadcast: saved, estimate });
    }, t('Cost review ready. Nothing has been scheduled yet.', 'مراجعة التكلفة جاهزة. لم تُجدول أي رسالة بعد.'));
  };
  const confirmSchedule = () => {
    if (!review || (capability.walletMetaBillingEnabled && review.estimate.total_sar === null)) return;
    void run(async () => {
      // The picker gives Riyadh wall time (no daylight saving there).
      await scheduleBroadcast(review.broadcast.id, when ? new Date(`${when.slice(0, 16)}:00+03:00`).toISOString() : null, review.broadcast.version);
      setDraft(null); setReview(null);
    }, t('Scheduled. Messages go out from the time set.', 'جُدولت. تبدأ الرسائل من الموعد المحدد.'));
  };

  // A copy starts as a new draft with the same line, template, values and audience; nothing is saved until Save.
  const duplicate = (broadcast: CloudBroadcast) => {
    edit({
      name: t(`Copy of ${broadcast.name}`, `نسخة من ${broadcast.name}`).slice(0, 120), session_name: broadcast.session_name,
      template_name: broadcast.template_name, template_language: broadcast.template_language, params: [...broadcast.params],
      // A copy never carries «send again»: it starts with its own audience, so nobody is sent the same message twice.
      audience: { include_tags: [...broadcast.audience.include_tags], exclude_tags: [...broadcast.audience.exclude_tags], wrote_within_days: broadcast.audience.wrote_within_days },
    });
    setMessage({ ok: true, text: t('A copy, not saved yet. Save it or review the cost to schedule it.', 'نسخة لم تُحفظ بعد. احفظها أو راجع التكلفة لجدولتها.'), attempt: 0 });
    setReveal((value) => value + 1);
  };
  // Sent again: a new draft with the same line, template and values, for those the broadcast did not reach for a
  // reason that can pass. The database picks them when it is scheduled, as the person may see them then.
  const resend = (broadcast: CloudBroadcast) => {
    edit({
      name: t(`${broadcast.name}, sent again`, `إعادة إرسال: ${broadcast.name}`).slice(0, 120), session_name: broadcast.session_name,
      template_name: broadcast.template_name, template_language: broadcast.template_language, params: [...broadcast.params],
      audience: { include_tags: [], exclude_tags: [], wrote_within_days: null, resend_of: broadcast.id },
    });
    setMessage({ ok: true, text: t('A new draft for those not reached, not saved yet. Review the cost to schedule it.', 'مسودة جديدة لمن لم تصلهم، لم تُحفظ بعد. راجع التكلفة لجدولتها.'), attempt: 0 });
    setReveal((value) => value + 1);
  };
  // A scheduled broadcast that has not started goes back to drafts and opens for editing.
  const unschedule = (broadcast: CloudBroadcast) => void run(async () => {
    const back = await unscheduleBroadcast(broadcast.id, broadcast.version);
    edit({ ...back });
    // The time it had stays picked while it is still ahead (BW-7).
    setWhen(riyadhPickerTime(broadcast.scheduled_at));
    setReveal((value) => value + 1);
  }, t('Back in drafts. Edit it, then review the cost and schedule it again.', 'عادت إلى المسودات. عدّلها ثم راجع التكلفة وجدولها من جديد.'));
  const startedOrDue = (broadcast: CloudBroadcast) => broadcast.status === 'sending' || (!!broadcast.scheduled_at && Date.parse(broadcast.scheduled_at) <= Date.now());
  const rowActions = (broadcast: CloudBroadcast): ActionsMenuItem[] => {
    const draftRow = broadcast.status === 'draft';
    const running = ['scheduled', 'sending'].includes(broadcast.status);
    const items: ActionsMenuItem[] = [];
    if (draftRow) items.push({ key: 'results', label: t('Results', 'النتائج'), onClick: () => setResultsFor(broadcast), disabledReason: t('A draft has no results yet.', 'لا نتائج للمسودة بعد.') });
    if (canSend) {
      if (!draftRow) items.push({ key: 'open', label: t('Open', 'فتح'), onClick: () => edit({ ...broadcast }),
        disabledReason: broadcast.status === 'scheduled' && !startedOrDue(broadcast)
          ? t('Only a draft opens for editing. Take it back to drafts first.', 'تُفتح المسودة وحدها للتعديل. أعدها إلى المسودات أولاً.')
          : t('It has gone out or was stopped, so it cannot be edited. Duplicate it to send one like it.', 'أُرسلت أو أُوقفت فلا تُعدَّل. انسخها لإرسال مثلها.') });
      const openDraft = changed ? t('Save or close the open draft first.', 'احفظ المسودة المفتوحة أو أغلقها أولاً.') : undefined;
      items.push({ key: 'copy', label: t('Duplicate', 'نسخ'), onClick: () => duplicate(broadcast), disabledReason: busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.') : openDraft });
      if (!draftRow) items.push({ key: 'unschedule', label: t('Back to drafts', 'إعادة إلى المسودات'), onClick: () => unschedule(broadcast),
        disabledReason: busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.')
          : broadcast.status !== 'scheduled' ? t('Only a scheduled broadcast goes back to drafts.', 'تعود المجدولة وحدها إلى المسودات.')
            : startedOrDue(broadcast) ? t('Its time has come, so sending may have started. Stop it instead.', 'حان موعدها وقد يكون الإرسال بدأ. أوقفها بدلاً من ذلك.') : openDraft });
      items.push({ key: 'cancel', label: t('Cancel', 'إلغاء'), onClick: () => setConfirmation({ id: broadcast.id, action: 'cancel' }),
        disabledReason: busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.') : draftRow ? undefined : t('Only a draft can be cancelled.', 'تُلغى المسودة وحدها.') });
      items.push({ key: 'stop', label: t('Stop', 'إيقاف'), onClick: () => setConfirmation({ id: broadcast.id, action: 'stop' }),
        disabledReason: busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.') : running ? undefined : t('Only a scheduled or sending broadcast stops.', 'تتوقف المجدولة أو قيد الإرسال وحدها.') });
    }
    return items;
  };
  const tagOptions = tags.map((tag) => ({ value: tag.id, label: ar ? tag.label_ar : tag.label_en }));
  const title = t('Broadcasts', 'الرسائل الجماعية');

  return (
    <div className="min-w-0 max-w-6xl" dir={ar ? 'rtl' : 'ltr'}>
      <section className="broadcasts-card" aria-label={t('WhatsApp broadcasts', 'الرسائل الجماعية عبر واتساب')}>
        <div className="broadcasts-card__head">
          <h3 className="broadcasts-card__title">{title}
            <HelpButton topic={title}><p>{t('Each customer gets the approved template separately. Customers who asked to stop are never included. Review the recipients and the cost before scheduling.',
              'يصل القالب المعتمد لكل عميل على حدة. من طلب الإيقاف لا يُضاف أبداً. راجع المستلمين والتكلفة قبل الجدولة.')}</p></HelpButton>
          </h3>
          {canSend && !draft && <div className="broadcasts-card__actions">
            <Button tone="main" icon={<Plus />} disabledReason={lines.length === 0 ? t('Add an official line first (WhatsApp workspace → Lines).', 'أضف رقماً رسمياً أولاً من مساحة واتساب ← الخطوط.') : undefined}
              onClick={() => edit({ name: '', session_name: lines[0]?.session_name ?? '', template_name: '', template_language: 'ar', params: [], audience: { include_tags: [], exclude_tags: [], wrote_within_days: null } })}>
              {t('New broadcast', 'رسالة جماعية جديدة')}
            </Button>
          </div>}
        </div>
        {!capability.broadcastsEnabled && <p className="broadcasts-line broadcasts-line--sand" role="status">{t('Broadcasts are not switched on for your company yet. Drafts remain available; sending waits until they are.', 'الرسائل الجماعية ليست مفعّلة لشركتك بعد. تبقى المسودات متاحة، وينتظر الإرسال تفعيلها.')}</p>}
        <div ref={formArea} className="broadcasts-form-area">
        {message && !message.ok && <div className="mb-3"><FailureBanner message={message.text} attempt={message.attempt} onClose={() => setMessage(null)} /></div>}
        {message?.ok && <p className="broadcasts-line broadcasts-line--success" role="status">{message.text}</p>}

        {draft && <div className="broadcasts-form">
          <div className="broadcasts-form__row broadcasts-form__row--2">
            <TextField label={t('Name', 'الاسم')} required maxLength={120} value={draft.name} onChange={(value) => update({ ...draft, name: value })} />
            <Group label={t('Official line', 'الخط الرسمي')}>
              <ChoiceButtons label={t('Official line', 'الخط الرسمي')} value={draft.session_name}
                options={lines.map((line) => ({ value: line.session_name, label: line.verified_name ?? line.session_name }))}
                onChange={(value) => update({ ...draft, session_name: value, template_name: '', params: [] })} />
            </Group>
          </div>
          <TemplatePicker ar={ar} loaded={templatesLoaded} templates={lineTemplates} chosen={chosen}
            onChoose={(template) => update({ ...draft, template_name: template.name, template_language: template.language, params: [] })} />
          {/* Beside the form on a wide screen, under the chosen template on a narrower one. */}
          <div className="broadcasts-phone" data-empty={!chosen || undefined}>
            <TemplatePhone message={shown.message} samples={draft.params.some((value) => value.trim()) ? draft.params : shown.samples} rtl={chosen ? chosen.language.startsWith('ar') : ar}
              line={lines.find((line) => line.session_name === draft.session_name)} fallbackName={t('Your company', 'شركتك')}
              label={t('How the customer sees it', 'كما يراه العميل')} caption={t('How the customer sees it', 'كما يراه العميل')} emptyText={t('Choose a template to see it here.', 'اختر قالباً ليظهر هنا.')} />
          </div>
          {paramCount > 0 && <Group label={t("Template values: write {{name|customer}} to put the customer's name", 'قيم القالب: اكتب {{name|عميلنا}} ليظهر اسم العميل')}>
            <div className="broadcasts-form__row broadcasts-form__row--3">{Array.from({ length: paramCount }, (_, index) => (
              <TextField key={index} label={chosen ? templateBody(chosen).label(index, ar) : `{{${index + 1}}}`} required value={draft.params[index] ?? ''}
                onChange={(value) => { const params = [...draft.params]; params[index] = value; update({ ...draft, params }); }} />
            ))}</div>
          </Group>}
          {draft.audience.resend_of
            ? <Group label={t('Who receives it', 'من يستلمها')}>
              <p className="broadcasts-quiet">{t(`Those "${resendName}" did not reach for a reason that can pass. Customers who asked to stop since are left out.`,
                `من لم تصلهم «${resendName}» لسبب مؤقت، عدا من طلب الإيقاف بعدها.`)}</p>
            </Group>
            : <div className="broadcasts-form__row broadcasts-form__row--2">
            <Group label={t('Who receives it: conversations with any of these tags', 'من يستلمها: المحادثات التي لديها أي من هذه الوسوم')}>
              {tagOptions.length === 0 ? <p className="broadcasts-quiet">{t('No tags yet. Add them in Templates and tags.', 'لا توجد وسوم بعد. أضفها في «القوالب والوسوم».')}</p>
                : <ChoiceButtons multiple label={t('Tags to include', 'الوسوم المشمولة')} options={tagOptions} value={draft.audience.include_tags}
                  onChange={(value) => update({ ...draft, audience: { ...draft.audience, include_tags: value } })} />}
            </Group>
            <Group label={t('Leave out conversations with these tags', 'استبعاد المحادثات التي لديها هذه الوسوم')}>
              {tagOptions.length === 0 ? <p className="broadcasts-quiet">{t('No tags yet.', 'لا توجد وسوم بعد.')}</p>
                : <ChoiceButtons multiple label={t('Tags to leave out', 'الوسوم المستبعدة')} options={tagOptions} value={draft.audience.exclude_tags}
                  onChange={(value) => update({ ...draft, audience: { ...draft.audience, exclude_tags: value } })} />}
            </Group>
          </div>}
          <div className="broadcasts-form__row broadcasts-form__row--3">
            {!draft.audience.resend_of && <TextField label={t('Only customers who wrote within (days)', 'فقط من كتب خلال (أيام)')} optional inputMode="numeric" dir="ltr" value={draft.audience.wrote_within_days === null ? '' : String(draft.audience.wrote_within_days)}
              onChange={(value) => { const digits = value.replace(/\D/g, '').slice(0, 3); update({ ...draft, audience: { ...draft.audience, wrote_within_days: digits ? Math.min(365, Math.max(1, Number(digits))) : null } }); }} />}
            <DateTimePicker label={t('Send at (empty means now)', 'وقت الإرسال (فارغ = الآن)')} value={when} from="00:00" to="23:30" clearable optional
              onChange={(value) => { setWhen(value); setReview(null); }} placeholder={t('Send now', 'الإرسال الآن')} />
            <p className="broadcasts-reach self-end" aria-live="polite"><Users size={20} aria-hidden="true" /><span>{draft.audience.resend_of && !hasResendKey ? t('Sending again needs its own permission, which you do not have.', 'إعادة الإرسال تحتاج صلاحية خاصة لا تملكها.')
                : reachFailed ? t('The customers could not be counted.', 'تعذّر عدّ العملاء.') : reach === null ? (draft.audience.resend_of ? t('Counting…', 'جارٍ العدّ…') : t('Choose a tag or a number of days.', 'اختر وسماً أو عدد أيام.')) : t(`Customers: ${count(reach, false)}`, `العملاء: ${count(reach, true)}`)}
              {reachFailed && <Button tone="quiet" onClick={() => setReachAttempt((value) => value + 1)}>{t('Try again', 'أعد المحاولة')}</Button>}
              {reach !== null && optedOut > 0 && !draft.audience.resend_of && <span className="broadcasts-reach__out">{t(`Left out: ${count(optedOut, false)} asked to stop`, `مستبعدون: ${count(optedOut, true)} طلبوا الإيقاف`)}</span>}
              {reach !== null && withoutConsent > 0 && <span className="broadcasts-reach__out" data-reach-no-consent>{consentRequired
                ? t(`A marketing message: ${count(withoutConsent, false)} left out who have not agreed to marketing`, `رسالة تسويقية: يُستبعد ${count(withoutConsent, true)} لم يوافقوا على التسويق`)
                : t(`A marketing message: ${count(withoutConsent, false)} left out who turned marketing off in WhatsApp`, `رسالة تسويقية: يُستبعد ${count(withoutConsent, true)} أوقفوا التسويق من واتساب`)}</span>}</span></p>
          </div>
          <div className="broadcasts-actions">
            <Button tone={review ? 'secondary' : 'main'} icon={<Send />} disabled={busy} disabledReason={missing || undefined} onClick={prepareReview}>{t('Review cost', 'مراجعة التكلفة')}</Button>
            <Button tone="secondary" icon={<Save />} disabled={busy} disabledReason={!draft.name.trim() ? t('Write a name first.', 'اكتب اسماً أولاً.') : !chosen ? t('Choose an approved template.', 'اختر قالباً معتمداً.') : undefined} onClick={save}>{t('Save draft', 'حفظ المسودة')}</Button>
            <Button tone="quiet" disabled={busy} onClick={() => { setDraft(null); setReview(null); }}>{t('Close', 'إغلاق')}</Button>
          </div>
          {review && <div className="broadcasts-review" aria-live="polite">
            <h4>{t('Cost review before scheduling', 'مراجعة التكلفة قبل الجدولة')}</h4>
            <p>{t(`Recipients: ${count(review.estimate.count, false)}`, `المستلمون: ${count(review.estimate.count, true)}`)}</p>
            {capability.walletMetaBillingEnabled
              ? review.estimate.total_sar === null
                ? <p className="broadcasts-line broadcasts-line--sand">{t('Estimate unavailable: the wallet price for marketing messages is not readable, so this broadcast cannot be scheduled from the wallet.', 'التقدير غير متاح: تعذّر قراءة سعر المحفظة للرسائل التسويقية، فلا يمكن جدولة هذه الرسالة الجماعية من المحفظة.')}</p>
                : <p className="broadcasts-review__amount"><bdi dir="ltr">{count(review.estimate.count, false)} × {money(review.estimate.price_sar ?? 0, ar, 4)} = {money(review.estimate.total_sar, ar)}</bdi></p>
              : review.estimate.total_sar === null
                ? <p>{t("Meta's rate for marketing messages is not recorded in Wassel, so no amount is estimated here. Meta's own price list has the rate for your country.", 'سعر ميتا للرسائل التسويقية غير مسجّل في وصل، فلا يُقدَّر مبلغ هنا. السعر لبلدك في قائمة أسعار ميتا.')}{' '}
                  <MetaLink href={META_PRICING_URL} ar={ar}>{t("Meta's prices", 'أسعار ميتا')}</MetaLink></p>
                : <>
                  <p className="font-bold">{t("About, at Meta's list rate", 'تقريباً، بسعر ميتا المعلن')}</p>
                  <p className="broadcasts-review__amount"><bdi dir="ltr">{count(review.estimate.count, false)} × {money(review.estimate.price_sar ?? 0, ar, 4)} ≈ {money(review.estimate.total_sar, ar)}</bdi></p>
                  <p>{t("The final amount is on Meta's invoice, in Meta's currency.", 'المبلغ النهائي في فاتورة ميتا وبعملتها.')}</p>
                </>}
            <p>{capability.walletMetaBillingEnabled
              ? t('Wassel pays Meta for these messages from your wallet. Scheduling sets this amount aside in the wallet, and is refused if the wallet cannot cover it. The final charge follows what Meta reports.', 'تدفع وصل تكلفة هذه الرسائل لميتا من محفظتك. تحجز الجدولة هذا المبلغ في المحفظة، وتُرفض إن لم يكفِ الرصيد. يُحسب المبلغ النهائي وفق ما تبلغ به ميتا.')
              : t('Your card pays Meta for these messages directly. Wassel holds and charges nothing for this broadcast. Without a working card on Meta, Meta does not deliver marketing messages.', 'تدفع بطاقتك تكلفة الرسائل لميتا مباشرة، ولا تحجز وصل ولا تخصم شيئاً عن هذه الرسالة الجماعية. دون بطاقة صالحة لدى ميتا لا تُسلِّم ميتا الرسائل التسويقية.')}</p>
            {!capability.walletMetaBillingEnabled && metaWhatsAppBillingUrl(lineWaba) && <p><MetaLink href={metaWhatsAppBillingUrl(lineWaba) ?? ''} ar={ar}>{t('Check the card at Meta before sending', 'تحقق من البطاقة لدى ميتا قبل الإرسال')}</MetaLink></p>}
            <div className="broadcasts-actions">
              <Button tone="main" disabled={busy} disabledReason={capability.walletMetaBillingEnabled && review.estimate.total_sar === null ? t('No wallet price to set aside.', 'لا يوجد سعر لحجزه من المحفظة.') : undefined} onClick={confirmSchedule}>{t('Confirm schedule', 'تأكيد الجدولة')}</Button>
              <Button tone="secondary" disabled={busy} onClick={() => setReview(null)}>{t('Keep editing', 'متابعة التعديل')}</Button>
            </div>
          </div>}
        </div>}
        </div>

        {!loaded ? <LoadingShapes variant="list" rows={3} delay={0} label={t('Loading broadcasts', 'جارٍ تحميل الرسائل الجماعية')} />
          : broadcasts.length === 0 ? <EmptyLine message={t('No broadcasts yet. Each one you schedule shows here with its results.', 'لا توجد رسائل جماعية بعد. تظهر هنا كل رسالة تجدولها مع نتائجها.')} />
            : <ul className="broadcasts-list">{broadcasts.map((broadcast) => (
              <li key={broadcast.id} className="broadcasts-row">
                <div className="broadcasts-row__name">
                  <span className="broadcasts-row__title" title={broadcast.name}><Megaphone size={20} aria-hidden="true" className="me-2 inline align-[-4px] text-[var(--standard-copper)]" />{broadcast.name}</span>
                  <span className="broadcasts-quiet"><bdi dir="ltr">{broadcast.template_name}</bdi></span>
                </div>
                <div className="broadcasts-row__facts">
                  {/* A line that is not active holds its due broadcast: nothing is lost, it resumes once the line is active. */}
                  {(broadcast.status === 'sending' || (broadcast.status === 'scheduled' && !!broadcast.scheduled_at && Date.parse(broadcast.scheduled_at) <= Date.now()))
                    && heldLines.includes(broadcast.session_name)
                    ? <><StatusChip tone="sand">{t('Waiting for the line', 'بانتظار الخط')}</StatusChip>
                      <span>{t('The line is not active; sending resumes once you open it and check it with Meta.', 'الخط غير مفعّل، ويُستأنف الإرسال حين تفتحه وتتحقق منه مع ميتا.')}</span></>
                    : <StatusChip tone={STATUS[broadcast.status][2]}>{ar ? STATUS[broadcast.status][1] : STATUS[broadcast.status][0]}</StatusChip>}
                  {broadcast.last_error === 'template_values_changed' && (
                    <span>{broadcast.status === 'draft'
                      ? t('Back in drafts: the template now asks for different values. Check them, save and schedule it again; customers who already got it will not get it twice.', 'عادت إلى المسودات لأن القيم التي يحتاجها القالب تغيّرت. راجع القيم واحفظها ثم جدولها من جديد، ولن تصل مرة ثانية إلى من وصلته.')
                      : t('Stopped: the template now asks for different values, so the customers not yet reached did not get it.', 'توقفت لأن القيم التي يحتاجها القالب تغيّرت، فلم تصل إلى من لم تكن وصلته بعد.')}</span>
                  )}
                  {broadcast.total > 0 && <span>{t('Customers', 'العملاء')}: <bdi>{count(broadcast.total, ar)}</bdi></span>}
                  {broadcast.scheduled_at && <span><bdi>{dateLabel(broadcast.scheduled_at, ar)}</bdi></span>}
                </div>
                {/* One button and one menu per row (owner rules 3 and 11): every action stays listed, greyed with its
                    reason until it can be used; only a missing permission leaves one out. */}
                <div className="broadcasts-row__actions">
                  {broadcast.status === 'draft'
                    ? canSend && <Button tone="secondary" icon={<FolderOpen />} disabled={busy} onClick={() => edit({ ...broadcast })}>{t('Open', 'فتح')}</Button>
                    : <Button tone="secondary" icon={<BarChart3 />} onClick={() => setResultsFor(broadcast)}
                      disabledReason={broadcast.status === 'cancelled' && broadcast.total === 0 ? t('Cancelled before sending, so it has no results.', 'أُلغيت قبل الإرسال، فلا نتائج لها.') : undefined}>{t('Results', 'النتائج')}</Button>}
                  <ActionsMenu ariaLabel={t(`More actions for ${broadcast.name}`, `إجراءات أخرى لـ ${broadcast.name}`)} items={rowActions(broadcast)} />
                </div>
                {confirmation?.id === broadcast.id && <div className="broadcasts-row__more">
                  {confirmation?.id === broadcast.id && <>
                    <p className="broadcasts-line broadcasts-line--danger" role="alert">{confirmation.action === 'cancel' ? t('Cancel this draft? It will not be scheduled.', 'إلغاء هذه المسودة؟ لن تُجدول.') : t('Stop this broadcast? Messages already sent stay sent. Some people in this round may still get it.', 'إيقاف هذه الرسالة الجماعية؟ ما أُرسل يبقى مرسلاً، وقد تصل إلى بعض من في هذه الدفعة.')}</p>
                    <div className="broadcasts-actions">
                      <Button tone="danger" disabled={busy} onClick={() => void run(async () => { await cancelBroadcast(broadcast.id); setConfirmation(null); }, confirmation.action === 'cancel' ? t('Draft cancelled.', 'أُلغيت المسودة.') : t('Stopped.', 'أُوقفت.'))}>
                        {confirmation.action === 'cancel' ? t('Cancel draft', 'إلغاء المسودة') : t('Stop broadcast', 'إيقاف الرسالة')}
                      </Button>
                      <Button tone="secondary" disabled={busy} onClick={() => setConfirmation(null)}>{t('Keep broadcast', 'الاحتفاظ بالرسالة')}</Button>
                    </div>
                  </>}
                </div>}
              </li>
            ))}</ul>}
      </section>
      {!capability.walletMetaBillingEnabled && <BroadcastSpendCard ar={ar} lines={lines} />}
      <BroadcastResults broadcast={resultsFor} onClose={() => setResultsFor(null)}
        // A send-again's own results offer none: send again from the first broadcast, which sees every send-again of it.
        onResend={canResend && resultsFor && !resultsFor.audience.resend_of ? () => resend(resultsFor) : undefined}
        resendBlocked={busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.') : changed ? t('Save or close the open draft first.', 'احفظ المسودة المفتوحة أو أغلقها أولاً.') : undefined} />
    </div>
  );
}

/** A form part with its label above, for controls that are not a single box (P7.1). */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return <fieldset className="broadcasts-group"><legend className="broadcasts-group__label">{label}</legend>{children}</fieldset>;
}

function MetaLink({ href, ar, children }: { href: string; ar: boolean; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={standardLinkClassName(undefined, true)}>
    <ExternalLink size={20} aria-hidden="true" />{children}<span className="sr-only">{ar ? '(تفتح ميتا في نافذة جديدة)' : '(opens Meta in a new tab)'}</span>
  </a>;
}

/**
 * The line's templates as cards: name, language, category and the start of the text. Only approved ones can be
 * picked; the others stay listed, greyed, with Meta's state as the reason (P1.5). More than 7 get a search (P4.2).
 */
export function TemplatePicker({ ar, loaded, templates, chosen, onChoose }: {
  ar: boolean; loaded: boolean; templates: CloudTemplate[]; chosen: CloudTemplate | undefined; onChoose: (template: CloudTemplate) => void;
}) {
  const t = (en: string, arText: string) => ar ? arText : en;
  const [search, setSearch] = useState('');
  const label = t('Approved template', 'القالب المعتمد');
  // Approved first, then the others, each by name.
  const sorted = useMemo(() => [...templates].sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || a.name.localeCompare(b.name)), [templates]);
  const words = search.trim().toLowerCase();
  const shown = words ? sorted.filter((template) => `${template.name} ${templateBody(template).text}`.toLowerCase().includes(words)) : sorted;
  const approved = templates.filter((template) => template.status === 'APPROVED').length;
  const others = templates.length - approved;

  if (!loaded) return <Group label={label}><LoadingShapes variant="cards" rows={1} delay={0} label={t('Loading templates', 'جارٍ تحميل القوالب')} /></Group>;
  if (approved === 0) {
    return <Group label={label}>
      <EmptyLine message={others > 0
        ? t(`No approved template on this line yet (${count(others, false)} waiting or rejected at Meta).`, `لا يوجد قالب معتمد على هذا الخط بعد (${count(others, true)} بانتظار ميتا أو مرفوضة).`)
        : t('No approved template on this line yet.', 'لا يوجد قالب معتمد على هذا الخط بعد.')}
      action={{ label: t('Open templates', 'فتح القوالب'), onClick: openTemplatesTab }} />
    </Group>;
  }
  return <Group label={label}>
    {templates.length >= SEARCH_FROM && <div className="broadcasts-templates__search">
      <TextField type="search" label={t('Search templates', 'البحث في القوالب')} hideLabel placeholder={t('Template name or words in it', 'اسم القالب أو كلمات منه')} value={search} onChange={setSearch} />
    </div>}
    {others > 0 && <p className="broadcasts-quiet mb-2">{t(`Only approved templates can be sent. ${count(others, false)} more are shown greyed with Meta's reason.`, `يُرسل القالب المعتمد وحده. ${count(others, true)} أخرى ظاهرة باهتة مع سبب ميتا.`)}</p>}
    {shown.length === 0 ? <EmptyLine message={t('No template matches this search.', 'لا يوجد قالب يطابق البحث.')} action={{ label: t('Clear search', 'مسح البحث'), onClick: () => setSearch('') }} />
      : <div className="broadcasts-templates" role="radiogroup" aria-label={label}>{shown.map((template) => {
        // A file header sends the file kept for it; one made at Meta has none until it is edited in Templates.
        const fileless = templateLayout(template.components).headerMedia !== null && !template.header_file;
        const ok = template.status === 'APPROVED' && !fileless;
        const category = CATEGORY[template.category?.toUpperCase()];
        const state = NOT_READY[template.status] ?? [template.status, template.status];
        const preview = templateBody(template).text;
        return <button key={template.template_id} type="button" role="radio" aria-checked={chosen?.template_id === template.template_id} disabled={!ok}
          className="broadcasts-template" onClick={() => onChoose(template)}>
          <span className="broadcasts-template__top">
            <bdi dir="ltr" className="broadcasts-template__name" title={template.name}>{template.name}</bdi>
            <StatusChip tone="quiet">{languageName(template.language, ar)}</StatusChip>
            {category && <StatusChip tone="sand">{ar ? category[1] : category[0]}</StatusChip>}
            {template.status !== 'APPROVED' && <StatusChip tone={template.status === 'REJECTED' ? 'danger' : 'quiet'}>{ar ? state[1] : state[0]}</StatusChip>}
            {template.status === 'APPROVED' && fileless && <StatusChip tone="quiet">{t('Header file needed: add it in Templates', 'يحتاج ملف العنوان: أضفه من القوالب')}</StatusChip>}
          </span>
          <span className="broadcasts-template__preview" dir="auto">{preview || t('No text: media or buttons only.', 'بلا نص: وسائط أو أزرار فقط.')}</span>
        </button>;
      })}</div>}
  </Group>;
}
