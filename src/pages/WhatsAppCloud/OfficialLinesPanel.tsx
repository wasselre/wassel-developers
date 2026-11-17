// Settings → WhatsApp → Official lines: Meta sign-up or manual ids, then the shared activation check.
import { useEffect, useState } from 'react';
import { BadgeCheck, Plus, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { setWhatsAppPairing } from '@/lib/whatsappSetup/client';
import { normalizeWhatsAppPhone, validOwnSession, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import { checkCloudLine, cloudCapability, loadCloudLines, saveCloudLine, type CloudLineDraft } from '@/lib/whatsappCloud/client';
import { LineButton, LineField, LineNotice, LinePanel, lineColors, lineInputClass, lineInputStyle } from '@/pages/Settings/components/WhatsAppLineControls';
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

function dateLabel(value: string, ar: boolean): string {
  const date = new Date(value);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' as const;
  return new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn' : 'en-GB-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year, hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' })
    .formatToParts(date).map((part) => part.type === 'literal' && part.value.includes(',') ? ' · ' : part.value).join('');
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
          const status = line.inbound_enabled ? t('Active', 'مفعّل') : line.pairing_enabled ? t('Open, not checked', 'مفتوح وبانتظار التحقق') : t('Closed', 'مغلق');
          return <div key={line.session_name + index} className="rounded-2xl border p-4" style={{ borderColor: lineColors.border }}>
            <div className="mb-3 flex flex-wrap items-center gap-2"><h4 className="text-lg font-bold">{(ar ? line.label_ar : line.label_en) || line.session_name}</h4><span className="inline-flex min-h-7 items-center rounded-full px-3 text-sm font-bold" style={{ background: line.inbound_enabled ? lineColors.successBg : lineColors.sand, color: line.inbound_enabled ? lineColors.success : lineColors.shade }}>{status}</span>{line.cloud?.verified_name && <span className="flex items-center gap-1 text-sm"><BadgeCheck size={20} aria-hidden="true" />{line.cloud.verified_name}</span>}</div>
            {line.cloud?.signup_error && <LineNotice tone="error" role="alert">{(ar ? line.cloud.signup_error.ar : line.cloud.signup_error.en) || t('Meta did not finish sign-up. Start again.', 'لم تكمل ميتا التسجيل. أعد المحاولة.')}</LineNotice>}
            {canConnect && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <LineField label={t('Line name', 'اسم الخط')}><input dir="ltr" aria-label={t('Line name', 'اسم الخط')} className={lineInputClass} style={lineInputStyle} value={line.session_name} disabled={line.version > 0} onChange={(event) => change(index, { session_name: event.target.value })} /></LineField>
              <LineField label={t('Phone number', 'رقم الهاتف')}><input dir="ltr" aria-label={t('Phone number', 'رقم الهاتف')} type="tel" className={lineInputClass} style={lineInputStyle} value={line.expected_phone ?? ''} disabled={locked} onChange={(event) => change(index, { expected_phone: event.target.value || null })} /></LineField>
              <LineField label={t('Arabic label', 'الاسم بالعربية')}><input aria-label={t('Arabic label', 'الاسم بالعربية')} className={lineInputClass} style={lineInputStyle} maxLength={120} value={line.label_ar} disabled={locked} onChange={(event) => change(index, { label_ar: event.target.value })} /></LineField>
              <LineField label={t('English label', 'الاسم بالإنجليزية')}><input aria-label={t('English label', 'الاسم بالإنجليزية')} className={lineInputClass} style={lineInputStyle} maxLength={120} value={line.label_en} disabled={locked} onChange={(event) => change(index, { label_en: event.target.value })} /></LineField>
              <LineField label={t('Meta phone number id', 'معرّف الرقم لدى ميتا')}><input dir="ltr" aria-label={t('Meta phone number id', 'معرّف الرقم لدى ميتا')} inputMode="numeric" className={lineInputClass} style={lineInputStyle} value={line.phone_number_id} disabled={locked} onChange={(event) => change(index, { phone_number_id: event.target.value.replace(/\D/g, '') })} /></LineField>
              <LineField label={t('WhatsApp account id', 'معرّف حساب واتساب')}><input dir="ltr" aria-label={t('WhatsApp account id', 'معرّف حساب واتساب')} inputMode="numeric" className={lineInputClass} style={lineInputStyle} value={line.waba_id} disabled={locked} onChange={(event) => change(index, { waba_id: event.target.value.replace(/\D/g, '') })} /></LineField>
              <fieldset className="md:col-span-2"><legend className="mb-2 text-base font-bold" style={{ color: lineColors.earth }}>{t('Used for', 'الاستخدام')}</legend><div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('Used for', 'الاستخدام')}>{(['sales', 'operations'] as const).map((purpose) => <button key={purpose} type="button" role="radio" aria-checked={line.purpose === purpose} disabled={locked} onClick={() => change(index, { purpose })} className="min-h-11 rounded-xl border px-4 py-2 text-base font-bold" style={{ background: line.purpose === purpose ? lineColors.sand : lineColors.white, color: lineColors.earth, borderColor: line.purpose === purpose ? lineColors.copper : lineColors.border }}>{purpose === 'sales' ? t('Sales and customers', 'المبيعات والعملاء') : t('Internal operations', 'التواصل التشغيلي الداخلي')}</button>)}</div></fieldset>
            </div>}
            {canAssignOwner && line.purpose === 'sales' && line.version > 0 && savedPurpose[line.session_name] === 'sales' && <LineOwnerPicker draft={line} ar={ar} disabled={!!busy} onBusyChange={(saving) => setOwnerSaving(saving ? line.session_name : null)} onSaved={(saved) => change(index, saved)} />}
            {line.cloud?.checked_at && <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 md:grid-cols-4"><div><dt className="font-bold">{t('Name review', 'مراجعة الاسم')}</dt><dd>{nameStatusLabel(line.cloud.name_status, ar)}</dd></div><div><dt className="font-bold">{t('Quality', 'الجودة')}</dt><dd>{qualityLabel(line.cloud.quality_rating, ar)}</dd></div><div><dt className="font-bold">{t('Daily limit', 'الحد اليومي')}</dt><dd>{messagingLimitLabel(line.cloud.messaging_limit, ar)}</dd></div><div><dt className="font-bold">{t('Checked', 'آخر تحقق')}</dt><dd><bdi>{dateLabel(line.cloud.checked_at, ar)}</bdi></dd></div></dl>}
            {canConnect && <div className="mt-4 flex flex-wrap gap-2">
              {!locked && <LineButton disabled={blocked} onClick={() => save(index)}><Save size={20} aria-hidden="true" />{t('Save the line', 'حفظ الخط')}</LineButton>}
              {!locked && line.version > 0 && <LineButton disabled={blocked} onClick={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, true)) }), t('The line is open. Check it with Meta to activate it.', 'فُتح الخط. تحقق منه مع ميتا لتفعيله.'))}>{t('Open the line', 'فتح الخط')}</LineButton>}
              {locked && <LineButton disabled={blocked || !live} onClick={() => void run(index, () => checkCloudLine(line.session_name), t('Meta confirmed the number. The line is active.', 'أكدت ميتا الرقم، والخط مفعّل.'))}><RefreshCw size={20} aria-hidden="true" />{line.inbound_enabled ? t('Check again with Meta', 'إعادة التحقق مع ميتا') : t('Check with Meta and activate', 'التحقق مع ميتا والتفعيل')}</LineButton>}
              {locked && <LineButton disabled={blocked} onClick={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, false)) }), t('The line is paused and out of messages. It can be edited now.', 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.'))}>{t('Pause the line', 'إيقاف الخط')}</LineButton>}
            </div>}
          </div>;
        })}</div>
        {canConnect && ready && <LineButton disabled={lines.some((line) => line.version === 0)} onClick={() => setLines((rows) => [...rows, emptyLine(rows)])}><Plus size={20} aria-hidden="true" />{t('Add an official line manually', 'إضافة خط رسمي يدوياً')}</LineButton>}
        {canConnect && lines.some((line) => line.version === 0) && <p className="text-base" style={{ color: lineColors.earth }}>{t('Save the current line before adding another.', 'احفظ الخط الحالي قبل إضافة خط آخر.')}</p>}
      </div>
    </LinePanel>
    {canCheckSignup && <OfficialReadinessCard ar={ar} />}
  </section>;
}
