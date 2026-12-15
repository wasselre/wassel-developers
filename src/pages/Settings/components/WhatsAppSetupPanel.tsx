import { useEffect, useState, type ReactNode } from 'react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { Check, Phone, ShieldCheck, Save, Plus, MessageCircle } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { loadWhatsAppDrafts, loadWhatsAppLines, saveWhatsAppDraft, setWhatsAppPairing, WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';
import { activateWahaLine } from '@/lib/waha/client';
import { emptySalesDraft, normalizeWhatsAppPhone, validOwnSession, whatsappStructure, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import WahaConnectionCard from './WahaConnectionCard';
import WhatsAppReadiness, { readinessOf } from '@/pages/Chats/components/WhatsAppReadiness';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { StatusChip } from '@/components/ui/standard/Chips';
import '@/components/ui/standard/tokens.css';
import './whatsappLines.css';
import { LineOwnerPicker, lineSaveMessage } from './WhatsAppLineOwner';
import WhatsAppLinePhone from './WhatsAppLinePhone';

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

export default function WhatsAppSetupPanel({ services = liveServices }: { services?: SetupServices }) {
  const ar = useAppStore(s => s.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  const accessKnown = useAccessStore((s) => s.status === 'ready' || s.status === 'error');
  const canAssignOwner = useHas('sales', 'lines.assign');
  const [drafts, setDrafts] = useState<WhatsAppDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  // A line whose owner is being saved: its steps wait, so they carry the version that save returns.
  const [ownerSaving, setOwnerSaving] = useState<string | null>(null);
  const busy = !!saving || !!ownerSaving;
  // What each saved line is stored as, apart from the purpose its form may show unsaved.
  const [savedPurpose, setSavedPurpose] = useState<Record<string, WhatsAppDraft['purpose']>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The line setup is read only for those who may manage it; everyone else sees the read-only view below.
  useEffect(() => { if (!canConnect) return; let alive = true; setNotice(null); setError(null); setReady(false); void services.load().then(all => {
    // Official lines are Meta's and have their own page («الخط الرسمي»); pairing one here would be meaningless.
    const rows = all.filter(row => row.provider !== 'meta_cloud');
    if (alive) { setDrafts(rows.length ? rows : [emptySalesDraft()]); setSavedPurpose(savedPurposes(rows)); setReady(true); }
  }).catch((err: unknown) => { if (alive) { setDrafts([emptySalesDraft()]); setError(setupLoadMessage(err, ar)); } });
    return () => { alive = false; };
  }, [services, ar, canConnect]);
  const change = (index: number, patch: Partial<WhatsAppDraft>) => { setNotice(null); setDrafts(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row)); };
  const save = async (index: number) => {
    const draft = drafts[index]; if (!draft) return; setNotice(null); setError(null);
    if (!validOwnSession(draft.session_name)) { setError(ar ? 'المعرّف الداخلي يبدأ بـ app_ ثم حروف إنجليزية صغيرة أو أرقام أو _.' : 'The internal ID starts with app_, then lowercase letters, digits or underscores.'); return; }
    setSaving(draft.session_name);
    try {
      const normalized = { ...draft, expected_phone: normalizeWhatsAppPhone(draft.expected_phone ?? '') };
      const saved = await services.save(normalized);
      setDrafts(rows => rows.map((row, i) => i === index ? saved : row));
      setSavedPurpose(purposes => ({ ...purposes, [saved.session_name]: saved.purpose }));
      setNotice(ar ? 'حُفظت مسودة الخط. لم يتم ربط رقم أو تشغيل إرسال الرسائل.' : 'Line draft saved. No number was paired and messaging has not been activated.');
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
  if (!canConnect && canAssignOwner) return <LineOwnersView services={services} ar={ar} />;
  if (!canConnect) {
    return <section className="wa-lines" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp connection setup">
      <WhatsAppReadiness isAr={ar} />
      <p role="status" className="wa-card wa-card__line">{accessKnown
        ? setupLoadMessage(new WhatsAppSetupLoadError('not_allowed', ''), ar)
        : (ar ? 'جارٍ التحقق من صلاحياتك…' : 'Checking your permissions…')}</p>
    </section>;
  }
  // This page counts the Wassel lines only; the official lines are counted on their own page.
  const readiness = readinessOf(ready ? drafts : error ? 'error' : null);
  const internal = ready ? drafts.filter((d) => d.purpose === 'operations' && d.version > 0).length : undefined;
  return <section className="wa-lines" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp connection setup">
    <LineFigures ar={ar} readiness={readiness} internal={internal} />
    {error && <p role="alert" className="wa-banner wa-banner--danger">{error}</p>}
    {notice && <p role="status" className="wa-banner wa-banner--done">{notice}</p>}
    <div className="wa-lines__cols">
      <div className="wa-lines__col">
        <div className="wa-head">
          <div className="wa-card__head">
            <div className="wa-card__title"><MessageCircle aria-hidden="true" /><h2>{ar ? 'خطوط الشركة على الهاتف السحابي' : 'Company lines on the cloud phone'}</h2>
              <HelpButton topic={ar ? 'خطوط الشركة على الهاتف السحابي' : 'Company lines on the cloud phone'}>
                <p>{ar ? 'تطبيق الشركة مسجل على الهاتف السحابي. اربط النظام من قسم الأجهزة المرتبطة في تطبيق واتساب للأعمال.' : 'The business app is registered on the cloud phone. Pair the CRM through Linked devices in WhatsApp Business.'}</p>
                <p>{ar ? 'حالة الاتصال الفعلية لكل خط تظهر في بطاقته.' : 'Each line shows its live connection status on its own card.'}</p>
              </HelpButton></div>
            <div className="wa-card__tools">
              <Button tone="secondary" icon={<Plus />} disabled={!ready}
                disabledReason={ready && drafts.some(d => d.version === 0) ? (ar ? 'احفظ الخط الجديد أولاً' : 'Save the new line first') : undefined}
                onClick={() => setDrafts(rows => [...rows,{...emptySalesDraft(),expected_phone:null,session_name: rows.some(d => d.session_name === 'app_operations') ? `app_operations_${rows.length+1}` : 'app_operations',purpose:'operations',label_ar:'العمليات',label_en:'Operations'}])}>{ar ? 'إضافة خط آخر' : 'Add another line'}</Button>
            </div>
          </div>
        </div>
        {drafts.map((draft, index) => <LineCard key={index} ar={ar} draft={draft} ready={ready} busy={busy}
          onChange={(patch) => change(index, patch)}
          onSave={() => void save(index)}
          onOpen={() => void lineStep(index, () => services.setPairing(draft, true), ar ? 'فُتح الخط للربط. أنشئ الجلسة أدناه ثم اربط الهاتف.' : 'The line is open for pairing. Create the session below, then link the phone.')}
          onConfirm={() => void lineStep(index, () => services.activate(draft.session_name), ar ? 'تم تأكيد الرقم المرتبط، والخط مفعّل للرسائل.' : 'The linked number was confirmed and the line is active for messages.')}
          onPause={() => void lineStep(index, () => services.setPairing(draft, false), ar ? 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.' : 'The line is paused and out of messaging. It can be edited now.')}
          owner={canAssignOwner && draft.purpose === 'sales' && draft.version > 0 && savedPurpose[draft.session_name] === 'sales'
            ? <LineOwnerPicker draft={draft} ar={ar} lines={drafts} disabled={!!saving} onBusyChange={(on) => setOwnerSaving(on ? draft.session_name : null)} onSaved={(saved) => change(index, saved)} />
            : null} />)}
      </div>
      <div className="wa-lines__col">
        <NextStepCard ar={ar} ready={ready} drafts={drafts} />
      </div>
    </div>
  </section>;
}

/** The company's lines at a glance (P13.S3): only figures the app has; «—» until they are read (P13.S3.5). */
function LineFigures({ ar, readiness, internal }: { ar: boolean; readiness: ReturnType<typeof readinessOf>; internal?: number }) {
  const known = readiness.state !== 'checking' && readiness.state !== 'unknown';
  const live = whatsappStructure.inboundEnabled && whatsappStructure.sendingEnabled;
  return <KeyFigures label={ar ? 'خطوط وصل' : 'Wassel lines'} items={[
    { key: 'working', label: ar ? 'خطوط مبيعات تعمل' : 'Sales lines working', value: known ? readiness.working : undefined },
    { key: 'waiting', label: ar ? 'تنتظر الربط' : 'Waiting to link', value: known ? readiness.waiting : undefined },
    { key: 'internal', label: ar ? 'خطوط داخلية' : 'Internal lines', value: known ? internal : undefined },
    { key: 'messaging', label: ar ? 'الإرسال والاستقبال' : 'Messaging', value: live ? (ar ? 'مفعّلان' : 'Active') : (ar ? 'غير مفعّلين' : 'Inactive') },
  ]} />;
}

type StageState = 'done' | 'now' | 'later';
function StageMark({ state, n }: { state: StageState; n: number }) {
  return <span className={`wa-stages__mark${state === 'done' ? ' wa-stages__mark--done' : state === 'now' ? ' wa-stages__mark--now' : ''}`} aria-hidden="true">
    {state === 'done' ? <Check /> : n}
  </span>;
}

/** Where a line stands, in the words its status tag uses. */
function lineStatus(draft: WhatsAppDraft, ar: boolean): { label: string; tone: 'success' | 'sand' | 'quiet' } {
  if (draft.version === 0) return { label: ar ? 'غير محفوظ' : 'Not saved', tone: 'quiet' };
  if (draft.inbound_enabled && draft.pairing_enabled) return { label: ar ? 'يعمل' : 'Working', tone: 'success' };
  if (draft.pairing_enabled) return { label: ar ? 'بانتظار الربط' : 'Waiting to link', tone: 'sand' };
  return { label: ar ? 'مسودة إعداد' : 'Setup draft', tone: 'quiet' };
}

/**
 * One line: its details side by side (owner rule 10), then its stages in one box (P13.S4.6, owner rule 3): every stage
 * and its button stay on screen, greyed with the reason until possible. The steps call exactly what they called before.
 */
function LineCard({ ar, draft, ready, busy, owner, onChange, onSave, onOpen, onConfirm, onPause }: {
  ar: boolean; draft: WhatsAppDraft; ready: boolean; busy: boolean; owner: ReactNode;
  onChange: (patch: Partial<WhatsAppDraft>) => void; onSave: () => void; onOpen: () => void; onConfirm: () => void; onPause: () => void;
}) {
  const status = lineStatus(draft, ar);
  const saved = draft.version > 0;
  const locked = draft.pairing_enabled;
  const active = !!draft.inbound_enabled && locked;
  const name = (ar ? draft.label_ar : draft.label_en) || (ar ? 'خط جديد' : 'New line');
  const saveReason = locked ? (ar ? 'أوقف الخط لتعديله' : 'Pause the line to edit it') : undefined;
  const openReason = locked ? (ar ? 'الخط مفتوح للربط' : 'The line is open for pairing')
    : !whatsappStructure.pairingEnabled ? (ar ? 'الربط غير مفعّل لهذه الشركة' : 'Pairing is off for this company')
    : !saved ? (ar ? 'احفظ مسودة الخط أولاً' : 'Save the line draft first')
    : !draft.expected_phone ? (ar ? 'أدخل رقم الشركة واحفظ أولاً' : 'Enter the company phone and save first') : undefined;
  const confirmReason = active ? (ar ? 'الخط مفعّل للرسائل' : 'The line is active for messages')
    : !locked ? (ar ? 'افتح الخط للربط واربط الهاتف أولاً' : 'Open the line for pairing and link the phone first') : undefined;
  const pauseReason = locked ? undefined : (ar ? 'الخط غير مفتوح' : 'The line is not open');
  const stage = (done: boolean, now: boolean): StageState => done ? 'done' : now ? 'now' : 'later';
  const stages: { key: string; name: string; state: StageState; button: ReactNode }[] = [
    { key: 'save', name: ar ? 'حفظ بيانات الخط' : 'Save the line details', state: stage(saved, !saved),
      button: <Button tone="secondary" icon={<Save />} disabled={!ready || busy} disabledReason={saveReason} onClick={onSave}>{ar ? 'حفظ مسودة الخط' : 'Save line draft'}</Button> },
    { key: 'open', name: ar ? 'فتح الخط للربط' : 'Open for pairing', state: stage(locked, saved && !locked),
      button: <Button tone="secondary" disabled={!ready || busy} disabledReason={openReason} onClick={onOpen}>{ar ? 'فتح الخط للربط' : 'Open line for pairing'}</Button> },
    { key: 'confirm', name: ar ? 'ربط الهاتف وتأكيده' : 'Link the phone and confirm', state: stage(active, locked && !active),
      button: <Button tone="secondary" disabled={busy} disabledReason={confirmReason} onClick={onConfirm}>{ar ? 'تأكيد الربط وتفعيل الخط' : 'Confirm link and activate line'}</Button> },
    { key: 'pause', name: ar ? 'إيقاف الخط عند الحاجة' : 'Pause when needed', state: 'later',
      button: <Button tone="quiet" disabled={busy} disabledReason={pauseReason} onClick={onPause}>{ar ? 'إيقاف الخط' : 'Pause line'}</Button> },
  ];
  return <article className="wa-card" aria-label={name}>
    <div className="wa-card__head">
      <div className="wa-card__title"><Phone aria-hidden="true" /><h3>{name}</h3></div>
      <StatusChip tone={status.tone}>{status.label}</StatusChip>
    </div>
    <div className="wa-fields">
      <TextField label={ar ? 'الاسم بالعربية' : 'Arabic label'} value={draft.label_ar} maxLength={120} onChange={(v) => onChange({ label_ar: v })} />
      <TextField label={ar ? 'الاسم بالإنجليزية' : 'English label'} value={draft.label_en} maxLength={120} onChange={(v) => onChange({ label_en: v })} />
      <TextField label={ar ? 'رقم الشركة' : 'Company phone'} type="tel" dir="ltr" value={draft.expected_phone ?? ''} placeholder={ar ? 'غير محدد بعد' : 'Not provided yet'}
        hint={ar ? 'يجب أن يطابق الرقم المرتبط فعلياً.' : 'Must match the phone actually linked.'}
        disabled={locked} onChange={(v) => onChange({ expected_phone: v || null })} />
      {!saved && <TextField label={ar ? 'المعرّف الداخلي للخط (لا يراه العملاء)' : 'Internal line ID (customers never see it)'} dir="ltr" value={draft.session_name}
        onChange={(v) => onChange({ session_name: v })} />}
      <div className="wa-fields__wide">
        <ChoiceButtons label={ar ? 'استخدام الخط' : 'Line purpose'} value={draft.purpose}
          onChange={(v) => onChange({ purpose: v as WhatsAppDraft['purpose'] })}
          options={[{ value: 'sales', label: ar ? 'المبيعات والعملاء' : 'Sales and customers' }, { value: 'operations', label: ar ? 'التواصل التشغيلي الداخلي' : 'Internal operations' }]} />
      </div>
    </div>
    <ol className="wa-stages" aria-label={ar ? 'مراحل الخط' : 'Line stages'}>
      {stages.map((s, i) => <li key={s.key} className="wa-stages__row">
        <span className="wa-stages__what"><StageMark state={s.state} n={i + 1} /><span className="wa-stages__name">{s.name}</span></span>
        {s.button}
      </li>)}
    </ol>
    {owner}
    {whatsappStructure.pairingEnabled && locked && draft.expected_phone && <WahaConnectionCard session={draft.session_name} phone={draft.expected_phone} label={ar ? draft.label_ar : draft.label_en} allowCreate />}
  </article>;
}

/**
 * The next step (W2): one action with its reason, from the lines as they are now, then the three steps to a working
 * line, ticked once a line works. The background paragraph is behind ⓘ (P13.S7.1). Its action is not repeated as a
 * button: the line's own stage row holds it (P13.S1.7).
 */
function NextStepCard({ ar, ready, drafts }: { ar: boolean; ready: boolean; drafts: WhatsAppDraft[] }) {
  const working = drafts.some((d) => d.inbound_enabled && d.pairing_enabled);
  const pending = drafts.find((d) => !(d.inbound_enabled && d.pairing_enabled));
  const next: { action: string; why: string } | null = !ready || !pending ? null
    : pending.version === 0 ? { action: ar ? 'احفظ مسودة الخط' : 'Save the line draft', why: ar ? 'أدخل الاسمين ورقم الشركة، ثم احفظ.' : 'Enter its names and the company phone, then save.' }
    : !pending.pairing_enabled && !pending.expected_phone ? { action: ar ? 'أدخل رقم الشركة' : 'Enter the company phone', why: ar ? 'لا يُفتح الخط للربط قبل تسجيل رقمه.' : 'A line opens for pairing only once its number is recorded.' }
    : !pending.pairing_enabled ? { action: ar ? 'افتح الخط للربط' : 'Open the line for pairing', why: ar ? 'ثم اربط الهاتف من الأجهزة المرتبطة في واتساب للأعمال.' : 'Then link the phone from Linked devices in WhatsApp Business.' }
    : { action: ar ? 'اربط الهاتف ثم أكّد الربط' : 'Link the phone, then confirm', why: ar ? 'اختبر رسالة واردة وصادرة قبل التأكيد.' : 'Test one incoming and one outgoing message before confirming.' };
  const shown = ready ? pending ?? drafts.find((d) => d.inbound_enabled && d.pairing_enabled) ?? drafts[0] : undefined;
  const nowStep = next && pending ? (pending.pairing_enabled ? 3 : 2) : 0;
  const road = [
    ar ? 'تجهيز خادم اتصال مستقل للشركة.' : 'Configure the company’s independent gateway.',
    ar ? 'تسجيل رقم الشركة والتحقق من تطابقه عند الربط.' : 'Record the company number and verify it during pairing.',
    ar ? 'اختبار رسالة واردة وصادرة ثم تفعيل استخدام الخط.' : 'Test one incoming and outgoing message, then activate the line.',
  ];
  const title = ar ? 'الخطوة التالية' : 'Next step';
  return <div className="wa-card">
    <div className="wa-card__head"><div className="wa-card__title"><ShieldCheck aria-hidden="true" /><h2>{title}</h2>
      <HelpButton topic={title}><p>{ar ? 'تصل الرسائل إلى سجل العميل وتُنشأ مهام الرد وفق نظام المبيعات. مساعد المشاريع مجهز، وينتظر ربط النظام واختبار الردود قبل التفعيل.' : 'Messages join client history and create reply work through Sales. The project assistant is prepared and awaits connection and reply testing before activation.'}</p></HelpButton>
    </div></div>
    {/* The line the next step is about, drawn as a small phone (Saad, 12 Dec 2026): its name, number and state in the
        chat header, the next step and its reason as the message (W2). */}
    {shown ? <WhatsAppLinePhone ar={ar} name={(ar ? shown.label_ar : shown.label_en) || (ar ? 'خط جديد' : 'New line')} phone={shown.expected_phone}
      status={lineStatus(shown, ar).label} day={title} label={ar ? 'الخطوة التالية على هاتف الخط' : 'The next step on the line’s phone'}
      bubbles={next ? [{ key: 'next', from: 'in', children: <><strong className="wa-next__action">{next.action}</strong><span className="wa-next__why">{next.why}</span></> }]
        : [{ key: 'done', from: 'out', children: ar ? 'لا شيء الآن: كل الخطوط تعمل.' : 'Nothing to do now: every line works.' }]} />
      : <p className="wa-card__line" role="status">{ar ? 'جارٍ قراءة الخطوط…' : 'Reading the lines…'}</p>}
    <ol className="wa-next__road" aria-label={ar ? 'خطوات تشغيل الخط' : 'Steps to a working line'}>
      {road.map((step, i) => <li key={i}><StageMark state={working && !next ? 'done' : i + 1 === nowStep ? 'now' : 'later'} n={i + 1} /><span>{step}</span></li>)}
    </ol>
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
  return <section className="wa-lines" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp line owners">
    <WhatsAppReadiness isAr={ar} lines={error ? 'error' : lines} />
    <p role="status" className="wa-card wa-card__line">{ar
      ? 'يمكنك هنا تحديد صاحب كل خط مبيعات. فتح الخطوط وربطها وإيقافها يحتاج صلاحية «إدارة الاتصالات».'
      : 'Here you can choose who owns each sales line. Opening, pairing and pausing lines needs the “Manage connections” permission.'}</p>
    {error && <p role="alert" className="wa-card wa-card__line">{error}</p>}
    {lines === null && !error && <p role="status" className="wa-card__line">{ar ? 'جارٍ تحميل الخطوط…' : 'Loading lines…'}</p>}
    {lines !== null && !error && lines.length === 0 && <p className="wa-card wa-card__line">{ar ? 'لا توجد خطوط مبيعات محفوظة بعد.' : 'No sales lines have been saved yet.'}</p>}
    {(lines ?? []).map((line) => <div key={line.session_name} className="wa-card">
      <div className="wa-card__head"><div className="wa-card__title"><Phone aria-hidden="true"/><h3>{(ar ? line.label_ar : line.label_en) || (line.provider === 'meta_cloud' ? (ar ? 'خط رسمي' : 'Official line') : (ar ? 'خط وصل' : 'Wassel line'))}</h3>
        <bdi className="wa-card__phone" dir="ltr">{line.expected_phone ?? (ar ? 'بلا رقم بعد' : 'No number yet')}</bdi></div>
        <StatusChip tone="sand">{line.provider === 'meta_cloud' ? (ar ? 'رسمي' : 'Official') : (ar ? 'خط وصل' : 'Wassel line')}</StatusChip></div>
      <LineOwnerPicker draft={line} ar={ar} lines={lines ?? []} onSaved={(saved) => setOwner(line.session_name, saved)} />
    </div>)}
  </section>;
}
