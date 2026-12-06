// Settings → WhatsApp → Official lines: each number connected through Meta as one card. Values that come from Meta
// (the number, Meta's phone number id, the WhatsApp account id) are read-only; names and use are changed in a small
// pop-up while the line is closed. Same saves and checks as before the redesign (Task 1, 6 Dec 2026).
import { useEffect, useState, type ReactNode } from 'react';
import { BadgeCheck, Plus, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { setWhatsAppPairing } from '@/lib/whatsappSetup/client';
import { normalizeWhatsAppPhone, validOwnSession, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import { checkCloudLine, cloudCapability, loadCloudLines, saveCloudLine, type CloudLineDraft } from '@/lib/whatsappCloud/client';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { phone as phoneText } from '@/components/ui/standard/format';
import { LineNotice } from '@/pages/Settings/components/WhatsAppLineControls';
import { LineOwnerPicker } from '@/pages/Settings/components/WhatsAppLineOwner';
import { lineStatus } from './ui/lineStatus';
import { messagingLimitLabel, nameStatusLabel, qualityLabel } from './format';
import OfficialConnect from './OfficialConnect';
import { ReadOnlyValue } from './ui/ReadOnlyValue';
import './ui/waui.css';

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

/** `signup` false leaves out the Connect button where the page already offers it (Settings → WhatsApp → «ربط خط»). */
export default function OfficialLinesPanel({ signup = true }: { signup?: boolean } = {}) {
  const ar = useAppStore((state) => state.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  // Official sales lines belong to a salesperson like any other line (BW-S7-6); the owner is chosen on the line's own card.
  const canAssignOwner = useHas('sales', 'lines.assign');
  const capability = cloudCapability();
  const live = capability.inboundEnabled || capability.sendingEnabled;
  const [lines, setLines] = useState<CloudLineDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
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
  const run = async (index: number, step: () => Promise<CloudLineDraft>, done: string): Promise<boolean> => {
    const line = lines[index]; if (!line) return false;
    setBusy(line.session_name); setError(null); setNotice(null);
    try {
      const saved = await step();
      setLines((rows) => rows.map((row, i) => i === index ? { ...row, ...saved } : row)); setNotice(done);
      setSavedPurpose((purposes) => ({ ...purposes, [saved.session_name || line.session_name]: saved.purpose }));
      void useAppStore.getState().loadWhatsAppNumbers().catch((cause: unknown) => console.error('[whatsapp-cloud] device list refresh failed:', cause));
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return false; }
    finally { setBusy(null); }
  };
  const save = async (index: number) => {
    const line = lines[index]; if (!line) return;
    if (!validOwnSession(line.session_name)) { setError(t('The line could not be saved: its internal name is not valid. Tell Wassel support.', 'تعذّر حفظ الخط: اسمه الداخلي غير صالح. أبلغ دعم وصل.')); return; }
    let phone: string | null;
    try { phone = normalizeWhatsAppPhone(line.expected_phone ?? ''); } catch { phone = null; }
    if (!phone) { setError(t("Enter the line's number with its country code.", 'أدخل رقم الخط مع رمز الدولة.')); return; }
    if (await run(index, () => saveCloudLine({ ...line, expected_phone: phone }), t('Line saved. Open it, then check it with Meta.', 'حُفظ الخط. افتحه ثم تحقق منه مع ميتا.'))) setEditing(null);
  };
  const closeEditor = () => {
    const line = editing === null ? null : lines[editing];
    if (line && line.version === 0) setLines((rows) => rows.filter((_, i) => i !== editing));
    setEditing(null);
  };
  const editingLine = editing === null ? null : lines[editing] ?? null;

  return <section className="max-w-5xl min-w-0" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'خطوط واتساب الرسمية' : 'Official WhatsApp lines'}>
    <div className="wa-card">
      <div className="wa-section-head"><div>
        <h2>{t('Official lines (Meta)', 'الخطوط الرسمية (ميتا)')}</h2>
        <p>{t("Numbers connected through Meta's official WhatsApp. Templates, broadcasts and automatic replies use them.", 'أرقام مربوطة عبر واتساب الرسمي من ميتا. تستخدمها القوالب والرسائل الجماعية والردود الآلية.')}</p>
      </div></div>
      {(signup || !live || !ready || !!error || !!notice || lines.every((line) => line.version === 0)) && <div className="grid gap-3">
        {signup && <OfficialConnect onConnected={() => void load()} />}
        {!live && <LineNotice>{t('Official lines are not switched on for your company yet: sending and receiving wait until they are.', 'الخطوط الرسمية ليست مفعّلة لشركتك بعد: الإرسال والاستقبال بانتظار تفعيلها.')}</LineNotice>}
        {error && editing === null && <div className="grid gap-2"><LineNotice tone="error" role="alert">{error}</LineNotice><div><Button tone="secondary" icon={<RefreshCw />} onClick={() => void load()}>{t('Try loading again', 'إعادة التحميل')}</Button></div></div>}
        {notice && editing === null && <LineNotice tone="success">{notice}</LineNotice>}
        {!ready && !error && <LoadingShapes variant="cards" rows={2} label={t('Loading official lines', 'جارٍ تحميل الخطوط الرسمية')} />}
        {ready && lines.filter((line) => line.version > 0).length === 0 && <p className="wa-note">{t('Connected official numbers will appear here.', 'ستظهر هنا أرقام الخطوط الرسمية بعد ربطها.')}</p>}
      </div>}
    </div>
    {lines.map((line, index) => line.version === 0 ? null : <OfficialLineCard key={line.session_name + index} line={line} ar={ar} t={t} live={live} blocked={blocked} canConnect={canConnect}
      ownerPicker={canAssignOwner && line.purpose === 'sales' && savedPurpose[line.session_name] === 'sales'
        ? <LineOwnerPicker draft={line} ar={ar} disabled={!!busy} onBusyChange={(saving) => setOwnerSaving(saving ? line.session_name : null)} onSaved={(saved) => change(index, saved)} /> : null}
      onEdit={() => { setError(null); setNotice(null); setEditing(index); }}
      onOpen={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, true)) }), t('The line is open. Check it with Meta to switch it on.', 'فُتح الخط. تحقق منه مع ميتا لتشغيله.'))}
      onCheck={() => void run(index, () => checkCloudLine(line.session_name), t('Meta confirmed the number. The line is working.', 'أكدت ميتا الرقم، والخط يعمل.'))}
      onPause={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, false)) }), t('The line is paused and out of messages. It can be edited now.', 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.'))} />)}
    {canConnect && ready && <div className="mb-4"><Button tone="quiet" icon={<Plus />} disabled={lines.some((line) => line.version === 0) || blocked}
      onClick={() => { setError(null); setNotice(null); setLines((rows) => [...rows, emptyLine(rows)]); setEditing(lines.length); }}>{t('Add an official line by hand (Wassel support)', 'إضافة خط رسمي يدوياً (دعم وصل)')}</Button></div>}
    <Overlay open={editingLine !== null} onClose={closeEditor} title={editingLine?.version === 0 ? t('Add an official line by hand', 'إضافة خط رسمي يدوياً') : t('Edit the line', 'تعديل الخط')}
      closeBlocked={!!busy} closeDisabledReason={busy ? t('Wait for saving to finish.', 'انتظر اكتمال الحفظ.') : undefined}
      primary={editing === null ? undefined : { label: t('Save the line', 'حفظ الخط'), busy: !!busy, onClick: () => save(editing),
        disabledReason: ownerSaving ? t('Wait until the line owner is saved.', 'انتظر حتى يُحفظ مسؤول الخط.') : undefined }}>
      {editingLine && editing !== null && <div className="grid gap-4">
        {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
        {editingLine.version === 0 && <p className="wa-note">{t('Only for a number Wassel support already set up at Meta. A number on a Wassel line today must not be added: moving it unlinks it from the cloud phone.', 'فقط لرقم جهّزه دعم وصل لدى ميتا. لا يضاف رقم على خط وصل اليوم: نقله يفصله عن الهاتف السحابي.')}</p>}
        <div className="wa-grid-2">
          <TextField label={t('Name in Arabic', 'الاسم بالعربية')} value={editingLine.label_ar} maxLength={120} onChange={(value) => change(editing, { label_ar: value })} />
          <TextField label={t('Name in English', 'الاسم بالإنجليزية')} value={editingLine.label_en} maxLength={120} dir="ltr" onChange={(value) => change(editing, { label_en: value })} />
          {editingLine.version === 0 ? <>
            <TextField label={t('Phone number', 'رقم الهاتف')} type="tel" dir="ltr" inputMode="tel" value={editingLine.expected_phone ?? ''} onChange={(value) => change(editing, { expected_phone: value || null })} />
            <TextField label={t('Meta phone number ID', 'معرّف الرقم لدى ميتا')} dir="ltr" inputMode="numeric" value={editingLine.phone_number_id} onChange={(value) => change(editing, { phone_number_id: value.replace(/\D/g, '') })} />
            <TextField label={t('WhatsApp account ID', 'معرّف حساب واتساب')} dir="ltr" inputMode="numeric" value={editingLine.waba_id} onChange={(value) => change(editing, { waba_id: value.replace(/\D/g, '') })} />
          </> : <>
            <ReadOnlyValue label={t('Phone number', 'رقم الهاتف')} value={editingLine.expected_phone ? phoneText(editingLine.expected_phone) : ''} ar={ar} />
          </>}
        </div>
        <div className="wa-fieldset">
          <span className="wa-caption" aria-hidden="true">{t('Used for', 'الاستخدام')}</span>
          <ChoiceButtons label={t('Used for', 'الاستخدام')} value={editingLine.purpose}
            options={[{ value: 'sales', label: t('Sales and customers', 'المبيعات والعملاء') }, { value: 'operations', label: t('Internal operations', 'التواصل التشغيلي الداخلي') }]}
            onChange={(purpose) => change(editing, { purpose: purpose as WhatsAppDraft['purpose'] })} />
        </div>
      </div>}
    </Overlay>
  </section>;
}

function OfficialLineCard({ line, ar, t, live, blocked, canConnect, ownerPicker, onEdit, onOpen, onCheck, onPause }: {
  line: CloudLineDraft; ar: boolean; t: (en: string, ar: string) => string; live: boolean; blocked: boolean; canConnect: boolean; ownerPicker: ReactNode;
  onEdit: () => void; onOpen: () => void; onCheck: () => void; onPause: () => void;
}) {
  const locked = line.pairing_enabled;
  const status = lineStatus(line, ar);
  const name = (ar ? line.label_ar || line.label_en : line.label_en || line.label_ar) || t('Official line', 'خط رسمي');
  return <article className="wa-card" aria-label={name}>
    <div className="wa-row" style={{ marginBottom: 12 }}>
      <h3 className="wa-row__title">{name}</h3>
      <StatusChip tone={status.tone}>{status.text}</StatusChip>
      {line.cloud?.verified_name && <span className="wa-row__meta inline-flex items-center gap-1"><BadgeCheck size={20} aria-hidden="true" /><bdi>{line.cloud.verified_name}</bdi></span>}
    </div>
    <div className="grid gap-4">
      {line.cloud?.signup_error && <LineNotice tone="error" role="alert">{(ar ? line.cloud.signup_error.ar : line.cloud.signup_error.en) || t('Meta did not finish sign-up. Start again.', 'لم تكمل ميتا التسجيل. أعد المحاولة.')}</LineNotice>}
      <div className="wa-grid-2">
        <ReadOnlyValue label={t('Phone number', 'رقم الهاتف')} value={line.expected_phone ? phoneText(line.expected_phone) : ''} ar={ar} />
        <ReadOnlyValue label={t('Used for', 'الاستخدام')} dir="auto" value={line.purpose === 'sales' ? t('Sales and customers', 'المبيعات والعملاء') : t('Internal operations', 'التواصل التشغيلي الداخلي')} ar={ar} />
        <ReadOnlyValue label={t('Meta phone number ID', 'معرّف الرقم لدى ميتا')} value={line.phone_number_id} ar={ar} copy />
        <ReadOnlyValue label={t('WhatsApp account ID', 'معرّف حساب واتساب')} value={line.waba_id} ar={ar} copy />
      </div>
      {line.cloud?.checked_at && <dl className="wa-stats">
        <div><dt>{t('Name review', 'مراجعة الاسم')}</dt><dd>{nameStatusLabel(line.cloud.name_status, ar)}</dd></div>
        <div><dt>{t('Quality', 'الجودة')}</dt><dd>{qualityLabel(line.cloud.quality_rating, ar)}</dd></div>
        <div><dt>{t('Daily limit', 'الحد اليومي')}</dt><dd>{messagingLimitLabel(line.cloud.messaging_limit, ar)}</dd></div>
        <div><dt>{t('Checked', 'آخر تحقق')}</dt><dd><bdi>{dateLabel(line.cloud.checked_at, ar)}</bdi></dd></div>
      </dl>}
      {ownerPicker}
      {canConnect && <div className="wa-editor__actions">
        {locked && <Button tone={line.inbound_enabled ? 'secondary' : 'main'} icon={<RefreshCw />} disabled={blocked || !live}
          disabledReason={!live ? t('Official lines are not switched on for your company yet.', 'الخطوط الرسمية ليست مفعّلة لشركتك بعد.') : undefined}
          onClick={onCheck}>{line.inbound_enabled ? t('Check again with Meta', 'إعادة التحقق مع ميتا') : t('Check with Meta and activate', 'التحقق مع ميتا والتفعيل')}</Button>}
        {locked && <Button tone="secondary" disabled={blocked} onClick={onPause}>{t('Pause the line', 'إيقاف الخط')}</Button>}
        {!locked && <Button disabled={blocked} onClick={onOpen}>{t('Open the line', 'فتح الخط')}</Button>}
        {!locked && <Button tone="secondary" disabled={blocked} onClick={onEdit}>{t('Edit details', 'تعديل التفاصيل')}</Button>}
      </div>}
    </div>
  </article>;
}
