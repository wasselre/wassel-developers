// Sales → Broadcasts: an approved template to conversations the sender can open.
// Meta is paid by the customer's card by default; wallet-paid Meta billing is a separate opt-in.
import { formatFull } from '@/components/ui/standard/dates';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ExternalLink, FolderOpen, Megaphone, Plus, Save, Send, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import {
  audienceCount, broadcastResults, cancelBroadcast, estimateBroadcast, loadBroadcasts, loadOfficialLines, loadTags, loadTemplates,
  saveBroadcast, scheduleBroadcast, templateBody,
  type CloudBroadcast, type CloudBroadcastEstimate, type CloudTag, type CloudTemplate, type OfficialLine,
} from '@/lib/whatsappCloud/data';
import DateTimePicker from '@/pages/Records/components/DateTimePicker';
import { LineButton, LineField, LineNotice, LinePanel, lineColors, lineInputClass, lineInputStyle } from '@/pages/Settings/components/WhatsAppLineControls';
import { count } from './format';
import { riyalText } from '@/lib/whatsappLineOrders/format';
import BroadcastSpendCard, { META_PRICING_URL, metaWhatsAppBillingUrl } from './BroadcastSpendCard';

const STATUS: Record<CloudBroadcast['status'], [string, string]> = {
  draft: ['Draft', 'مسودة'], scheduled: ['Scheduled', 'مجدولة'], sending: ['Sending', 'قيد الإرسال'], done: ['Sent', 'أُرسلت'], cancelled: ['Cancelled', 'أُلغيت'],
};
const RESULT: Record<string, [string, string]> = {
  pending: ['waiting', 'بالانتظار'], sending: ['sending', 'قيد الإرسال'], sent: ['sent', 'أُرسلت'], delivered: ['delivered', 'وصلت'],
  read: ['read', 'قُرئت'], failed: ['failed', 'تعثرت'], skipped: ['skipped', 'تُخطيت'],
};

type Draft = Partial<CloudBroadcast> & { name: string; session_name: string; template_name: string; template_language: string; params: string[]; audience: CloudBroadcast['audience'] };
type Review = { broadcast: CloudBroadcast; estimate: CloudBroadcastEstimate };
type Confirmation = { id: string; action: 'cancel' | 'stop' };

/** "0.05 ريال" / "SAR 0.05" (design standard B6.2). */
const money = (value: number, ar: boolean, digits = 2) => riyalText(value, ar, digits);

/** «الجمعة 11 ديسمبر · 7:16 ص», Riyadh time (B6.3, B6.4). */
function dateLabel(value: string, ar: boolean): string {
  return formatFull(new Date(value), new Date(), ar ? 'ar' : 'en');
}

export default function BroadcastsPage() {
  const ar = useAppStore((state) => state.language === 'ar');
  const t = (en: string, arText: string) => ar ? arText : en;
  const canSend = useHas('sales', 'broadcasts.send');
  const capability = cloudCapability();
  const [broadcasts, setBroadcasts] = useState<CloudBroadcast[]>([]);
  const [tags, setTags] = useState<CloudTag[]>([]);
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reach, setReach] = useState<number | null>(null);
  const [when, setWhen] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [results, setResults] = useState<Record<string, Record<string, number>>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(() => loadBroadcasts().then(setBroadcasts).catch((error: unknown) => setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) })).finally(() => setLoaded(true)), []);
  useEffect(() => {
    void reload();
    void loadTags().then(setTags).catch((error: unknown) => console.error('[broadcasts] tags:', error));
    void loadTemplates().then(setTemplates).catch((error: unknown) => console.error('[broadcasts] templates:', error));
    void loadOfficialLines().then(setLines).catch((error: unknown) => console.error('[broadcasts] lines:', error));
  }, [reload]);

  const lineWaba = lines.find((line) => line.session_name === draft?.session_name)?.waba_id;
  const usable = useMemo(() => templates.filter((template) => template.status === 'APPROVED' && template.waba_id === lineWaba), [templates, lineWaba]);
  const chosen = usable.find((template) => template.name === draft?.template_name && template.language === draft?.template_language);
  const paramCount = chosen ? templateBody(chosen).params : 0;

  useEffect(() => {
    if (!draft) return;
    const audience = draft.audience;
    if (audience.include_tags.length === 0 && audience.wrote_within_days === null) { setReach(null); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      void audienceCount(audience).then((result) => { if (alive) setReach(result.count); }).catch((error: unknown) => console.error('[broadcasts] audience:', error));
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [draft?.audience]);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setMessage(null);
    try { await work(); setMessage({ ok: true, text: done }); await reload(); }
    catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) }); }
    finally { setBusy(false); }
  };
  const edit = (next: Draft) => { setReach(null); setWhen(''); setMessage(null); setReview(null); setConfirmation(null); setDraft(next); };
  const update = (next: Draft) => { setDraft(next); setReview(null); };
  const toggleTag = (list: 'include_tags' | 'exclude_tags', id: string) => {
    if (!draft) return;
    update({ ...draft, audience: { ...draft.audience, [list]: draft.audience[list].includes(id) ? draft.audience[list].filter((value) => value !== id) : [...draft.audience[list], id] } });
  };
  const ready = !!draft?.name.trim() && !!chosen && !!reach && (draft?.params.slice(0, paramCount).filter((value) => value?.trim()).length ?? 0) >= paramCount;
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
      await scheduleBroadcast(review.broadcast.id, when ? new Date(when).toISOString() : null, review.broadcast.version);
      setDraft(null); setReview(null);
    }, t('Scheduled. Messages go out from the time set.', 'جُدولت. تبدأ الرسائل من الموعد المحدد.'));
  };

  const showResults = (id: string) => void broadcastResults(id).then((result) => setResults((all) => ({ ...all, [id]: result }))).catch((error: unknown) => setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) }));
  const rowActions = (broadcast: CloudBroadcast): ActionsMenuItem[] => {
    const draftRow = broadcast.status === 'draft';
    const running = ['scheduled', 'sending'].includes(broadcast.status);
    const items: ActionsMenuItem[] = [];
    if (draftRow) items.push({ key: 'results', label: t('Results', 'النتائج'), onClick: () => showResults(broadcast.id), disabledReason: t('A draft has no results yet.', 'لا نتائج للمسودة بعد.') });
    if (canSend) {
      if (!draftRow) items.push({ key: 'open', label: t('Open', 'فتح'), onClick: () => edit({ ...broadcast }), disabledReason: t('Only a draft opens for editing.', 'تُفتح المسودة وحدها للتعديل.') });
      items.push({ key: 'cancel', label: t('Cancel', 'إلغاء'), onClick: () => setConfirmation({ id: broadcast.id, action: 'cancel' }),
        disabledReason: busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.') : draftRow ? undefined : t('Only a draft can be cancelled.', 'تُلغى المسودة وحدها.') });
      items.push({ key: 'stop', label: t('Stop', 'إيقاف'), onClick: () => setConfirmation({ id: broadcast.id, action: 'stop' }),
        disabledReason: busy ? t('Wait for the current step.', 'انتظر انتهاء الخطوة الحالية.') : running ? undefined : t('Only a scheduled or sending broadcast stops.', 'تتوقف المجدولة أو قيد الإرسال وحدها.') });
    }
    return items;
  };

  return (
    <section className="max-w-6xl min-w-0" dir={ar ? 'rtl' : 'ltr'} aria-label={t('WhatsApp broadcasts', 'الرسائل الجماعية عبر واتساب')}>
      <LinePanel
        title={t('Broadcasts', 'الرسائل الجماعية')} hintInHelp
        hint={t('Each customer gets the approved template separately. Customers who asked to stop are never included. Review the recipients and the cost before scheduling.',
          'يصل القالب المعتمد لكل عميل على حدة. من طلب الإيقاف لا يُضاف أبداً. راجع المستلمين والتكلفة قبل الجدولة.')}
      >
        {canSend && !draft && <div className="mb-4"><LineButton tone="primary" disabled={lines.length === 0} onClick={() => edit({ name: '', session_name: lines[0]?.session_name ?? '', template_name: '', template_language: 'ar', params: [], audience: { include_tags: [], exclude_tags: [], wrote_within_days: null } })}><Plus size={20} aria-hidden="true" />{t('New broadcast', 'رسالة جماعية جديدة')}</LineButton></div>}
        {!capability.broadcastsEnabled && <div className="mb-3"><LineNotice>{t('Broadcasts are not switched on for your company yet. Drafts remain available; sending waits until they are.', 'الرسائل الجماعية ليست مفعّلة لشركتك بعد. تبقى المسودات متاحة، وينتظر الإرسال تفعيلها.')}</LineNotice></div>}
        {message && <div className="mb-3"><LineNotice tone={message.ok ? 'success' : 'error'} role={message.ok ? 'status' : 'alert'}>{message.text}</LineNotice></div>}

        {draft && <div className="mb-5 space-y-4 rounded-2xl border p-4" style={{ borderColor: lineColors.border }}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <LineField label={t('Name', 'الاسم')}><input aria-label={t('Broadcast name', 'اسم الرسالة الجماعية')} className={lineInputClass} style={lineInputStyle} maxLength={120} value={draft.name} onChange={(event) => update({ ...draft, name: event.target.value })} /></LineField>
            <Choice label={t('Official line', 'الخط الرسمي')}>
              {lines.map((line) => <ChoiceButton key={line.session_name} selected={draft.session_name === line.session_name} onClick={() => update({ ...draft, session_name: line.session_name, template_name: '', params: [] })}>{line.verified_name ?? line.session_name}</ChoiceButton>)}
            </Choice>
          </div>
          <Choice label={t('Approved template', 'القالب المعتمد')}>
            {usable.map((template) => <ChoiceButton key={template.template_id} selected={chosen?.template_id === template.template_id} onClick={() => update({ ...draft, template_name: template.name, template_language: template.language, params: [] })}>{`${template.name} (${template.language})`}</ChoiceButton>)}
          </Choice>
          {chosen && <p className="whitespace-pre-wrap rounded-xl p-3 text-base" style={{ background: lineColors.sand, color: lineColors.shade }} dir="auto">{templateBody(chosen).text}</p>}
          {paramCount > 0 && <div className="grid grid-cols-1 gap-3 md:grid-cols-3">{Array.from({ length: paramCount }, (_, index) => (
            <LineField key={index} label={t(`Value {{${index + 1}}}: use {{name|customer}} for the customer's name`, `القيمة {{${index + 1}}}: اكتب {{name|عميلنا}} ليظهر اسم العميل`)}>
              <input aria-label={t(`Template value ${index + 1}`, `قيمة القالب ${index + 1}`)} className={lineInputClass} style={lineInputStyle} value={draft.params[index] ?? ''} onChange={(event) => { const params = [...draft.params]; params[index] = event.target.value; update({ ...draft, params }); }} />
            </LineField>
          ))}</div>}
          <Choice multiple label={t('Who receives it: conversations with any of these tags', 'من يستلمها: المحادثات التي لديها أي من هذه الوسوم')}>
            {tags.map((tag) => <ChoiceButton multiple key={tag.id} selected={draft.audience.include_tags.includes(tag.id)} onClick={() => toggleTag('include_tags', tag.id)}>{ar ? tag.label_ar : tag.label_en}</ChoiceButton>)}
          </Choice>
          <Choice multiple label={t('Leave out conversations with these tags', 'استبعاد المحادثات التي لديها هذه الوسوم')}>
            {tags.map((tag) => <ChoiceButton multiple key={tag.id} selected={draft.audience.exclude_tags.includes(tag.id)} onClick={() => toggleTag('exclude_tags', tag.id)}>{ar ? tag.label_ar : tag.label_en}</ChoiceButton>)}
          </Choice>
          <LineField label={t('Only customers who wrote within (days, optional)', 'فقط من كتب خلال (أيام، اختياري)')}>
            <input aria-label={t('Days since the customer wrote', 'الأيام منذ آخر رسالة من العميل')} type="text" inputMode="numeric" dir="ltr" className={`${lineInputClass} max-w-40`} style={lineInputStyle} value={draft.audience.wrote_within_days ?? ''}
              onChange={(event) => { const digits = event.target.value.replace(/\D/g, '').slice(0, 3); update({ ...draft, audience: { ...draft.audience, wrote_within_days: digits ? Math.min(365, Math.max(1, Number(digits))) : null } }); }} />
          </LineField>
          <p className="flex items-center gap-2 text-base"><Users size={20} aria-hidden="true" />{reach === null ? t('Choose a tag or a number of days.', 'اختر وسماً أو عدد أيام.') : t(`Customers: ${count(reach, false)}`, `العملاء: ${count(reach, true)}`)}</p>
          <LineField label={t('Send at (empty means now)', 'وقت الإرسال (فارغ = الآن)')}>
            <div className="max-w-md"><DateTimePicker mode="datetime" value={when} onChange={(value) => { setWhen(value); setReview(null); }} placeholder={t('Send now', 'الإرسال الآن')} /></div>
          </LineField>
          <div className="flex flex-wrap gap-2">
            <LineButton disabled={busy || !draft.name.trim() || !chosen} onClick={save}><Save size={20} aria-hidden="true" />{t('Save draft', 'حفظ المسودة')}</LineButton>
            <LineButton tone={review ? 'secondary' : 'primary'} disabled={busy || !ready} onClick={prepareReview}><Send size={20} aria-hidden="true" />{t('Review cost', 'مراجعة التكلفة')}</LineButton>
            <LineButton tone="quiet" disabled={busy} onClick={() => { setDraft(null); setReview(null); }}>{t('Close', 'إغلاق')}</LineButton>
          </div>
          {review && <div className="space-y-3 rounded-2xl border p-4" style={{ borderColor: lineColors.copper, background: lineColors.cream }} aria-live="polite">
            <h4 className="text-lg font-bold">{t('Cost review before scheduling', 'مراجعة التكلفة قبل الجدولة')}</h4>
            <p className="text-base">{t(`Recipients: ${count(review.estimate.count, false)}`, `المستلمون: ${count(review.estimate.count, true)}`)}</p>
            {capability.walletMetaBillingEnabled
              ? review.estimate.total_sar === null
                ? <LineNotice>{t('Estimate unavailable: the wallet price for marketing messages is not readable, so this broadcast cannot be scheduled from the wallet.', 'التقدير غير متاح: تعذّر قراءة سعر المحفظة للرسائل التسويقية، فلا يمكن جدولة هذه الرسالة الجماعية من المحفظة.')}</LineNotice>
                : <p className="text-xl font-bold"><bdi dir="ltr">{count(review.estimate.count, false)} × {money(review.estimate.price_sar ?? 0, ar, 4)} = {money(review.estimate.total_sar, ar)}</bdi></p>
              : review.estimate.total_sar === null
                ? <p className="text-base leading-7">{t("Meta's rate for marketing messages is not recorded in Wassel, so no amount is estimated here. Meta's own price list has the rate for your country.", 'سعر ميتا للرسائل التسويقية غير مسجّل في وصل، فلا يُقدَّر مبلغ هنا. السعر لبلدك في قائمة أسعار ميتا.')}{' '}
                  <a href={META_PRICING_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-bold standard-link focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: lineColors.earth }}><ExternalLink size={20} aria-hidden="true" />{t("Meta's prices", 'أسعار ميتا')}<span className="sr-only">{t('(opens Meta in a new tab)', '(تفتح ميتا في نافذة جديدة)')}</span></a></p>
                : <div className="space-y-1">
                  <p className="text-base font-bold">{t("About, at Meta's list rate", 'تقريباً، بسعر ميتا المعلن')}</p>
                  <p className="text-xl font-bold"><bdi dir="ltr">{count(review.estimate.count, false)} × {money(review.estimate.price_sar ?? 0, ar, 4)} ≈ {money(review.estimate.total_sar, ar)}</bdi></p>
                  <p className="text-base leading-7">{t("The final amount is on Meta's invoice, in Meta's currency.", 'المبلغ النهائي في فاتورة ميتا وبعملتها.')}</p>
                </div>}
            <p className="text-base leading-7">{capability.walletMetaBillingEnabled
              ? t('Wassel pays Meta for these messages from your wallet. Scheduling sets this amount aside in the wallet, and is refused if the wallet cannot cover it. The final charge follows what Meta reports.', 'تدفع وصل تكلفة هذه الرسائل لميتا من محفظتك. تحجز الجدولة هذا المبلغ في المحفظة، وتُرفض إن لم يكفِ الرصيد. يُحسب المبلغ النهائي وفق ما تبلغ به ميتا.')
              : t('Your card pays Meta for these messages directly. Wassel holds and charges nothing for this broadcast. Without a working card on Meta, Meta does not deliver marketing messages.', 'تدفع بطاقتك تكلفة الرسائل لميتا مباشرة، ولا تحجز وصل ولا تخصم شيئاً عن هذه الرسالة الجماعية. دون بطاقة صالحة لدى ميتا لا تُسلِّم ميتا الرسائل التسويقية.')}</p>
            {!capability.walletMetaBillingEnabled && metaWhatsAppBillingUrl(lineWaba) && <p className="text-base"><a href={metaWhatsAppBillingUrl(lineWaba) ?? undefined} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-bold standard-link focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: lineColors.earth }}><ExternalLink size={20} aria-hidden="true" />{t('Check the card at Meta before sending', 'تحقق من البطاقة لدى ميتا قبل الإرسال')}<span className="sr-only">{t('(opens Meta in a new tab)', '(تفتح ميتا في نافذة جديدة)')}</span></a></p>}
            <div className="flex flex-wrap gap-2"><LineButton tone="primary" disabled={busy || (capability.walletMetaBillingEnabled && review.estimate.total_sar === null)} onClick={confirmSchedule}>{t('Confirm schedule', 'تأكيد الجدولة')}</LineButton><LineButton disabled={busy} onClick={() => setReview(null)}>{t('Keep editing', 'متابعة التعديل')}</LineButton></div>
          </div>}
        </div>}

        {!loaded ? <div className="space-y-2 py-2" role="status" aria-label={t('Loading broadcasts', 'جارٍ تحميل الرسائل الجماعية')}>{[0, 1, 2].map((n) => <div key={n} className="h-12 rounded-xl animate-pulse" style={{ background: lineColors.sand }} />)}</div> : broadcasts.length === 0 ? <p className="py-4 text-base">{t('No broadcasts yet.', 'لا توجد رسائل جماعية بعد.')}</p> : <ul className="divide-y" style={{ borderColor: lineColors.border }}>{broadcasts.map((broadcast) => (
          <li key={broadcast.id} className="py-4">
            <div className="flex flex-wrap items-center gap-2">
              <Megaphone size={20} aria-hidden="true" style={{ color: lineColors.earth }} />
              <span className="font-bold break-words">{broadcast.name}</span>
              <span dir="ltr" className="text-sm">{broadcast.template_name}</span>
              <span className="rounded-full px-3 py-1 text-sm" style={{ background: lineColors.sand, color: lineColors.shade }}>{ar ? STATUS[broadcast.status][1] : STATUS[broadcast.status][0]}</span>
              {broadcast.total > 0 && <span className="text-sm">{t(`Customers: ${count(broadcast.total, false)}`, `العملاء: ${count(broadcast.total, true)}`)}</span>}
              {broadcast.scheduled_at && <span className="text-sm"><bdi>{dateLabel(broadcast.scheduled_at, ar)}</bdi></span>}
              {/* One button and one menu per row (owner rules 3 and 11): every action stays listed, greyed with its reason
                  until it can be used; only a missing permission leaves one out. */}
              <span className="ms-auto flex flex-wrap items-center gap-2">
                {broadcast.status === 'draft'
                  ? canSend && <LineButton disabled={busy} onClick={() => edit({ ...broadcast })}><FolderOpen size={20} aria-hidden="true" />{t('Open', 'فتح')}</LineButton>
                  : <LineButton onClick={() => showResults(broadcast.id)}>{t('Results', 'النتائج')}</LineButton>}
                <ActionsMenu ariaLabel={t(`More actions for ${broadcast.name}`, `إجراءات أخرى لـ ${broadcast.name}`)} items={rowActions(broadcast)} />
              </span>
            </div>
            {confirmation?.id === broadcast.id && <div className="mt-3 space-y-3"><LineNotice tone="error" role="alert">{confirmation.action === 'cancel' ? t('Cancel this draft? It will not be scheduled.', 'إلغاء هذه المسودة؟ لن تُجدول.') : t('Stop this broadcast? Messages already sent stay sent.', 'إيقاف هذه الرسالة الجماعية؟ ما أُرسل يبقى مرسلاً.')}</LineNotice><div className="flex flex-wrap gap-2"><LineButton tone="danger" disabled={busy} onClick={() => void run(async () => { await cancelBroadcast(broadcast.id); setConfirmation(null); }, confirmation.action === 'cancel' ? t('Draft cancelled.', 'أُلغيت المسودة.') : t('Stopped.', 'أُوقفت.'))}>{t('Confirm', 'تأكيد')}</LineButton><LineButton disabled={busy} onClick={() => setConfirmation(null)}>{t('Keep broadcast', 'الاحتفاظ بالرسالة')}</LineButton></div></div>}
            {results[broadcast.id] && <p className="mt-2 text-sm">{Object.entries(results[broadcast.id] ?? {}).map(([status, value]) => `${count(value, ar)} ${ar ? RESULT[status]?.[1] ?? status : RESULT[status]?.[0] ?? status}`).join(' · ')}</p>}
          </li>
        ))}</ul>}
      </LinePanel>
      {!capability.walletMetaBillingEnabled && <BroadcastSpendCard ar={ar} lines={lines} />}
    </section>
  );
}

/** One choice (radio group), or several (toggle buttons) when `multiple`. */
function Choice({ label, children, multiple = false }: { label: string; children: ReactNode; multiple?: boolean }) {
  return <fieldset><legend className="mb-2 text-base font-bold" style={{ color: lineColors.earth }}>{label}</legend><div className="flex flex-wrap gap-2" role={multiple ? 'group' : 'radiogroup'} aria-label={label}>{children}</div></fieldset>;
}

function ChoiceButton({ selected, onClick, children, multiple = false }: { selected: boolean; onClick: () => void; children: ReactNode; multiple?: boolean }) {
  return <button type="button" {...(multiple ? { 'aria-pressed': selected } : { role: 'radio', 'aria-checked': selected })} onClick={onClick} className="min-h-11 max-w-full rounded-xl border px-4 py-2 text-start text-base font-bold" style={{ background: selected ? lineColors.sand : lineColors.white, color: lineColors.earth, borderColor: selected ? lineColors.copper : lineColors.border }}>{children}</button>;
}
