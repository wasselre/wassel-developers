// Settings → WhatsApp → Lines → «الخط الرسمي»: one official line at a time, picked at the top of its card (Saad, 12 Dec 2026),
// with Meta sign-up or manual ids, then the shared activation check.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BadgeCheck, Check, ChevronDown, ChevronUp, Plus, RefreshCw, Save } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { formatDate, formatTime, toDateValue, toTimeValue } from '@/components/ui/standard/dates';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { LoadingShapes } from '@/components/ui/standard/States';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import '@/pages/Settings/components/whatsappLines.css';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { normalizeWhatsAppPhone, validOwnSession, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import { checkCloudLine, cloudCapability, loadCloudLines, refreshCloudLineHealth, saveCloudLine, type CloudLineDraft, type CloudLineFacts } from '@/lib/whatsappCloud/client';
import { setWhatsAppPairing as livePairing } from '@/lib/whatsappSetup/client';
import { lineHealth, messagingLimitLabel, nameStatusLabel, qualityLabel } from './format';
import OfficialSignupButton from './OfficialSignupButton';
import { LineOwnerPicker } from '@/pages/Settings/components/WhatsAppLineOwner';
import OfficialReadinessCard from './OfficialReadinessCard';
import BusinessProfileCard from './BusinessProfileCard';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import WhatsAppLinePhone from '@/pages/Settings/components/WhatsAppLinePhone';

/** The calls the card makes; a local preview hands in stand-ins. */
export interface OfficialLineServices {
  load: () => Promise<CloudLineDraft[]>;
  save: (draft: CloudLineDraft) => Promise<CloudLineDraft>;
  check: (session: string) => Promise<CloudLineDraft>;
  setPairing: (draft: CloudLineDraft, enabled: boolean) => Promise<Partial<CloudLineDraft>>;
  /** Meta's facts read again without activating; optional so previews need not stand one in. */
  health?: (session: string) => Promise<Partial<CloudLineFacts> | null>;
}
const liveServices: OfficialLineServices = { load: () => loadCloudLines(), save: (draft) => saveCloudLine(draft), check: (session) => checkCloudLine(session), setPairing: (draft, enabled) => livePairing(draft, enabled), health: (session) => refreshCloudLineHealth(session) };

/** Health older than this is read again from Meta when the page opens (api/_lib/whatsappCloud/activation.ts). */
const HEALTH_FRESH_MS = 6 * 60 * 60 * 1000;
/** The open, checked lines whose health is stale: read again in the background, one after another. */
export function staleLines(rows: CloudLineDraft[], now = Date.now()): string[] {
  return rows.filter((row) => row.version > 0 && row.pairing_enabled && row.cloud?.checked_at && now - new Date(row.cloud.checked_at).getTime() > HEALTH_FRESH_MS).map((row) => row.session_name);
}

/** Each saved line's stored purpose: an owner is offered only on a line saved as Sales, whatever its card shows now. */
function savedPurposes(rows: CloudLineDraft[]): Record<string, WhatsAppDraft['purpose']> {
  return Object.fromEntries(rows.filter((row) => row.version > 0).map((row) => [row.session_name, row.purpose]));
}

function emptyLine(existing: CloudLineDraft[]): CloudLineDraft {
  const taken = new Set(existing.map((line) => line.session_name));
  let n = 1;
  while (taken.has(n === 1 ? 'app_official' : `app_official_${n}`)) n += 1;
  return { session_name: n === 1 ? 'app_official' : `app_official_${n}`, expected_phone: null, purpose: 'sales', label_ar: 'الخط الرسمي', label_en: 'Official line', pairing_enabled: false, inbound_enabled: false, version: 0, provider: 'meta_cloud', phone_number_id: '', waba_id: '', cloud: null };
}

const PICK = 'wa-official-pick';
const PICKED = 'wa-official-line';
/** The default names a line gets; a line still called so is named by its number in the picker alone (P13.S2.1). */
const DEFAULT_NAMES = new Set(['الخط الرسمي', 'Official line', '']);

/**
 * One card (P13.S4): the official lines picked at its top («الخط الرسمي 1 | الخط الرسمي 2», the shared ViewSwitch), then
 * the chosen line: its facts from Meta, its names and number, its owner and its four stages. Meta's ids are needed to
 * add a line by hand, so they show on a new line and sit behind «التفاصيل التقنية» on a saved one (P13.S8.1).
 * `signup` false leaves out the Facebook sign-up where the card beside it offers it.
 */
export default function OfficialLinesPanel({ signup = true, readiness = true, services = liveServices }: {
  signup?: boolean;
  /** False where the page draws the sign-up readiness card beside this one. */
  readiness?: boolean;
  services?: OfficialLineServices;
} = {}) {
  const ar = useAppStore((state) => state.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  const canCheckSignup = useHas('technical', 'whatsapp.official.connect');
  // Official sales lines belong to a salesperson like any other line (BW-S7-6); the owner is chosen on the line's own card.
  const canAssignOwner = useHas('sales', 'lines.assign');
  const canEditProfile = useHas('whatsapp', 'whatsapp.lines.profile');
  const capability = cloudCapability();
  const live = capability.inboundEnabled || capability.sendingEnabled;
  const [lines, setLines] = useState<CloudLineDraft[]>([]);
  const [picked, setPicked] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [technical, setTechnical] = useState(false);
  // What each saved line is stored as, apart from the purpose its card may show unsaved.
  const [savedPurpose, setSavedPurpose] = useState<Record<string, WhatsAppDraft['purpose']>>({});
  // A line whose owner is being saved: its steps wait, so they carry the version that save returns.
  const [ownerSaving, setOwnerSaving] = useState<string | null>(null);
  const blocked = !!busy || !!ownerSaving;
  const t = (en: string, arText: string) => ar ? arText : en;
  const load = async () => {
    try { const rows = await services.load(); setLines(rows); setSavedPurpose(savedPurposes(rows)); setReady(true); setError(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  useEffect(() => { let alive = true; void services.load().then((rows) => { if (alive) { setLines(rows); setSavedPurpose(savedPurposes(rows)); setReady(true); } }).catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); }); return () => { alive = false; }; }, [services]);
  // Health is kept current without a click: a stale open line is read again from Meta once the page has loaded. A failure
  // is quiet (the stored facts and their date stay on screen, and «آخر تحقق» says how old they are).
  const refreshed = useRef(false);
  const [reading, setReading] = useState<string | null>(null);
  const [pausing, setPausing] = useState(false);
  useEffect(() => {
    const read = services.health;
    if (!ready || refreshed.current || !read || !live || !(canConnect || canCheckSignup)) return;
    refreshed.current = true;
    void (async () => {
      for (const session of staleLines(lines)) {
        setReading(session);
        const facts = await read(session).catch((cause: unknown) => { console.warn('[whatsapp-cloud] line health not read:', cause instanceof Error ? cause.message : String(cause)); return null; });
        if (!facts) {
          // The refusal is stored with its reason: show it now rather than the "check again" one (review BW-3b).
          const stored = await services.load().catch(() => null);
          const fresh = stored?.find((row) => row.session_name === session)?.cloud;
          if (fresh) setLines((rows) => rows.map((row) => row.session_name === session && row.cloud ? { ...row, cloud: { ...row.cloud, ...fresh } } : row));
        }
        if (facts) setLines((rows) => rows.map((row) => row.session_name === session && row.cloud ? { ...row, cloud: { ...row.cloud, ...facts } } : row));
      }
      setReading(null);
    })();
  }, [ready, lines, services, live, canConnect, canCheckSignup]);
  const change = (index: number, patch: Partial<CloudLineDraft>) => setLines((rows) => rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  const run = async (index: number, step: () => Promise<CloudLineDraft>, done: string) => {
    const line = lines[index]; if (!line) return;
    setBusy(line.session_name); setError(null); setNotice(null);
    try {
      const saved = await step();
      setLines((rows) => rows.map((row, i) => i === index ? { ...row, ...saved } : row)); setNotice(done);
      setSavedPurpose((purposes) => ({ ...purposes, [saved.session_name || line.session_name]: saved.purpose }));
      void useAppStore.getState().loadWhatsAppNumbers().catch((cause: unknown) => console.error('[whatsapp-cloud] device list refresh failed:', cause));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(null); }
  };
  const save = (index: number) => {
    const line = lines[index]; if (!line) return;
    if (!validOwnSession(line.session_name)) { setError(t('The line name starts with app_ then lowercase letters, digits or underscores.', 'اسم الخط يبدأ بـ app_ ثم حروف إنجليزية صغيرة أو أرقام.')); return; }
    let phone: string | null;
    try { phone = normalizeWhatsAppPhone(line.expected_phone ?? ''); } catch { phone = null; }
    if (!phone) { setError(t("Enter the line's number with its country code.", 'أدخل رقم الخط مع رمز الدولة.')); return; }
    void run(index, () => services.save({ ...line, expected_phone: phone }), t('Line saved. Open it, then check it with Meta.', 'حُفظ الخط. افتحه ثم تحقق منه مع ميتا.'));
  };
  const choose = (index: number) => { setPicked(index); setNotice(null); setTechnical(false); };
  const addLine = () => { setLines((rows) => [...rows, emptyLine(rows)]); choose(lines.length); };

  const index = Math.min(picked, Math.max(0, lines.length - 1));
  const line = lines[index];
  const title = t('Official lines', 'الخطوط الرسمية');
  const help = <HelpButton topic={title}>
    <p>{t("Official WhatsApp lines on Meta's platform. Connect a new number with Facebook, or add one by hand with Meta's ids.", 'خطوط واتساب الرسمية على منصة ميتا. اربط رقماً جديداً عبر فيسبوك، أو أضفه يدوياً بمعرّفات ميتا.')}</p>
    <p>{t('Each line is saved, opened, then checked with Meta, which activates it. Pause a line to edit it.', 'يُحفظ كل خط ثم يُفتح ثم يُتحقق منه مع ميتا فيُفعَّل. أوقف الخط لتعديله.')}</p>
  </HelpButton>;
  const addButton = canConnect && ready
    ? <Button tone="secondary" icon={<Plus />} disabledReason={lines.some((row) => row.version === 0) ? t('Save the current line before adding another.', 'احفظ الخط الحالي قبل إضافة خط آخر.') : undefined} onClick={addLine}>{t('Add by hand', 'إضافة يدوية')}</Button>
    : null;
  const pickerShown = lines.length > 1;
  const name = line ? (ar ? line.label_ar : line.label_en) || line.session_name : title;
  const health = line?.inbound_enabled ? lineHealth(line.cloud, ar, Date.now(), reading === line.session_name) : null;
  const status = !line ? null : line.version === 0 ? { label: t('Not saved', 'غير محفوظ'), tone: 'quiet' as const } : line.inbound_enabled ? { label: t('Active', 'مفعّل'), tone: 'success' as const } : line.pairing_enabled ? { label: t('Open, not checked', 'مفتوح وبانتظار التحقق'), tone: 'sand' as const } : { label: t('Closed', 'مغلق'), tone: 'quiet' as const };

  return <section className="wa-lines" dir={ar ? 'rtl' : 'ltr'} aria-label={t('Official WhatsApp lines', 'خطوط واتساب الرسمية')}>
    <article className="wa-card" aria-label={title}>
      <div className="wa-card__head">
        {pickerShown
          ? <ViewSwitch id={PICK} panelId={PICKED} label={title} value={String(index)} onChange={(key) => choose(Number(key))}
            items={lines.map((_, i) => ({ key: String(i), label: t(`Official line ${i + 1}`, `الخط الرسمي ${i + 1}`) }))} />
          : null}
        {(!pickerShown || (line && !DEFAULT_NAMES.has((ar ? line.label_ar : line.label_en).trim()))) && <div className="wa-official__name">
          {!pickerShown && <BadgeCheck aria-hidden="true" />}<h2>{name}</h2></div>}
        {/* The number shows once (P13.S2.1): in its field for those who edit it, here for everyone else. */}
        {!canConnect && line?.expected_phone && <bdi className="wa-card__phone" dir="ltr">{line.expected_phone}</bdi>}
        {/* One chip (review UI-1): an active line's state in its health's tone, «مفعّل · سليم». */}
        {status && <span aria-label={t('Line status', 'حالة الخط')}><StatusChip tone={health ? health.tone : status.tone}>{health ? `${status.label} · ${health.label}` : status.label}</StatusChip></span>}
        <div className="wa-card__tools wa-official__tools">{help}{addButton}</div>
      </div>
      {health?.reason && <p className={`wa-banner wa-banner--${health.tone === 'danger' ? 'danger' : 'sand'}`} role="status">{health.reason}</p>}
      <p className="wa-card__line wa-card__line--warn">{t('Never add a number linked to the cloud phone today: moving it unlinks it there.', 'لا تُضف رقماً مربوطاً بالهاتف السحابي اليوم؛ نقله يفصله عنه.')}</p>
      {!live && <p className="wa-banner">{t('Official lines are not switched on for your company yet. Lines can be prepared; checking with Meta, sending and receiving wait until they are.', 'الخطوط الرسمية ليست مفعّلة لشركتك بعد. يمكن تجهيز الخطوط، ويبقى التحقق مع ميتا والإرسال والاستقبال بانتظار تفعيلها.')}</p>}
      {signup && <OfficialSignupButton checklist onConnected={() => void load()} />}
      {error && <div className="wa-card__head"><p role="alert" className="wa-banner wa-banner--danger">{error}</p><Button tone="secondary" icon={<RefreshCw />} onClick={() => void load()}>{t('Try loading again', 'إعادة التحميل')}</Button></div>}
      {notice && <p role="status" className="wa-banner wa-banner--done">{notice}</p>}
      {!ready && !error && <LoadingShapes variant="form" rows={2} label={t('Loading official lines', 'جارٍ تحميل الخطوط الرسمية')} />}
      {ready && lines.length === 0 && <p className="wa-card__line">{t('Connected official numbers will appear here.', 'ستظهر هنا أرقام الخطوط الرسمية بعد ربطها.')}</p>}
      {line && <div className="wa-official__line" {...(pickerShown ? { role: 'tabpanel', id: PICKED, 'aria-labelledby': viewSwitchTabId(PICK, String(index)) } : {})}>
        <LineBody key={line.session_name + index} ar={ar} line={line} index={index} canConnect={canConnect} live={live} blocked={blocked}
          technical={technical || line.version === 0} onTechnical={line.version === 0 ? undefined : () => setTechnical((open) => !open)} techOpen={technical}
          change={(patch) => change(index, patch)} save={() => save(index)}
          open={() => void run(index, async () => ({ ...line, ...(await services.setPairing(line, true)) }), t('The line is open. Check it with Meta to activate it.', 'فُتح الخط. تحقق منه مع ميتا لتفعيله.'))}
          check={() => void run(index, () => services.check(line.session_name), t('Meta confirmed the number. The line is active.', 'أكدت ميتا الرقم، والخط مفعّل.'))}
          pause={() => setPausing(true)}
          owner={canAssignOwner && line.purpose === 'sales' && line.version > 0 && savedPurpose[line.session_name] === 'sales'
            ? <LineOwnerPicker draft={line} ar={ar} lines={lines} disabled={!!busy} onBusyChange={(saving) => setOwnerSaving(saving ? line.session_name : null)} onSaved={(saved) => change(index, saved)} />
            : null} />
      </div>}
      {/* Resuming takes opening the line and a check with Meta, not one click, so pausing asks first and says what waits
          (review BW-2, P3.2; owner rule 15 Dec: work is held, never lost). */}
      {line && <ConfirmAction open={pausing} onClose={() => setPausing(false)}
        title={t('Pause this line?', 'إيقاف هذا الخط؟')}
        consequence={t(
          'Nothing goes out while it is paused: a broadcast still sending and running flows wait, and resume once you open the line and check it with Meta again. Customers\' messages still reach the chats, but neither the assistant nor a flow answers them until then. Meta allows free replies only within 24 hours of a customer\'s last message, so a conversation that waits longer goes to a salesperson.',
          'لا يخرج من الخط شيء ما دام متوقفاً: الرسالة الجماعية الجارية والمسارات الآلية تنتظر، وتُستأنف حين تفتح الخط وتتحقق منه مع ميتا من جديد. أما رسائل العملاء فتصل إلى المحادثات كالمعتاد، ولا يرد عليها المساعد ولا المسارات حتى يعود الخط. وميتا لا تسمح بالرد الحر إلا خلال 24 ساعة من آخر رسالة للعميل، فالمحادثة التي تنتظر أكثر من ذلك تنتقل إلى موظف المبيعات.')}
        actionLabel={t('Pause the line', 'إيقاف الخط')}
        onConfirm={async () => { setPausing(false); await run(index, async () => ({ ...line, ...(await services.setPairing(line, false)) }), t('The line is paused. What was waiting to go out resumes once you open it and check it with Meta.', 'أُوقف الخط. وما ينتظر الإرسال يُستأنف حين تفتحه وتتحقق منه مع ميتا.')); }} />}
    </article>
    {/* What customers see on the chosen number, once Meta has it active (docs/whatsapp/workspace.md). */}
    {line && line.inbound_enabled && canEditProfile && capability.businessProfileEnabled === true && <BusinessProfileCard ar={ar} session={line.session_name} />}
    {readiness && canCheckSignup && <OfficialReadinessCard ar={ar} />}
  </section>;
}

/** The chosen line: Meta's facts, its fields side by side (owner rule 10), its owner, then every stage at once (owner rule 3). */
function LineBody({ ar, line, canConnect, live, blocked, technical, techOpen, onTechnical, owner, change, save, open, check, pause }: {
  ar: boolean; line: CloudLineDraft; index: number; canConnect: boolean; live: boolean; blocked: boolean; technical: boolean; techOpen: boolean;
  onTechnical?: () => void; owner: ReactNode; change: (patch: Partial<CloudLineDraft>) => void; save: () => void; open: () => void; check: () => void; pause: () => void;
}) {
  const t = (en: string, arText: string) => ar ? arText : en;
  const locked = line.pairing_enabled;
  const saved = line.version > 0;
  const checked = !!line.cloud?.checked_at;
  const checkedAt = line.cloud?.checked_at ? (() => {
    const at = new Date(line.cloud.checked_at), language = ar ? 'ar' : 'en';
    const [weekday, ...date] = formatDate(toDateValue(at), new Date(), language).split(' ');
    return { date: date.join(' '), when: `${weekday} · ${formatTime(toTimeValue(at), language)}` };
  })() : null;
  const stateLine = line.inbound_enabled ? t('This line receives and sends messages.', 'هذا الخط يستقبل الرسائل ويرسلها.')
    : locked ? t('Check it with Meta to activate it.', 'تحقق منه مع ميتا لتفعيله.') : t('This line is paused: nothing goes out, and customers\' messages still reach the chats.', 'هذا الخط متوقف: لا يخرج منه شيء، وتصل رسائل العملاء إلى المحادثات.');
  const wait = blocked ? t('Wait for the current step', 'انتظر انتهاء الخطوة الحالية') : undefined;
  const steps: { key: string; name: string; note?: string; state: 'done' | 'now' | 'later'; button: ReactNode }[] = [
    { key: 'save', name: t('Save the line', 'حفظ الخط'), state: saved ? 'done' : 'now',
      button: <Button tone="secondary" icon={<Save />} disabledReason={locked ? t('Pause the line to edit it', 'أوقف الخط لتعديله') : wait} onClick={save}>{t('Save the line', 'حفظ الخط')}</Button> },
    { key: 'open', name: t('Open the line', 'فتح الخط'), state: locked ? 'done' : saved ? 'now' : 'later',
      button: <Button tone="secondary" disabledReason={locked ? t('The line is open', 'الخط مفتوح') : !saved ? t('Save the line first', 'احفظ الخط أولاً') : wait} onClick={open}>{t('Open the line', 'فتح الخط')}</Button> },
    { key: 'check', name: t('Check with Meta', 'التحقق مع ميتا'), state: line.inbound_enabled ? 'done' : locked ? 'now' : 'later',
      button: <Button tone="secondary" icon={<RefreshCw />} disabledReason={!locked ? t('Open the line first', 'افتح الخط أولاً') : !live ? t('Official lines are not switched on yet', 'الخطوط الرسمية غير مفعّلة بعد') : wait}
        onClick={check}>{line.inbound_enabled ? t('Check again with Meta', 'إعادة التحقق مع ميتا') : t('Check with Meta and activate', 'التحقق مع ميتا والتفعيل')}</Button> },
    { key: 'pause', name: t('Pause when needed', 'إيقاف الخط عند الحاجة'), note: t('Nothing goes out until you open it and check it with Meta again; then what was waiting resumes.', 'لا يخرج منه شيء حتى تفتحه وتتحقق منه مع ميتا من جديد، ثم يُستأنف ما كان ينتظر.'), state: 'later',
      button: <Button tone="quiet" disabledReason={!locked ? t('The line is not open', 'الخط غير مفتوح') : wait} onClick={pause}>{t('Pause the line', 'إيقاف الخط')}</Button> },
  ];
  // A saved line's fields stand beside its phone, under Meta's facts, so no room is left empty (P13).
  const fields = canConnect && <div className="wa-fields">
    <TextField label={t('Arabic label', 'الاسم بالعربية')} maxLength={120} value={line.label_ar} disabled={locked} onChange={(value) => change({ label_ar: value })} />
    <TextField label={t('English label', 'الاسم بالإنجليزية')} maxLength={120} value={line.label_en} disabled={locked} onChange={(value) => change({ label_en: value })} />
    <TextField label={t('Phone number', 'رقم الهاتف')} type="tel" dir="ltr" value={line.expected_phone ?? ''} disabled={locked} onChange={(value) => change({ expected_phone: value || null })} />
    <div className="wa-fields__wide">
      <ChoiceButtons label={t('Used for', 'الاستخدام')} value={line.purpose} onChange={(value) => { if (!locked) change({ purpose: value as WhatsAppDraft['purpose'] }); }}
        options={[{ value: 'sales', label: t('Sales and customers', 'المبيعات والعملاء'), disabled: locked }, { value: 'operations', label: t('Internal operations', 'التواصل التشغيلي الداخلي'), disabled: locked }]} />
    </div>
    {onTechnical && <div className="wa-fields__end">
      <Button tone="quiet" icon={techOpen ? <ChevronUp /> : <ChevronDown />} aria-expanded={techOpen} aria-controls="wa-official-technical" onClick={onTechnical}>{t('Technical details', 'التفاصيل التقنية')}</Button>
    </div>}
  </div>;
  return <>
    {line.cloud?.signup_error && <p role="alert" className="wa-banner wa-banner--danger">{(ar ? line.cloud.signup_error.ar : line.cloud.signup_error.en) || t('Meta did not finish sign-up. Start again.', 'لم تكمل ميتا التسجيل. أعد المحاولة.')}</p>}
    {/* The line as customers see it, beside Meta's facts in four aligned boxes (Saad, 12 Dec 2026; P13.S3). Until Meta
        is asked the boxes show a quiet «—», never a guess (P13.S3.5). */}
    {saved && <div className="wa-official__overview"><div className="wa-official__overview-grid">
      <WhatsAppLinePhone ar={ar} name={line.cloud?.verified_name || (ar ? line.label_ar : line.label_en) || line.session_name} phone={line.expected_phone}
        verified={line.cloud?.name_status === 'APPROVED'} status="" label={t('The line as customers see it on WhatsApp', 'الخط كما يراه العملاء على واتساب')}
        bubbles={[{ key: 'state', from: 'in', children: stateLine }]} />
      <div className="wa-official__beside">
      <KeyFigures label={t("Meta's facts about this number", 'بيانات ميتا عن هذا الرقم')} items={[
        { key: 'name', label: t('Name review', 'مراجعة الاسم'), value: checked ? nameStatusLabel(line.cloud!.name_status, ar) : undefined, kind: 'text' },
        { key: 'quality', label: t('Quality', 'الجودة'), value: checked ? qualityLabel(line.cloud!.quality_rating, ar) : undefined, kind: 'text' },
        { key: 'limit', label: t('Daily limit', 'الحد اليومي'), value: checked ? messagingLimitLabel(line.cloud!.messaging_limit, ar) : undefined, kind: 'text' },
        // A short date in the box and the weekday and time under it, so it is never cut (KeyFigure `kind`).
        { key: 'checked', label: t('Checked with Meta', 'آخر تحقق'), value: checkedAt ? <bdi>{checkedAt.date}</bdi> : undefined, hint: checkedAt ? <bdi>{checkedAt.when}</bdi> : undefined, kind: 'text' },
      ]} />
      {fields}
      </div>
    </div></div>}
    {!saved && fields}
    {canConnect && technical && <div className="wa-fields" id="wa-official-technical">
      <TextField label={t('Line name', 'اسم الخط')} dir="ltr" value={line.session_name} disabled={saved} onChange={(value) => change({ session_name: value })} />
      <TextField label={t('Meta phone number id', 'معرّف الرقم لدى ميتا')} dir="ltr" inputMode="numeric" value={line.phone_number_id} disabled={locked} onChange={(value) => change({ phone_number_id: value.replace(/\D/g, '') })} />
      <TextField label={t('WhatsApp account id', 'معرّف حساب واتساب')} dir="ltr" inputMode="numeric" value={line.waba_id} disabled={locked} onChange={(value) => change({ waba_id: value.replace(/\D/g, '') })} />
    </div>}
    {owner}
    {canConnect && <ol className="wa-stages" aria-label={t('Line stages', 'مراحل الخط')}>
      {steps.map((step, i) => <li key={step.key} className="wa-stages__row">
        <span className="wa-stages__what"><span className={`wa-stages__mark${step.state === 'done' ? ' wa-stages__mark--done' : step.state === 'now' ? ' wa-stages__mark--now' : ''}`} aria-hidden="true">{step.state === 'done' ? <Check /> : i + 1}</span><span className="wa-stages__name">{step.name}{step.note && <span className="wa-stages__note">{step.note}</span>}</span></span>
        {step.button}
      </li>)}
    </ol>}
  </>;
}
