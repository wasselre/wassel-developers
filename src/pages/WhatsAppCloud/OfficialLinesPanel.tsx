// Settings → WhatsApp → Official lines: Meta sign-up or manual ids, then the shared activation check.
import { useEffect, useState, type ReactNode } from 'react';
import { BadgeCheck, Check, Plus, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatFull } from '@/components/ui/standard/dates';
import '@/pages/Settings/components/whatsappLines.css';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { setWhatsAppPairing } from '@/lib/whatsappSetup/client';
import { normalizeWhatsAppPhone, validOwnSession, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import { checkCloudLine, cloudCapability, loadCloudLines, saveCloudLine, type CloudLineDraft } from '@/lib/whatsappCloud/client';
import { LineButton, LineNotice, LinePanel, lineColors } from '@/pages/Settings/components/WhatsAppLineControls';
import { messagingLimitLabel, nameStatusLabel, qualityLabel } from './format';
import OfficialSignupButton from './OfficialSignupButton';
import { LineOwnerPicker } from '@/pages/Settings/components/WhatsAppLineOwner';
import OfficialReadinessCard from './OfficialReadinessCard';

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

/** `signup` false leaves out the Facebook sign-up button where the page already offers it (Settings → WhatsApp → «إضافة خط»). */
export default function OfficialLinesPanel({ signup = true }: { signup?: boolean } = {}) {
  const ar = useAppStore((state) => state.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  const canCheckSignup = useHas('technical', 'whatsapp.official.connect');
  // Official sales lines belong to a salesperson like any other line (BW-S7-6); the owner is chosen on the line's own card.
  const canAssignOwner = useHas('sales', 'lines.assign');
  const capability = cloudCapability();
  const live = capability.inboundEnabled || capability.sendingEnabled;
  const [lines, setLines] = useState<CloudLineDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What each saved line is stored as, apart from the purpose its card may show unsaved.
  const [savedPurpose, setSavedPurpose] = useState<Record<string, WhatsAppDraft['purpose']>>({});
  // A line whose owner is being saved: its steps wait, so they carry the version that save returns.
  const [ownerSaving, setOwnerSaving] = useState<string | null>(null);
  const blocked = !!busy || !!ownerSaving;
  const t = (en: string, arText: string) => ar ? arText : en;
  const load = async () => {
    try { const rows = await loadCloudLines(); setLines(rows); setSavedPurpose(savedPurposes(rows)); setReady(true); setError(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  useEffect(() => { let alive = true; void loadCloudLines().then((rows) => { if (alive) { setLines(rows); setSavedPurpose(savedPurposes(rows)); setReady(true); } }).catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); }); return () => { alive = false; }; }, []);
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
    void run(index, () => saveCloudLine({ ...line, expected_phone: phone }), t('Line saved. Open it, then check it with Meta.', 'حُفظ الخط. افتحه ثم تحقق منه مع ميتا.'));
  };

  return <section className="max-w-5xl min-w-0 space-y-4" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'خطوط واتساب الرسمية' : 'Official WhatsApp lines'}>
    <LinePanel title={t("Official lines on Meta's platform", 'الخطوط الرسمية على منصة ميتا')} hint={capability.signupEnabled ? t('Connect a new number with Facebook. A number linked to the cloud phone today must never be added here: moving it unlinks it from the cloud phone.', 'اربط رقماً جديداً عبر فيسبوك. لا يضاف هنا أي رقم مربوط بالهاتف السحابي اليوم، فنقله يفصله عن الهاتف السحابي.') : t("Official sign-up with Facebook opens after Meta's approval. A number linked to the cloud phone today must never be added here.", 'يفتح التسجيل الرسمي عبر فيسبوك بعد موافقة ميتا. لا يضاف هنا أي رقم مربوط بالهاتف السحابي اليوم.')}>
      <div className="space-y-4">
        {signup && <OfficialSignupButton onConnected={() => void load()} />}
        {!live && <LineNotice><ShieldAlert size={20} aria-hidden="true" className="inline-block align-middle me-2" />{t('Official lines are not switched on for your company yet. Lines can be prepared; checking with Meta, sending and receiving wait until they are.', 'الخطوط الرسمية ليست مفعّلة لشركتك بعد. يمكن تجهيز الخطوط، ويبقى التحقق مع ميتا والإرسال والاستقبال بانتظار تفعيلها.')}</LineNotice>}
        {error && <div className="space-y-3"><LineNotice tone="error" role="alert">{error}</LineNotice><LineButton onClick={() => void load()}>{t('Try loading again', 'إعادة التحميل')}</LineButton></div>}
        {notice && <LineNotice tone="success">{notice}</LineNotice>}
        {!ready && !error && <div className="space-y-2" role="status" aria-label={t('Loading official lines', 'جارٍ تحميل الخطوط الرسمية')}>{[0, 1].map((n) => <div key={n} className="h-24 rounded-2xl animate-pulse" style={{ background: lineColors.sand }} />)}</div>}
        {ready && lines.length === 0 && <p className="py-4 text-base">{t('Connected official numbers will appear here.', 'ستظهر هنا أرقام الخطوط الرسمية بعد ربطها.')}</p>}
        <div className="space-y-4">{lines.map((line, index) => {
          const locked = line.pairing_enabled;
          const saved = line.version > 0;
          const name = (ar ? line.label_ar : line.label_en) || line.session_name;
          const status = line.inbound_enabled ? { label: t('Active', 'مفعّل'), tone: 'success' as const } : line.pairing_enabled ? { label: t('Open, not checked', 'مفتوح وبانتظار التحقق'), tone: 'sand' as const } : { label: t('Closed', 'مغلق'), tone: 'quiet' as const };
          const wait = blocked ? t('Wait for the current step', 'انتظر انتهاء الخطوة الحالية') : undefined;
          // Every step stays on the card (owner rule 3); one that cannot run yet is greyed with its reason.
          const steps: { key: string; name: string; state: 'done' | 'now' | 'later'; button: ReactNode }[] = [
            { key: 'save', name: t('Save the line', 'حفظ الخط'), state: saved ? 'done' : 'now',
              button: <Button tone="secondary" icon={<Save />} disabledReason={locked ? t('Pause the line to edit it', 'أوقف الخط لتعديله') : wait} onClick={() => save(index)}>{t('Save the line', 'حفظ الخط')}</Button> },
            { key: 'open', name: t('Open the line', 'فتح الخط'), state: locked ? 'done' : saved ? 'now' : 'later',
              button: <Button tone="secondary" disabledReason={locked ? t('The line is open', 'الخط مفتوح') : !saved ? t('Save the line first', 'احفظ الخط أولاً') : wait}
                onClick={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, true)) }), t('The line is open. Check it with Meta to activate it.', 'فُتح الخط. تحقق منه مع ميتا لتفعيله.'))}>{t('Open the line', 'فتح الخط')}</Button> },
            { key: 'check', name: t('Check with Meta', 'التحقق مع ميتا'), state: line.inbound_enabled ? 'done' : locked ? 'now' : 'later',
              button: <Button tone="secondary" icon={<RefreshCw />} disabledReason={!locked ? t('Open the line first', 'افتح الخط أولاً') : !live ? t('Official lines are not switched on yet', 'الخطوط الرسمية غير مفعّلة بعد') : wait}
                onClick={() => void run(index, () => checkCloudLine(line.session_name), t('Meta confirmed the number. The line is active.', 'أكدت ميتا الرقم، والخط مفعّل.'))}>{line.inbound_enabled ? t('Check again with Meta', 'إعادة التحقق مع ميتا') : t('Check with Meta and activate', 'التحقق مع ميتا والتفعيل')}</Button> },
            { key: 'pause', name: t('Pause when needed', 'إيقاف الخط عند الحاجة'), state: 'later',
              button: <Button tone="quiet" disabledReason={!locked ? t('The line is not open', 'الخط غير مفتوح') : wait}
                onClick={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, false)) }), t('The line is paused and out of messages. It can be edited now.', 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.'))}>{t('Pause the line', 'إيقاف الخط')}</Button> },
          ];
          return <article key={line.session_name + index} className="wa-card" aria-label={name}>
            <div className="wa-card__head">
              <div className="wa-card__title"><BadgeCheck aria-hidden="true" /><h4>{name}</h4></div>
              {line.cloud?.verified_name && <span className="wa-card__phone">{line.cloud.verified_name}</span>}
              <StatusChip tone={status.tone}>{status.label}</StatusChip>
            </div>
            {line.cloud?.signup_error && <p role="alert" className="wa-banner wa-banner--danger">{(ar ? line.cloud.signup_error.ar : line.cloud.signup_error.en) || t('Meta did not finish sign-up. Start again.', 'لم تكمل ميتا التسجيل. أعد المحاولة.')}</p>}
            {line.cloud?.checked_at && <dl className="wa-facts">
              <div><dt>{t('Name review', 'مراجعة الاسم')}</dt><dd>{nameStatusLabel(line.cloud.name_status, ar)}</dd></div>
              <div><dt>{t('Quality', 'الجودة')}</dt><dd>{qualityLabel(line.cloud.quality_rating, ar)}</dd></div>
              <div><dt>{t('Daily limit', 'الحد اليومي')}</dt><dd>{messagingLimitLabel(line.cloud.messaging_limit, ar)}</dd></div>
              <div><dt>{t('Checked', 'آخر تحقق')}</dt><dd><bdi>{formatFull(new Date(line.cloud.checked_at), new Date(), ar ? 'ar' : 'en')}</bdi></dd></div>
            </dl>}
            {canConnect && <div className="wa-fields">
              <TextField label={t('Arabic label', 'الاسم بالعربية')} maxLength={120} value={line.label_ar} disabled={locked} onChange={(value) => change(index, { label_ar: value })} />
              <TextField label={t('English label', 'الاسم بالإنجليزية')} maxLength={120} value={line.label_en} disabled={locked} onChange={(value) => change(index, { label_en: value })} />
              <TextField label={t('Phone number', 'رقم الهاتف')} type="tel" dir="ltr" value={line.expected_phone ?? ''} disabled={locked} onChange={(value) => change(index, { expected_phone: value || null })} />
              <TextField label={t('Line name', 'اسم الخط')} dir="ltr" value={line.session_name} disabled={saved} onChange={(value) => change(index, { session_name: value })} />
              <TextField label={t('Meta phone number id', 'معرّف الرقم لدى ميتا')} dir="ltr" inputMode="numeric" value={line.phone_number_id} disabled={locked} onChange={(value) => change(index, { phone_number_id: value.replace(/\D/g, '') })} />
              <TextField label={t('WhatsApp account id', 'معرّف حساب واتساب')} dir="ltr" inputMode="numeric" value={line.waba_id} disabled={locked} onChange={(value) => change(index, { waba_id: value.replace(/\D/g, '') })} />
              <div className="wa-fields__wide">
                <ChoiceButtons label={t('Used for', 'الاستخدام')} value={line.purpose} onChange={(value) => { if (!locked) change(index, { purpose: value as WhatsAppDraft['purpose'] }); }}
                  options={[{ value: 'sales', label: t('Sales and customers', 'المبيعات والعملاء'), disabled: locked }, { value: 'operations', label: t('Internal operations', 'التواصل التشغيلي الداخلي'), disabled: locked }]} />
              </div>
            </div>}
            {canAssignOwner && line.purpose === 'sales' && saved && savedPurpose[line.session_name] === 'sales' && <LineOwnerPicker draft={line} ar={ar} disabled={!!busy} onBusyChange={(saving) => setOwnerSaving(saving ? line.session_name : null)} onSaved={(saved) => change(index, saved)} />}
            {canConnect && <ol className="wa-stages" aria-label={t('Line stages', 'مراحل الخط')}>
              {steps.map((step, i) => <li key={step.key} className="wa-stages__row">
                <span className="wa-stages__what"><span className={`wa-stages__mark${step.state === 'done' ? ' wa-stages__mark--done' : step.state === 'now' ? ' wa-stages__mark--now' : ''}`} aria-hidden="true">{step.state === 'done' ? <Check /> : i + 1}</span><span className="wa-stages__name">{step.name}</span></span>
                {step.button}
              </li>)}
            </ol>}
          </article>;
        })}</div>
        {canConnect && ready && <div><Button tone="secondary" icon={<Plus />} disabledReason={lines.some((line) => line.version === 0) ? t('Save the current line before adding another.', 'احفظ الخط الحالي قبل إضافة خط آخر.') : undefined} onClick={() => setLines((rows) => [...rows, emptyLine(rows)])}>{t('Add an official line manually', 'إضافة خط رسمي يدوياً')}</Button></div>}
      </div>
    </LinePanel>
    {canCheckSignup && <OfficialReadinessCard ar={ar} />}
  </section>;
}
