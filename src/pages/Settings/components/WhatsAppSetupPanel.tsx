// Settings → WhatsApp → Lines → «خطوطك»: every WhatsApp line of the company as one row with its status. The steps of a
// Wassel line (save, open for pairing, link the phone, switch on, pause) open in a pop-up from its row; the calls and
// their order are the same as before the redesign (Task 1, 6 Dec 2026).
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { BadgeCheck, Plus, Smartphone } from 'lucide-react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { loadWhatsAppDrafts, loadWhatsAppLines, saveWhatsAppDraft, setWhatsAppPairing, WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';
import { activateWahaLine } from '@/lib/waha/client';
import { emptySalesDraft, normalizeWhatsAppPhone, proposedWhatsAppSession, validOwnSession, whatsappStructure, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { lineStatus } from '@/pages/WhatsAppCloud/ui/lineStatus';
import { TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { phone as phoneText } from '@/components/ui/standard/format';
import { ReadOnlyValue } from '@/pages/WhatsAppCloud/ui/ReadOnlyValue';
import '@/pages/WhatsAppCloud/ui/waui.css';
import WahaConnectionCard from './WahaConnectionCard';
import { LineNotice } from './WhatsAppLineControls';
import { LineOwnerPicker, lineSaveMessage } from './WhatsAppLineOwner';

export { LineOwnerPicker, lineSaveMessage };

export type SetupServices = {
  load: () => Promise<WhatsAppDraft[]>;
  save: (draft: WhatsAppDraft) => Promise<WhatsAppDraft>;
  setPairing: (draft: WhatsAppDraft, enabled: boolean) => Promise<WhatsAppDraft>;
  activate: (session: string) => Promise<WhatsAppDraft>;
  /** The lines alone, for Sales `lines.assign` holders who may not manage connections. */
  loadLines?: () => Promise<WhatsAppDraft[]>;
};
const liveServices: SetupServices = { load: loadWhatsAppDrafts, loadLines: loadWhatsAppLines, save: saveWhatsAppDraft, setPairing: setWhatsAppPairing, activate: activateWahaLine };
/** The calls the panel makes; the local preview hands it sample ones. */
export const WhatsAppSetupServicesContext = createContext<SetupServices>(liveServices);

/** Each saved line's stored purpose: an owner is offered only on a line saved as Sales, whatever its form shows now. */
function savedPurposes(rows: WhatsAppDraft[]): Record<string, WhatsAppDraft['purpose']> {
  return Object.fromEntries(rows.filter((row) => row.version > 0).map((row) => [row.session_name, row.purpose]));
}

/** Why the setup could not be read, in words that say what to do: "not set up" is the company's state, "not allowed" this person's. */
export function setupLoadMessage(err: unknown, ar: boolean): string {
  const problem = err instanceof WhatsAppSetupLoadError ? err.problem : 'unavailable';
  if (problem === 'not_allowed') return ar
    ? 'حسابك لا يملك صلاحية إدارة خطوط واتساب، فلا يمكنك تعديل هذه الإعدادات. اطلب من مدير النظام صلاحية «إدارة الاتصالات» إن كنت تحتاجها.'
    : 'Your account cannot manage WhatsApp lines, so these settings cannot be changed here. Ask your administrator for the “Manage connections” permission if you need it.';
  if (problem === 'not_set_up') return ar
    ? 'ربط خطوط واتساب لم يُجهَّز لهذه الشركة بعد. تواصل مع دعم وصل لإكمال التجهيز، ثم عُد إلى هنا.'
    : 'WhatsApp line pairing is not set up for this company yet. Contact Wassel support to finish the setup, then come back here.';
  return ar
    ? 'تعذّر قراءة إعدادات خطوط واتساب الآن. أعد تحميل الصفحة، وإن تكرر ذلك فأبلغ دعم وصل.'
    : 'The WhatsApp line settings could not be read right now. Reload the page; if it happens again, tell Wassel support.';
}

/**
 * An internal name for a new line that no other line has, counting the company prefix the save adds
 * (`app_operations` is saved as `app_<tenant>_operations`): `first`, then `first_2`, `first_3`… Nobody types this
 * name any more, so a second line of the same kind must never be given the first one's.
 */
export function freeLineSession(lines: Array<Pick<WhatsAppDraft, 'session_name'>>, first: string, tenant?: string | null): string {
  const taken = new Set(lines.map((line) => line.session_name));
  const saved = (name: string) => { try { return proposedWhatsAppSession(name, tenant); } catch { return null; } };
  for (let n = 1; n < 100; n += 1) {
    const candidate = n === 1 ? first : `${first}_${n}`;
    const final = saved(candidate);
    if (final && validOwnSession(final) && !taken.has(candidate) && !taken.has(final)) return final;
  }
  throw new Error('No free WhatsApp line name is left.');
}
const SALES_FIRST = () => emptySalesDraft().session_name;
const OPERATIONS_FIRST = 'app_operations';

/** Scrolls to another section of the same settings page (the side list does the same). */
function jumpTo(section: string) {
  document.getElementById(`settings-section-${section}`)?.scrollIntoView?.({ block: 'start' });
}

function lineName(line: WhatsAppDraft, ar: boolean): string {
  return (ar ? line.label_ar || line.label_en : line.label_en || line.label_ar)
    || (line.provider === 'meta_cloud' ? (ar ? 'خط رسمي' : 'Official line') : (ar ? 'خط وصل' : 'Wassel line'));
}

function LineRow({ line, ar, action, below }: { line: WhatsAppDraft; ar: boolean; action?: ReactNode; below?: ReactNode }) {
  const official = line.provider === 'meta_cloud';
  const status = lineStatus(line, ar);
  const Icon = official ? BadgeCheck : Smartphone;
  return <li className="wa-line">
    <span className="wa-line__icon" aria-hidden="true"><Icon /></span>
    <div className="wa-line__main">
      <h3 className="wa-line__name">{lineName(line, ar)}</h3>
      <div className="wa-line__meta">
        <StatusChip tone={status.tone}>{status.text}</StatusChip>
        <span>{official ? (ar ? 'خط رسمي من ميتا' : 'Official line (Meta)') : (ar ? 'خط وصل' : 'Wassel line')}</span>
        <span aria-hidden="true">·</span>
        <bdi dir="ltr">{line.expected_phone ? phoneText(line.expected_phone) : (ar ? 'بلا رقم بعد' : 'No number yet')}</bdi>
      </div>
    </div>
    {action && <div className="wa-line__actions">{action}</div>}
    {below && <div style={{ flexBasis: '100%', minWidth: 0 }}>{below}</div>}
  </li>;
}

export default function WhatsAppSetupPanel({ services: given, connectSection = null }: {
  services?: SetupServices;
  /** The section of this page that connects a new line, when this person may open it. */
  connectSection?: string | null;
}) {
  const fromContext = useContext(WhatsAppSetupServicesContext);
  const services = given ?? fromContext;
  const ar = useAppStore(s => s.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  const accessKnown = useAccessStore((s) => s.status === 'ready' || s.status === 'error');
  const canAssignOwner = useHas('sales', 'lines.assign');
  const [drafts, setDrafts] = useState<WhatsAppDraft[]>([]);
  // Official lines are managed in their own section; here they are listed so every line is in one place (BW-S7-6).
  const [official, setOfficial] = useState<WhatsAppDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // A line whose owner is being saved: its steps wait, so they carry the version that save returns.
  const [ownerSaving, setOwnerSaving] = useState<string | null>(null);
  const busy = !!saving || !!ownerSaving;
  // What each saved line is stored as, apart from the purpose its form may show unsaved.
  const [savedPurpose, setSavedPurpose] = useState<Record<string, WhatsAppDraft['purpose']>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The line setup is read only for those who may manage it; everyone else sees the read-only view below.
  useEffect(() => { if (!canConnect) return; let alive = true; setLoadError(null); setReady(false); void services.load().then(all => {
    // Official lines are Meta's and have their own section; pairing one here would be meaningless.
    const rows = all.filter(row => row.provider !== 'meta_cloud');
    if (alive) { setDrafts(rows); setOfficial(all.filter(row => row.provider === 'meta_cloud' && row.version > 0)); setSavedPurpose(savedPurposes(rows)); setReady(true); }
  }).catch((err: unknown) => { if (alive) { setDrafts([]); setLoadError(setupLoadMessage(err, ar)); } });
    return () => { alive = false; };
  }, [services, ar, canConnect]);
  const change = (index: number, patch: Partial<WhatsAppDraft>) => {
    setNotice(null);
    setDrafts(rows => rows.map((row, i) => {
      if (i !== index) return row;
      const next = { ...row, ...patch };
      // An unsaved line's internal name follows its use (a second sales number becomes …_sales_2), never another line's.
      if (row.version === 0 && patch.purpose && patch.purpose !== row.purpose) {
        next.session_name = freeLineSession([...rows.filter((_, n) => n !== index), ...official], patch.purpose === 'sales' ? SALES_FIRST() : OPERATIONS_FIRST);
      }
      return next;
    }));
  };
  const save = async (index: number) => {
    const draft = drafts[index]; if (!draft) return; setNotice(null); setError(null);
    if (!validOwnSession(draft.session_name)) { setError(ar ? 'تعذّر حفظ الخط: معرّفه الداخلي غير صالح. أغلق النافذة وأعد المحاولة، وإن تكرر فأبلغ دعم وصل.' : 'The line could not be saved: its internal name is not valid. Close this and try again; if it happens again, tell Wassel support.'); return; }
    setSaving(draft.session_name);
    try {
      const normalized = { ...draft, expected_phone: normalizeWhatsAppPhone(draft.expected_phone ?? '') };
      const saved = await services.save(normalized);
      setDrafts(rows => rows.map((row, i) => i === index ? saved : row));
      setSavedPurpose(purposes => ({ ...purposes, [saved.session_name]: saved.purpose }));
      setNotice(ar ? 'حُفظ الخط. لم يُربط رقم ولم يبدأ إرسال الرسائل بعد.' : 'Line saved. No number is linked yet and messaging has not started.');
    } catch (err) { console.error('[whatsapp] line draft not saved:', err); setError(lineSaveMessage(err, ar)); }
    finally { setSaving(null); }
  };
  /** One step of a saved line's life: open it for pairing, pause it, or confirm the linked phone. */
  const lineStep = async (index: number, step: () => Promise<WhatsAppDraft>, done: string) => {
    const draft = drafts[index]; if (!draft) return; setNotice(null); setError(null); setSaving(draft.session_name);
    try {
      const saved = await step();
      setDrafts(rows => rows.map((row, i) => i === index ? { ...row, ...saved } : row));
      setSavedPurpose(purposes => ({ ...purposes, [saved.session_name || draft.session_name]: saved.purpose }));
      setNotice(done);
      // The line's number row changes with it. The live device list may be unavailable,
      // which does not undo this step: the row itself has been read by then.
      void useAppStore.getState().loadWhatsAppNumbers().catch((err: unknown) => console.error('[whatsapp] device list refresh failed:', err));
    } catch (err) { console.error('[whatsapp] line step failed:', err); setError(lineSaveMessage(err, ar)); }
    finally { setSaving(null); }
  };
  const open = (index: number) => { setNotice(null); setError(null); setEditing(index); };
  const addLine = () => {
    const rows = drafts;
    const taken = [...rows, ...official];
    const next = rows.length === 0 ? { ...emptySalesDraft(), session_name: freeLineSession(taken, SALES_FIRST()) }
      : { ...emptySalesDraft(), expected_phone: null, session_name: freeLineSession(taken, OPERATIONS_FIRST), purpose: 'operations' as const, label_ar: 'العمليات', label_en: 'Operations' };
    setDrafts([...rows, next]);
    open(rows.length);
  };

  if (!canConnect && canAssignOwner) return <LineOwnersView services={services} ar={ar} />;
  if (!canConnect) {
    return <section className="max-w-5xl" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'خطوط واتساب' : 'WhatsApp lines'}>
      <p role="status" className="wa-card wa-note">{accessKnown
        ? setupLoadMessage(new WhatsAppSetupLoadError('not_allowed', ''), ar)
        : (ar ? 'جارٍ التحقق من صلاحياتك…' : 'Checking your permissions…')}</p>
    </section>;
  }
  const draft = editing === null ? null : drafts[editing] ?? null;
  const closeEditor = () => {
    // A line added here and never saved leaves no row behind.
    if (draft && draft.version === 0) setDrafts(rows => rows.filter((_, i) => i !== editing));
    setEditing(null);
  };
  const lines = [...drafts.map((line, index) => ({ line, index })).filter(({ line }) => line.version > 0)];
  return <section className="max-w-5xl" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'خطوط واتساب' : 'WhatsApp lines'}>
    <div className="wa-card">
      <div className="wa-section-head">
        <div>
          <h2>{ar ? 'خطوط واتساب للشركة' : "Your company's WhatsApp lines"}</h2>
          <p>{ar ? 'كل رقم تستخدمه شركتك على واتساب، وهل يعمل الآن.' : 'Every number your company uses on WhatsApp, and whether it is working.'}</p>
        </div>
        {connectSection && <Button icon={<Plus />} onClick={() => jumpTo(connectSection)}>{ar ? 'ربط خط' : 'Connect a line'}</Button>}
      </div>
      {loadError && <LineNotice tone="error" role="alert">{loadError}</LineNotice>}
      {!ready && !loadError && <LoadingShapes variant="list" rows={2} label={ar ? 'جارٍ تحميل الخطوط' : 'Loading lines'} />}
      {ready && lines.length + official.length === 0 && <p className="wa-note">{ar ? 'لا توجد خطوط بعد. بعد ربط رقم يظهر هنا مع حالته.' : 'No lines yet. Once a number is connected, it shows here with its status.'}</p>}
      {ready && lines.length + official.length > 0 && <ul className="wa-lines">
        {lines.map(({ line, index }) => <LineRow key={line.session_name} line={line} ar={ar}
          action={<Button tone="secondary" disabled={busy} onClick={() => open(index)}>{ar ? 'إدارة' : 'Manage'}</Button>} />)}
        {official.map((line) => <LineRow key={line.session_name} line={line} ar={ar}
          action={<Button tone="secondary" onClick={() => jumpTo('official')}>{ar ? 'التفاصيل' : 'Details'}</Button>} />)}
      </ul>}
      {ready && <div style={{ marginTop: 12 }}>
        <Button tone="quiet" icon={<Plus />} disabled={busy || drafts.some(d => d.version === 0)} onClick={addLine}>{ar ? 'إضافة خط آخر' : 'Add another line'}</Button>
      </div>}
    </div>
    <Overlay open={draft !== null} onClose={closeEditor} title={draft ? (draft.version === 0 ? (ar ? 'خط وصل جديد' : 'New Wassel line') : lineName(draft, ar)) : ''}
      phonePresentation="full-screen" closeBlocked={busy} closeDisabledReason={busy ? (ar ? 'انتظر اكتمال الخطوة.' : 'Wait for the step to finish.') : undefined}>
      {draft && editing !== null && <LineSetup draft={draft} ar={ar} busy={busy} saving={!!saving} error={error} notice={notice}
        canAssignOwner={canAssignOwner} savedAsSales={savedPurpose[draft.session_name] === 'sales'}
        onChange={(patch) => change(editing, patch)} onSave={() => void save(editing)}
        onOpen={() => void lineStep(editing, () => services.setPairing(draft, true), ar ? 'فُتح الخط للربط. اربط الهاتف أدناه.' : 'The line is open for pairing. Link the phone below.')}
        onActivate={() => void lineStep(editing, () => services.activate(draft.session_name), ar ? 'تم تأكيد الرقم المرتبط، والخط يعمل للرسائل.' : 'The linked number was confirmed and the line is working for messages.')}
        onPause={() => void lineStep(editing, () => services.setPairing(draft, false), ar ? 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.' : 'The line is paused and out of messaging. It can be edited now.')}
        onOwnerBusy={(on) => setOwnerSaving(on ? draft.session_name : null)} />}
    </Overlay>
  </section>;
}

/** The pop-up of one Wassel line: its details while it is closed, then the next step of its life. */
function LineSetup({ draft, ar, busy, saving, error, notice, canAssignOwner, savedAsSales, onChange, onSave, onOpen, onActivate, onPause, onOwnerBusy }: {
  draft: WhatsAppDraft; ar: boolean; busy: boolean; saving: boolean; error: string | null; notice: string | null; canAssignOwner: boolean; savedAsSales: boolean;
  onChange: (patch: Partial<WhatsAppDraft>) => void; onSave: () => void; onOpen: () => void; onActivate: () => void; onPause: () => void; onOwnerBusy: (busy: boolean) => void;
}) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const status = lineStatus(draft, ar);
  const next = draft.version === 0 ? t('Name the line and add its number, then save it.', 'سمِّ الخط وأضف رقمه ثم احفظه.')
    : !draft.pairing_enabled ? t('Saved. Open it for pairing to link the cloud phone.', 'محفوظ. افتحه للربط لتربط الهاتف السحابي.')
      : !draft.inbound_enabled ? t('Link the phone below, then confirm to switch the line on.', 'اربط الهاتف أدناه، ثم أكّد لتشغيل الخط.')
        : t('The line is working: messages come in and go out.', 'الخط يعمل: الرسائل تصل وتُرسل.');
  const openReason = !whatsappStructure.pairingEnabled ? t('Pairing is switched off for this company.', 'الربط متوقف لهذه الشركة.')
    : draft.version === 0 ? t('Save the line first.', 'احفظ الخط أولاً.')
      : !draft.expected_phone ? t('Add the line’s number and save it first.', 'أضف رقم الخط واحفظه أولاً.') : undefined;
  return <div className="grid gap-4">
    <p className="wa-note" role="status"><StatusChip tone={status.tone}>{status.text}</StatusChip><span>{next}</span></p>
    {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
    {notice && <LineNotice tone="success">{notice}</LineNotice>}
    {!draft.pairing_enabled ? <div className="wa-grid-2">
      <TextField label={t('Name in Arabic', 'الاسم بالعربية')} value={draft.label_ar} maxLength={120} onChange={(value) => onChange({ label_ar: value })} />
      <TextField label={t('Name in English', 'الاسم بالإنجليزية')} value={draft.label_en} maxLength={120} dir="ltr" onChange={(value) => onChange({ label_en: value })} />
      <TextField label={t('Phone number', 'رقم الهاتف')} type="tel" dir="ltr" inputMode="tel" value={draft.expected_phone ?? ''} placeholder="+966 5x xxx xxxx"
        hint={t('The number registered on the cloud phone, with its country code.', 'الرقم المسجّل على الهاتف السحابي، مع رمز الدولة.')}
        onChange={(value) => onChange({ expected_phone: value || null })} />
      <div className="wa-fieldset">
        <span className="wa-caption" aria-hidden="true">{t('Used for', 'الاستخدام')}</span>
        <ChoiceButtons label={t('Line purpose', 'استخدام الخط')} value={draft.purpose}
          options={[{ value: 'sales', label: t('Sales and customers', 'المبيعات والعملاء') }, { value: 'operations', label: t('Internal operations', 'التواصل التشغيلي الداخلي') }]}
          onChange={(purpose) => onChange({ purpose: purpose as WhatsAppDraft['purpose'] })} />
      </div>
    </div> : <ReadOnlyValue label={t('Phone number', 'رقم الهاتف')} value={draft.expected_phone ? phoneText(draft.expected_phone) : ''} ar={ar} />}
    {canAssignOwner && draft.purpose === 'sales' && draft.version > 0 && savedAsSales && <LineOwnerPicker draft={draft} ar={ar} disabled={saving} onBusyChange={onOwnerBusy} onSaved={(saved) => onChange(saved)} />}
    <div className="wa-editor__actions">
      {!draft.pairing_enabled && <Button tone={draft.version === 0 ? 'main' : 'secondary'} busy={saving} disabled={busy} onClick={onSave}>{t('Save line draft', 'حفظ مسودة الخط')}</Button>}
      {!draft.pairing_enabled && draft.version > 0 && <Button disabled={busy || !!openReason} disabledReason={openReason} onClick={onOpen}>{t('Open line for pairing', 'فتح الخط للربط')}</Button>}
      {draft.pairing_enabled && !draft.inbound_enabled && <Button disabled={busy} onClick={onActivate}>{t('Confirm link and activate line', 'تأكيد الربط وتفعيل الخط')}</Button>}
      {draft.pairing_enabled && <Button tone="secondary" disabled={busy} onClick={onPause}>{t('Pause line', 'إيقاف الخط')}</Button>}
    </div>
    {whatsappStructure.pairingEnabled && draft.pairing_enabled && draft.expected_phone && <WahaConnectionCard session={draft.session_name} phone={draft.expected_phone} label={lineName(draft, ar)} allowCreate />}
  </div>;
}

/** Sales `lines.assign` without `connections.manage`: the company's sales lines, read-only, each with its owner picker. */
function LineOwnersView({ services, ar }: { services: SetupServices; ar: boolean }) {
  const [lines, setLines] = useState<WhatsAppDraft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (services.loadLines ?? loadWhatsAppLines)().then((all) => {
      // Official sales lines too: they belong to a salesperson like any other line (BW-S7-6).
      if (alive) setLines(all.filter((row) => row.purpose === 'sales' && row.version > 0));
    }).catch((err: unknown) => { if (alive) { setLines([]); setError(setupLoadMessage(err, ar)); } });
    return () => { alive = false; };
  }, [services, ar]);
  const setOwner = (session: string, saved: Pick<WhatsAppDraft, 'owner_user_id' | 'version'>) => setLines((rows) => (rows ?? []).map((row) => row.session_name === session ? { ...row, ...saved } : row));
  return <section className="max-w-5xl" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'أصحاب خطوط واتساب' : 'WhatsApp line owners'}>
    <div className="wa-card">
      <div className="wa-section-head"><div>
        <h2>{ar ? 'خطوط المبيعات وأصحابها' : 'Sales lines and their owners'}</h2>
        <p>{ar ? 'اختر صاحب كل خط مبيعات. فتح الخطوط وربطها وإيقافها يحتاج صلاحية «إدارة الاتصالات».' : 'Choose who owns each sales line. Opening, pairing and pausing lines needs the “Manage connections” permission.'}</p>
      </div></div>
      {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
      {lines === null && !error && <LoadingShapes variant="list" rows={2} label={ar ? 'جارٍ تحميل الخطوط' : 'Loading lines'} />}
      {lines !== null && !error && lines.length === 0 && <p className="wa-note">{ar ? 'لا توجد خطوط مبيعات محفوظة بعد.' : 'No sales lines have been saved yet.'}</p>}
      <ul className="wa-lines">{(lines ?? []).map((line) => <LineRow key={line.session_name} line={line} ar={ar}
        below={<LineOwnerPicker draft={line} ar={ar} onSaved={(saved) => setOwner(line.session_name, saved)} />} />)}</ul>
    </div>
  </section>;
}
