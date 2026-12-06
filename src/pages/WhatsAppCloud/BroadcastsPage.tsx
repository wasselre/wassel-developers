// Settings → WhatsApp → Broadcasts: an approved template to conversations the sender can open, in clear steps (pick the
// template, pick the audience, pick the time, review the cost, send) beside a phone that shows the message
// (Task 1, 6 Dec 2026: ManyChat-like). Meta is paid by the customer's card by default; wallet-paid Meta billing is a
// separate opt-in. What is saved, estimated and scheduled is unchanged.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Ban, ExternalLink, FolderOpen, Megaphone, Plus, Save, Send, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import {
  audienceCount, broadcastResults, cancelBroadcast, estimateBroadcast, loadBroadcasts, loadOfficialLines, loadTags, loadTemplates,
  saveBroadcast, scheduleBroadcast, templateBody,
  type CloudBroadcast, type CloudBroadcastEstimate, type CloudTag, type CloudTemplate, type OfficialLine,
} from '@/lib/whatsappCloud/data';
import DateTimePicker from '@/pages/Records/components/DateTimePicker';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { TextField } from '@/components/ui/standard/Field';
import { MultiSearchPicker } from '@/components/ui/standard/MultiSearchPicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes } from '@/components/ui/standard/States';
import { LineNotice, lineColors } from '@/pages/Settings/components/WhatsAppLineControls';
import { count } from './format';
import { riyalText } from '@/lib/whatsappLineOrders/format';
import BroadcastSpendCard, { META_PRICING_URL, metaWhatsAppBillingUrl } from './BroadcastSpendCard';
import { PhonePreview } from './ui/PhonePreview';
import { Steps } from './ui/Steps';
import { previewOfTemplate } from './ui/templatePreview';
import './ui/waui.css';

const STATUS: Record<CloudBroadcast['status'], [string, string, StatusTone]> = {
  draft: ['Draft', 'مسودة', 'quiet'], scheduled: ['Scheduled', 'مجدولة', 'sand'], sending: ['Sending', 'قيد الإرسال', 'sand'], done: ['Sent', 'أُرسلت', 'success'], cancelled: ['Cancelled', 'أُلغيت', 'quiet'],
};
const RESULT: Record<string, [string, string]> = {
  pending: ['waiting', 'بالانتظار'], sending: ['sending', 'قيد الإرسال'], sent: ['sent', 'أُرسلت'], delivered: ['delivered', 'وصلت'],
  read: ['read', 'قُرئت'], failed: ['failed', 'تعثرت'], skipped: ['skipped', 'تُخطيت'],
};
const RESULT_ORDER = ['sent', 'delivered', 'read', 'failed', 'skipped', 'pending', 'sending'];

type Draft = Partial<CloudBroadcast> & { name: string; session_name: string; template_name: string; template_language: string; params: string[]; audience: CloudBroadcast['audience'] };
type Review = { broadcast: CloudBroadcast; estimate: CloudBroadcastEstimate };
type Confirmation = { id: string; action: 'cancel' | 'stop' };
type Step = 'message' | 'audience' | 'when' | 'send';
const STEP_ORDER: Step[] = ['message', 'audience', 'when', 'send'];

/** "0.05 ريال" / "SAR 0.05" (design standard B6.2). */
const money = (value: number, ar: boolean, digits = 2) => riyalText(value, ar, digits);

function dateLabel(value: string, ar: boolean): string {
  return new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn' : 'en-GB-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(new Date(value));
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
  const [step, setStep] = useState<Step>('message');
  const [reach, setReach] = useState<number | null>(null);
  const [whenMode, setWhenMode] = useState<'now' | 'later'>('now');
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

  const line = lines.find((item) => item.session_name === draft?.session_name);
  const lineWaba = line?.waba_id;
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
  /** Opens a draft at its first unfinished step; one that is complete opens at the cost review. */
  const edit = (next: Draft) => {
    setReach(null); setWhen(''); setWhenMode('now'); setMessage(null); setReview(null); setConfirmation(null); setDraft(next);
    // A draft opens where work is left: the message (name, template, its values), then the audience, else the cost step.
    const messageDone = !!next.name.trim() && !!next.template_name && next.params.every((value) => value?.trim());
    const audienceDone = next.audience.include_tags.length > 0 || next.audience.wrote_within_days !== null;
    setStep(!messageDone ? 'message' : !audienceDone ? 'audience' : 'send');
  };
  const update = (next: Draft) => { setDraft(next); setReview(null); };
  const toggleTag = (list: 'include_tags' | 'exclude_tags', id: string) => {
    if (!draft) return;
    update({ ...draft, audience: { ...draft.audience, [list]: draft.audience[list].includes(id) ? draft.audience[list].filter((value) => value !== id) : [...draft.audience[list], id] } });
  };
  const paramsDone = (draft?.params.slice(0, paramCount).filter((value) => value?.trim()).length ?? 0) >= paramCount;
  const ready = !!draft?.name.trim() && !!chosen && !!reach && paramsDone;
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
      await scheduleBroadcast(review.broadcast.id, whenMode === 'later' && when ? new Date(when).toISOString() : null, review.broadcast.version);
      setDraft(null); setReview(null);
    }, t('Scheduled. Messages go out from the time set.', 'جُدولت. تبدأ الرسائل من الموعد المحدد.'));
  };

  const notices = <>
    {!capability.broadcastsEnabled && <LineNotice>{t('Broadcasts are not switched on for your company yet. Drafts remain available; sending waits until they are.', 'الرسائل الجماعية ليست مفعّلة لشركتك بعد. تبقى المسودات متاحة، وينتظر الإرسال تفعيلها.')}</LineNotice>}
    {message && <LineNotice tone={message.ok ? 'success' : 'error'} role={message.ok ? 'status' : 'alert'}>{message.text}</LineNotice>}
  </>;

  if (draft) {
    const problems: Record<Step, string | null> = {
      message: !draft.name.trim() ? t('Write a name for this broadcast.', 'اكتب اسماً لهذه الرسالة الجماعية.')
        : !draft.session_name ? t('Choose the official line.', 'اختر الخط الرسمي.')
          : !chosen ? t('Choose an approved template.', 'اختر قالباً معتمداً.')
            : !paramsDone ? t('Fill every value of the template.', 'املأ كل قيم القالب.') : null,
      audience: draft.audience.include_tags.length === 0 && draft.audience.wrote_within_days === null ? t('Choose a tag or a number of days.', 'اختر وسماً أو عدد أيام.')
        : reach === 0 ? t('No customer matches. Change the tags or days.', 'لا يطابق أي عميل. غيّر الوسوم أو الأيام.') : null,
      when: whenMode === 'later' && !when ? t('Choose the time, or send now.', 'اختر الوقت، أو أرسل الآن.') : null,
      send: null,
    };
    const at = STEP_ORDER.indexOf(step);
    const firstOpen = STEP_ORDER.find((key) => problems[key]) ?? 'send';
    const reachable = STEP_ORDER[Math.max(at, STEP_ORDER.indexOf(firstOpen))] ?? 'send';
    const next = STEP_ORDER[at + 1];
    const previous = STEP_ORDER[at - 1];
    const Back = ar ? ArrowRight : ArrowLeft;
    const Forward = ar ? ArrowLeft : ArrowRight;
    const labels: Record<Step, string> = { message: t('Message', 'الرسالة'), audience: t('Audience', 'الجمهور'), when: t('When', 'الموعد'), send: t('Cost and send', 'التكلفة والإرسال') };
    const tagChoice = (list: 'include_tags' | 'exclude_tags', title: string) => tags.length > 7
      ? <MultiSearchPicker label={title} value={draft.audience[list]} onChange={(value) => update({ ...draft, audience: { ...draft.audience, [list]: value } })}
        options={tags.map((tag) => ({ value: tag.id, label: ar ? tag.label_ar : tag.label_en }))} addLabel={t('Add tags', 'إضافة وسوم')} />
      : <fieldset className="wa-fieldset"><legend>{title}</legend><div className="flex flex-wrap gap-2" role="group" aria-label={title}>
        {tags.map((tag) => <FilterChip key={tag.id} pressed={draft.audience[list].includes(tag.id)} onChange={() => toggleTag(list, tag.id)}>{ar ? tag.label_ar : tag.label_en}</FilterChip>)}
        {tags.length === 0 && <p className="wa-note">{t('No tags yet. Tags are made in Templates and tags.', 'لا توجد وسوم بعد. تُنشأ الوسوم في «القوالب والوسوم».')}</p>}
      </div></fieldset>;
    return (
      <section className="max-w-6xl min-w-0" dir={ar ? 'rtl' : 'ltr'} aria-label={t('WhatsApp broadcasts', 'الرسائل الجماعية عبر واتساب')}>
        <div className="wa-card">
          <div className="wa-section-head"><div>
            <Button tone="quiet" icon={<Back />} disabled={busy} onClick={() => { setDraft(null); setReview(null); }}>{t('Broadcasts', 'الرسائل الجماعية')}</Button>
            <h2 style={{ marginTop: 8 }}>{draft.id ? draft.name || t('Broadcast', 'رسالة جماعية') : t('New broadcast', 'رسالة جماعية جديدة')}</h2>
            <p>{t('Each customer gets the approved template separately. Customers who asked to stop are never included.', 'يصل القالب المعتمد لكل عميل على حدة. من طلب الإيقاف لا يُضاف أبداً.')}</p>
          </div></div>
          <Steps ar={ar} current={step} reachable={reachable} onSelect={(key) => setStep(key as Step)} steps={STEP_ORDER.map((key) => ({ key, label: labels[key] }))} />
          <div className="wa-editor" style={{ marginTop: 16 }}>
            <div className="wa-editor__main">
              {notices}
              {step === 'message' && <>
                <TextField label={t('Broadcast name', 'اسم الرسالة الجماعية')} value={draft.name} maxLength={120} dir="auto"
                  hint={t('Only your team sees it.', 'لا يراه إلا فريقك.')} onChange={(name) => update({ ...draft, name })} />
                {lines.length > 7 ? <SearchPicker label={t('Official line', 'الخط الرسمي')} value={draft.session_name} noRecent
                  options={lines.map((item) => ({ value: item.session_name, label: item.verified_name ?? item.session_name }))}
                  onChange={(session_name) => update({ ...draft, session_name, template_name: '', params: [] })} />
                  : <div className="wa-fieldset"><span className="wa-caption" aria-hidden="true">{t('Official line', 'الخط الرسمي')}</span>
                    <ChoiceButtons label={t('Official line', 'الخط الرسمي')} value={draft.session_name}
                      options={lines.map((item) => ({ value: item.session_name, label: item.verified_name ?? item.session_name }))}
                      onChange={(session_name) => update({ ...draft, session_name, template_name: '', params: [] })} /></div>}
                {usable.length === 0 ? <p className="wa-note">{t('No approved template on this line yet. Make one in Templates; Meta reviews it, usually within a day.', 'لا يوجد قالب معتمد على هذا الخط بعد. أنشئ واحداً في «القوالب»؛ تراجعه ميتا غالباً خلال يوم.')}</p>
                  : <SearchPicker label={t('Approved template', 'القالب المعتمد')} noRecent value={chosen?.template_id ?? ''}
                    options={usable.map((template) => ({ value: template.template_id, label: `${template.name} (${template.language})`, description: templateBody(template).text.slice(0, 80) }))}
                    onChange={(id) => { const template = usable.find((item) => item.template_id === id); if (template) update({ ...draft, template_name: template.name, template_language: template.language, params: [] }); }} />}
                {paramCount > 0 && <div className="wa-grid-2">{Array.from({ length: paramCount }, (_, index) => (
                  <TextField key={index} label={t(`Template value {{${index + 1}}}`, `قيمة القالب {{${index + 1}}}`)} dir="auto" value={draft.params[index] ?? ''}
                    hint={t("Write {{name|customer}} for the customer's name.", 'اكتب {{name|عميلنا}} ليظهر اسم العميل.')}
                    onChange={(value) => { const params = [...draft.params]; params[index] = value; update({ ...draft, params }); }} />
                ))}</div>}
              </>}
              {step === 'audience' && <>
                {tagChoice('include_tags', t('Who receives it: conversations with any of these tags', 'من يستلمها: المحادثات التي لديها أي من هذه الوسوم'))}
                {tagChoice('exclude_tags', t('Leave out conversations with these tags', 'استبعاد المحادثات التي لديها هذه الوسوم'))}
                <div style={{ maxWidth: 320 }}><TextField label={t('Only customers who wrote within (days, optional)', 'فقط من كتب خلال (أيام، اختياري)')} type="text" inputMode="numeric" dir="ltr"
                  value={draft.audience.wrote_within_days === null ? '' : String(draft.audience.wrote_within_days)}
                  onChange={(value) => { const digits = value.replace(/\D/g, '').slice(0, 3); update({ ...draft, audience: { ...draft.audience, wrote_within_days: digits ? Math.min(365, Math.max(1, Number(digits))) : null } }); }} /></div>
                <div className="wa-review" aria-live="polite">
                  <p className="wa-note"><Users aria-hidden="true" />{t('Customers who will get it', 'العملاء الذين ستصلهم')}</p>
                  <p className="wa-big"><bdi>{reach === null ? '—' : count(reach, ar)}</bdi></p>
                  {reach === null && <p className="wa-row__meta">{t('Choose a tag or a number of days.', 'اختر وسماً أو عدد أيام.')}</p>}
                </div>
              </>}
              {step === 'when' && <>
                <div className="wa-fieldset"><span className="wa-caption" aria-hidden="true">{t('When to send', 'موعد الإرسال')}</span>
                  <ChoiceButtons label={t('When to send', 'موعد الإرسال')} value={whenMode}
                    options={[{ value: 'now', label: t('Right after you confirm', 'فور التأكيد') }, { value: 'later', label: t('At a time I choose', 'في وقت أختاره') }]}
                    onChange={(value) => { setWhenMode(value as 'now' | 'later'); setReview(null); }} /></div>
                {whenMode === 'later' && <div className="wa-fieldset"><span className="wa-caption">{t('Send at', 'وقت الإرسال')}</span>
                  <div className="max-w-md"><DateTimePicker mode="datetime" value={when} onChange={(value) => { setWhen(value); setReview(null); }} placeholder={t('Choose a time', 'اختر وقتاً')} /></div></div>}
              </>}
              {step === 'send' && <>
                <dl className="wa-stats">
                  <div><dt>{t('Template', 'القالب')}</dt><dd dir="ltr">{draft.template_name || '—'}</dd></div>
                  <div><dt>{t('Line', 'الخط')}</dt><dd><bdi>{line?.verified_name ?? draft.session_name}</bdi></dd></div>
                  <div><dt>{t('Customers', 'العملاء')}</dt><dd><bdi>{reach === null ? '—' : count(reach, ar)}</bdi></dd></div>
                  <div><dt>{t('When', 'الموعد')}</dt><dd><bdi>{whenMode === 'later' && when ? dateLabel(new Date(when).toISOString(), ar) : t('Right after you confirm', 'فور التأكيد')}</bdi></dd></div>
                </dl>
                {!review && <p className="wa-note">{t('Review the cost first. Nothing is scheduled until you confirm.', 'راجع التكلفة أولاً. لا يُجدول شيء قبل تأكيدك.')}</p>}
                {review && <div className="wa-review" aria-live="polite">
                  <h3 className="text-lg font-bold">{t('Cost review before scheduling', 'مراجعة التكلفة قبل الجدولة')}</h3>
                  <p className="text-base">{t(`Recipients: ${count(review.estimate.count, false)}`, `المستلمون: ${count(review.estimate.count, true)}`)}</p>
                  {capability.walletMetaBillingEnabled
                    ? review.estimate.total_sar === null
                      ? <LineNotice>{t('Estimate unavailable: the wallet price for marketing messages is not readable, so this broadcast cannot be scheduled from the wallet.', 'التقدير غير متاح: تعذّر قراءة سعر المحفظة للرسائل التسويقية، فلا يمكن جدولة هذه الرسالة الجماعية من المحفظة.')}</LineNotice>
                      : <p className="wa-big"><bdi dir="ltr">{count(review.estimate.count, false)} × {money(review.estimate.price_sar ?? 0, ar, 4)} = {money(review.estimate.total_sar, ar)}</bdi></p>
                    : review.estimate.total_sar === null
                      ? <p className="text-base leading-7">{t("Meta's rate for marketing messages is not recorded in Wassel, so no amount is estimated here. Meta's own price list has the rate for your country.", 'سعر ميتا للرسائل التسويقية غير مسجّل في وصل، فلا يُقدَّر مبلغ هنا. السعر لبلدك في قائمة أسعار ميتا.')}{' '}
                        <a href={META_PRICING_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-bold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: lineColors.earth }}><ExternalLink size={20} aria-hidden="true" />{t("Meta's prices", 'أسعار ميتا')}<span className="sr-only">{t('(opens Meta in a new tab)', '(تفتح ميتا في نافذة جديدة)')}</span></a></p>
                      : <div className="space-y-1">
                        <p className="text-base font-bold">{t("About, at Meta's list rate", 'تقريباً، بسعر ميتا المعلن')}</p>
                        <p className="wa-big"><bdi dir="ltr">{count(review.estimate.count, false)} × {money(review.estimate.price_sar ?? 0, ar, 4)} ≈ {money(review.estimate.total_sar, ar)}</bdi></p>
                        <p className="text-base leading-7">{t("The final amount is on Meta's invoice, in Meta's currency.", 'المبلغ النهائي في فاتورة ميتا وبعملتها.')}</p>
                      </div>}
                  <p className="text-base leading-7">{capability.walletMetaBillingEnabled
                    ? t('Wassel pays Meta for these messages from your wallet. Scheduling sets this amount aside in the wallet, and is refused if the wallet cannot cover it. The final charge follows what Meta reports.', 'تدفع وصل تكلفة هذه الرسائل لميتا من محفظتك. تحجز الجدولة هذا المبلغ في المحفظة، وتُرفض إن لم يكفِ الرصيد. يُحسب المبلغ النهائي وفق ما تبلغ به ميتا.')
                    : t('Your card pays Meta for these messages directly. Wassel holds and charges nothing for this broadcast. Without a working card on Meta, Meta does not deliver marketing messages.', 'تدفع بطاقتك تكلفة الرسائل لميتا مباشرة، ولا تحجز وصل ولا تخصم شيئاً عن هذه الرسالة الجماعية. دون بطاقة صالحة لدى ميتا لا تُسلِّم ميتا الرسائل التسويقية.')}</p>
                  {!capability.walletMetaBillingEnabled && metaWhatsAppBillingUrl(lineWaba) && <p className="text-base"><a href={metaWhatsAppBillingUrl(lineWaba) ?? undefined} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-bold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: lineColors.earth }}><ExternalLink size={20} aria-hidden="true" />{t('Check the card at Meta before sending', 'تحقق من البطاقة لدى ميتا قبل الإرسال')}<span className="sr-only">{t('(opens Meta in a new tab)', '(تفتح ميتا في نافذة جديدة)')}</span></a></p>}
                </div>}
              </>}
              <div className="wa-editor__actions">
                {previous && <Button tone="secondary" icon={<Back />} disabled={busy} onClick={() => setStep(previous)}>{t('Back', 'السابق')}</Button>}
                <Button tone="quiet" icon={<Save />} disabled={busy || !draft.name.trim() || !chosen} onClick={save}>{t('Save draft', 'حفظ المسودة')}</Button>
                <span className="wa-push flex flex-wrap gap-2">
                  {next && <Button icon={<Forward />} disabledReason={problems[step] ?? undefined} onClick={() => setStep(next)}>{t('Next', 'التالي')}</Button>}
                  {!next && <Button tone={review ? 'secondary' : 'main'} icon={<Send />} busy={busy && !review} disabled={busy}
                    disabledReason={busy || ready ? undefined : problems.message ?? problems.audience ?? problems.when ?? t('Counting the customers…', 'جارٍ عدّ العملاء…')} onClick={prepareReview}>{t('Review cost', 'مراجعة التكلفة')}</Button>}
                  {!next && review && <Button disabled={busy || (capability.walletMetaBillingEnabled && review.estimate.total_sar === null)} onClick={confirmSchedule}>{t('Confirm schedule', 'تأكيد الجدولة')}</Button>}
                </span>
              </div>
            </div>
            <aside className="wa-editor__side" aria-label={t('Message preview', 'معاينة الرسالة')}>
              {chosen ? <PhonePreview ar={ar} businessName={line?.verified_name ?? t('Your business', 'نشاطك التجاري')} message={previewOfTemplate(chosen)}
                values={draft.params.map((value) => value.replace(/\{\{\s*name\s*\|\s*([^}]*)\}\}/g, (_m, fallback: string) => fallback || t('the customer', 'العميل')))}
                caption={t('What each customer receives.', 'ما يصل لكل عميل.')} />
                : <PhonePreview ar={ar} businessName={line?.verified_name ?? t('Your business', 'نشاطك التجاري')} message={{ body: '' }} caption={t('Choose a template to see it here.', 'اختر قالباً ليظهر هنا.')} />}
            </aside>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-6xl min-w-0" dir={ar ? 'rtl' : 'ltr'} aria-label={t('WhatsApp broadcasts', 'الرسائل الجماعية عبر واتساب')}>
      <div className="wa-card">
        <div className="wa-section-head">
          <div>
            <h2>{t('Broadcasts', 'الرسائل الجماعية')}</h2>
            <p>{t('One approved template to many customers. Review who gets it and what it costs before it goes out.', 'قالب معتمد واحد لعملاء كثيرين. راجع من يستلمه وكم يكلّف قبل الإرسال.')}</p>
          </div>
          {canSend && <Button icon={<Plus />} disabled={lines.length === 0} disabledReason={lines.length === 0 && loaded ? t('Connect an official line first.', 'اربط خطاً رسمياً أولاً.') : undefined}
            onClick={() => edit({ name: '', session_name: lines[0]?.session_name ?? '', template_name: '', template_language: 'ar', params: [], audience: { include_tags: [], exclude_tags: [], wrote_within_days: null } })}>{t('New broadcast', 'رسالة جماعية جديدة')}</Button>}
        </div>
        <div className="grid gap-3">{notices}</div>
        {!loaded ? <LoadingShapes variant="list" rows={3} label={t('Loading broadcasts', 'جارٍ تحميل الرسائل الجماعية')} /> : broadcasts.length === 0 ? <p className="wa-note" style={{ paddingBlock: 16 }}>{t('No broadcasts yet. Your first one appears here with its results.', 'لا توجد رسائل جماعية بعد. تظهر هنا أولاها مع نتائجها.')}</p> : <ul className="wa-list">{broadcasts.map((broadcast) => (
          <li key={broadcast.id}>
            <div className="wa-row">
              <Megaphone size={20} aria-hidden="true" style={{ color: lineColors.copper }} />
              <h3 className="wa-row__title">{broadcast.name}</h3>
              <StatusChip tone={STATUS[broadcast.status][2]}>{ar ? STATUS[broadcast.status][1] : STATUS[broadcast.status][0]}</StatusChip>
              <span className="wa-row__meta"><bdi dir="ltr">{broadcast.template_name}</bdi>{broadcast.total > 0 && <> · {t(`Customers: ${count(broadcast.total, false)}`, `العملاء: ${count(broadcast.total, true)}`)}</>}{broadcast.scheduled_at && <> · <bdi>{dateLabel(broadcast.scheduled_at, ar)}</bdi></>}</span>
              <span className="wa-row__push">
                {broadcast.status !== 'draft' && <Button tone="secondary" onClick={() => void broadcastResults(broadcast.id).then((result) => setResults((all) => ({ ...all, [broadcast.id]: result }))).catch((error: unknown) => setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) }))}>{t('Results', 'النتائج')}</Button>}
                {canSend && broadcast.status === 'draft' && <Button tone="secondary" icon={<FolderOpen />} disabled={busy} onClick={() => edit({ ...broadcast })}>{t('Open', 'فتح')}</Button>}
                {canSend && (broadcast.status === 'draft' || ['scheduled', 'sending'].includes(broadcast.status)) && <Button tone="quiet" icon={<Ban />} disabled={busy} onClick={() => setConfirmation({ id: broadcast.id, action: broadcast.status === 'draft' ? 'cancel' : 'stop' })}>{broadcast.status === 'draft' ? t('Cancel', 'إلغاء') : t('Stop', 'إيقاف')}</Button>}
              </span>
            </div>
            {confirmation?.id === broadcast.id && <div className="mt-3 grid gap-3"><LineNotice tone="error" role="alert">{confirmation.action === 'cancel' ? t('Cancel this draft? It will not be scheduled.', 'إلغاء هذه المسودة؟ لن تُجدول.') : t('Stop this broadcast? Messages already sent stay sent.', 'إيقاف هذه الرسالة الجماعية؟ ما أُرسل يبقى مرسلاً.')}</LineNotice>
              <div className="flex flex-wrap gap-2"><Button tone="danger" disabled={busy} onClick={() => void run(async () => { await cancelBroadcast(broadcast.id); setConfirmation(null); }, confirmation.action === 'cancel' ? t('Draft cancelled.', 'أُلغيت المسودة.') : t('Stopped.', 'أُوقفت.'))}>{t('Confirm', 'تأكيد')}</Button><Button tone="secondary" disabled={busy} onClick={() => setConfirmation(null)}>{t('Keep broadcast', 'الاحتفاظ بالرسالة')}</Button></div></div>}
            {results[broadcast.id] && <dl className="wa-stats" style={{ marginTop: 12 }}>{Object.entries(results[broadcast.id] ?? {}).sort(([a], [b]) => RESULT_ORDER.indexOf(a) - RESULT_ORDER.indexOf(b)).map(([status, value]) => (
              <div key={status}><dt>{ar ? RESULT[status]?.[1] ?? status : RESULT[status]?.[0] ?? status}</dt><dd><bdi>{count(value, ar)}</bdi></dd></div>
            ))}</dl>}
          </li>
        ))}</ul>}
      </div>
      {!capability.walletMetaBillingEnabled && <BroadcastSpendCard ar={ar} lines={lines} />}
    </section>
  );
}
