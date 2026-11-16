import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { loadWorkspaceConfig } from '@/lib/access/client';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import type { WorkspaceMember } from '@/lib/access/types';
import { Phone, ShieldCheck, Save, Plus, MessageCircle } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { loadWhatsAppDrafts, loadWhatsAppLines, saveWhatsAppDraft, setWhatsAppPairing, WhatsAppSetupLoadError } from '@/lib/whatsappSetup/client';
import { activateWahaLine } from '@/lib/waha/client';
import { emptySalesDraft, normalizeWhatsAppPhone, validOwnSession, whatsappStructure, type WhatsAppDraft } from '@/lib/whatsappSetup/config';
import WahaConnectionCard from './WahaConnectionCard';
import WhatsAppReadiness from '@/pages/Chats/components/WhatsAppReadiness';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { writeFailureMessage } from '@/stores/pendingWrites';

export type SetupServices = {
  load: () => Promise<WhatsAppDraft[]>;
  save: (draft: WhatsAppDraft) => Promise<WhatsAppDraft>;
  setPairing: (draft: WhatsAppDraft, enabled: boolean) => Promise<WhatsAppDraft>;
  activate: (session: string) => Promise<WhatsAppDraft>;
  /** The lines alone, for Sales `lines.assign` holders who may not manage connections. */
  loadLines?: () => Promise<WhatsAppDraft[]>;
};
const liveServices: SetupServices = { load: loadWhatsAppDrafts, loadLines: loadWhatsAppLines, save: saveWhatsAppDraft, setPairing: setWhatsAppPairing, activate: activateWahaLine };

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

/** A refused line save in plain words: the known rules by name, anything else through the app's save wording. */
export function lineSaveMessage(err: unknown, ar: boolean): string {
  const text = String((err as { message?: unknown } | null)?.message ?? err ?? '');
  if (text === 'Enter a valid phone number with its country code.') return ar ? 'أدخل رقماً صحيحاً مع رمز الدولة، أو اتركه فارغاً لإضافته لاحقاً.' : 'Enter a valid phone number with its country code, or leave it empty to add later.';
  if (text.includes('already has a WhatsApp line')) return ar ? 'لم يُحفظ: لهذا الموظف خط واتساب آخر. أزله من خطه الآخر أولاً ثم اختره هنا.' : 'Not saved: this person already has another WhatsApp line. Remove them from it first, then choose them here.';
  if (text.includes('active Sales member')) return ar ? 'لم يُحفظ: صاحب الخط يجب أن يكون عضواً نشطاً في مساحة المبيعات.' : 'Not saved: the line owner must be an active member of the Sales workspace.';
  if (text.includes('Only a sales line')) return ar ? 'لم يُحفظ: خطوط المبيعات وحدها لها صاحب.' : 'Not saved: only a sales line has an owner.';
  if (text.includes('Sales manager required')) return ar ? 'لم يُحفظ: تحديد صاحب الخط يحتاج صلاحية «عرض خطوط واتساب وتحديد مسؤول كل خط» من الإعدادات ← مساحات العمل ← المبيعات ← الأدوار.' : 'Not saved: choosing a line owner needs the «See WhatsApp lines and choose who owns each» permission (Settings → Workspaces → Sales → Roles).';
  return writeFailureMessage(err, false, ar);
}

export default function WhatsAppSetupPanel({ services = liveServices }: { services?: SetupServices }) {
  const ar = useAppStore(s => s.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  const accessKnown = useAccessStore((s) => s.status === 'ready' || s.status === 'error');
  const canAssignOwner = useHas('sales', 'lines.assign');
  const [drafts, setDrafts] = useState<WhatsAppDraft[]>([]);
  // Official sales lines are set up in their own tab, but they belong to a salesperson like any other (BW-S7-6).
  const [official, setOfficial] = useState<WhatsAppDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The line setup is read only for those who may manage it; everyone else sees the read-only view below.
  useEffect(() => { if (!canConnect) return; let alive = true; setNotice(null); setError(null); setReady(false); void services.load().then(all => {
    // Official lines are Meta's and have their own tab; pairing one here would be meaningless.
    const rows = all.filter(row => row.provider !== 'meta_cloud');
    if (alive) { setDrafts(rows.length ? rows : [emptySalesDraft()]); setOfficial(all.filter(row => row.provider === 'meta_cloud' && row.purpose === 'sales' && row.version > 0)); setReady(true); }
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
      setNotice(done);
      // The line's number row changes with it. The live device list may be unavailable,
      // which does not undo this step: the row itself has been read by then.
      void useAppStore.getState().loadWhatsAppNumbers().catch((err: unknown) => console.error('[whatsapp] device list refresh failed:', err));
    } catch (err) { console.error('[whatsapp] line step failed:', err); setError(lineSaveMessage(err, ar)); }
    finally { setSaving(null); }
  };
  if (!canConnect && canAssignOwner) return <LineOwnersView services={services} ar={ar} />;
  if (!canConnect) {
    return <section className="max-w-5xl space-y-5" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp connection setup">
      <WhatsAppReadiness isAr={ar} />
      <p role="status" className="card p-4 text-sm">{accessKnown
        ? setupLoadMessage(new WhatsAppSetupLoadError('not_allowed', ''), ar)
        : (ar ? 'جارٍ التحقق من صلاحياتك…' : 'Checking your permissions…')}</p>
    </section>;
  }
  return <section className="max-w-5xl space-y-5" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp connection setup">
    <div className="rounded-2xl p-5 md:p-7 border border-sand" style={{background:'#f2ecfa'}}>
      <div className="flex items-center gap-3"><MessageCircle className="text-purple-800" size={28}/><h2 className="text-xl font-bold">{ar ? 'اتصال واتساب للشركة' : 'Company WhatsApp connection'}</h2></div>
      <p className="text-sm mt-2">{ar ? 'تطبيق الشركة مسجل على الهاتف السحابي. اربط النظام من قسم الأجهزة المرتبطة في تطبيق واتساب للأعمال.' : 'The business app is registered on the cloud phone. Pair the CRM through Linked devices in WhatsApp Business.'}</p>
      <div className="flex gap-2 flex-wrap mt-4 text-sm"><span className="rounded-full bg-white px-3 py-1">{ar ? 'حالة الاتصال الفعلية أدناه' : 'Live connection status below'}</span><span className="rounded-full bg-white px-3 py-1">{whatsappStructure.inboundEnabled && whatsappStructure.sendingEnabled ? (ar ? 'الإرسال والاستقبال مفعّلان' : 'Sending and receiving active') : (ar ? 'الإرسال والاستقبال غير مفعّلين' : 'Sending and receiving inactive')}</span></div>
    </div>
    <WhatsAppReadiness isAr={ar} lines={ready ? [...drafts, ...official] : error ? 'error' : null} />
    {error && <p role="alert" className="rounded-xl p-3 bg-red-50 text-red-800 text-sm">{error}</p>}
    {notice && <p role="status" className="rounded-xl p-3 bg-green-50 text-green-800 text-sm">{notice}</p>}
    {drafts.map((draft, index) => <div key={index} className="card p-5 md:p-6 space-y-4">
      <div className="flex items-center gap-2"><Phone size={19}/><h3 className="font-bold">{(ar ? draft.label_ar : draft.label_en) || (ar ? 'خط جديد' : 'New line')}</h3><span className="text-sm ms-auto">{ar ? 'مسودة إعداد' : 'Setup draft'}</span></div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="text-sm">{ar ? 'المعرّف الداخلي للخط (لا يراه العملاء)' : 'Internal line ID (customers never see it)'}<input aria-label="Session name" dir="ltr" className="form-input mt-1 disabled:bg-stone-50 disabled:text-brand-earth" value={draft.session_name} disabled={draft.version > 0 || draft.pairing_enabled} onChange={e => change(index,{session_name:e.target.value})}/></label>
        <label className="text-sm">{ar ? 'رقم الشركة' : 'Company phone'}<input aria-label="Company phone" dir="ltr" className="form-input mt-1 disabled:bg-stone-50 disabled:text-brand-earth" type="tel" placeholder={ar ? 'غير محدد بعد' : 'Not provided yet'} value={draft.expected_phone ?? ''} disabled={draft.pairing_enabled} onChange={e => change(index,{expected_phone:e.target.value || null})}/></label>
        <label className="text-sm">{ar ? 'الاسم بالعربية' : 'Arabic label'}<input aria-label="Arabic label" maxLength={120} className="form-input mt-1 disabled:bg-stone-50 disabled:text-brand-earth" value={draft.label_ar} onChange={e => change(index,{label_ar:e.target.value})}/></label>
        <label className="text-sm">{ar ? 'الاسم بالإنجليزية' : 'English label'}<input aria-label="English label" maxLength={120} className="form-input mt-1 disabled:bg-stone-50 disabled:text-brand-earth" value={draft.label_en} onChange={e => change(index,{label_en:e.target.value})}/></label>
        <label className="text-sm">{ar ? 'استخدام الخط' : 'Line purpose'}<select aria-label="Line purpose" className="form-input mt-1 disabled:bg-stone-50 disabled:text-brand-earth" value={draft.purpose} onChange={e => change(index,{purpose:e.target.value as WhatsAppDraft['purpose']})}><option value="sales">{ar ? 'المبيعات والعملاء' : 'Sales and customers'}</option><option value="operations">{ar ? 'التواصل التشغيلي الداخلي' : 'Internal operations'}</option></select></label>
      </div>
      <div className="flex gap-3 flex-wrap items-center"><button className="rounded-xl px-4 py-3 bg-copper text-white hover:bg-copper-500 disabled:opacity-50 flex gap-2 items-center" disabled={!ready || !!saving || draft.pairing_enabled} onClick={() => void save(index)}><Save size={16}/>{ar ? 'حفظ مسودة الخط' : 'Save line draft'}</button>{canConnect && !draft.pairing_enabled && <button className="rounded-xl px-4 py-3 border border-sand bg-white disabled:opacity-50" disabled={!ready || !!saving || !whatsappStructure.pairingEnabled || draft.version === 0 || !draft.expected_phone} onClick={() => void lineStep(index, () => services.setPairing(draft, true), ar ? 'فُتح الخط للربط. أنشئ الجلسة أدناه ثم اربط الهاتف.' : 'The line is open for pairing. Create the session below, then link the phone.')}>{ar ? 'فتح الخط للربط' : 'Open line for pairing'}</button>}
        {canConnect && draft.pairing_enabled && !draft.inbound_enabled && <button className="rounded-xl px-4 py-3 bg-copper text-white hover:bg-copper-500 disabled:opacity-50" disabled={!!saving} onClick={() => void lineStep(index, () => services.activate(draft.session_name), ar ? 'تم تأكيد الرقم المرتبط، والخط مفعّل للرسائل.' : 'The linked number was confirmed and the line is active for messages.')}>{ar ? 'تأكيد الربط وتفعيل الخط' : 'Confirm link and activate line'}</button>}
        {canConnect && draft.pairing_enabled && <button className="rounded-xl px-4 py-3 border border-sand bg-white disabled:opacity-50" disabled={!!saving} onClick={() => void lineStep(index, () => services.setPairing(draft, false), ar ? 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.' : 'The line is paused and out of messaging. It can be edited now.')}>{ar ? 'إيقاف الخط' : 'Pause line'}</button>}</div>
      <p className="text-sm text-brand-earth">{ar ? 'الرقم المسجل هنا يجب أن يطابق الرقم المرتبط فعلياً قبل السماح باستخدام الخط.' : 'The phone recorded here must match the linked phone before the line can be used.'}</p>
      {canAssignOwner && draft.purpose === 'sales' && draft.version > 0 && <LineOwnerPicker draft={draft} ar={ar} onSaved={(owner) => change(index, { owner_user_id: owner })} />}
      {whatsappStructure.pairingEnabled && draft.pairing_enabled && draft.expected_phone && <WahaConnectionCard session={draft.session_name} phone={draft.expected_phone} label={ar ? draft.label_ar : draft.label_en} allowCreate />}
    </div>)}
    {canAssignOwner && official.map((line) => <div key={line.session_name} className="card p-5 md:p-6 space-y-3">
      <div className="flex items-center gap-2"><Phone size={19}/><h3 className="font-bold">{(ar ? line.label_ar : line.label_en) || (ar ? 'خط رسمي' : 'Official line')}</h3>
        <span className="text-sm ms-auto">{ar ? 'رسمي' : 'Official'}</span><span className="text-sm" dir="ltr">{line.expected_phone ?? ''}</span></div>
      <LineOwnerPicker draft={line} ar={ar} onSaved={(owner) => setOfficial((rows) => rows.map((row) => row.session_name === line.session_name ? { ...row, owner_user_id: owner } : row))} />
    </div>)}
    <button className="rounded-xl px-4 py-3 border border-sand bg-white disabled:opacity-50 flex gap-2 items-center" disabled={!ready || drafts.some(d => d.version === 0)} onClick={() => setDrafts(rows => [...rows,{...emptySalesDraft(),expected_phone:null,session_name: rows.some(d => d.session_name === 'app_operations') ? `app_operations_${rows.length+1}` : 'app_operations',purpose:'operations',label_ar:'العمليات',label_en:'Operations'}])}><Plus size={16}/>{ar ? 'إضافة خط آخر' : 'Add another line'}</button>
    <div className="card p-5"><h3 className="font-bold flex gap-2 items-center"><ShieldCheck size={18}/>{ar ? 'الخطوة التالية' : 'Next step'}</h3><ol className="list-decimal list-inside text-sm space-y-2 mt-3"><li>{ar ? 'تجهيز خادم اتصال مستقل للشركة.' : 'Configure the company’s independent gateway.'}</li><li>{ar ? 'تسجيل رقم الشركة والتحقق من تطابقه عند الربط.' : 'Record the company number and verify it during pairing.'}</li><li>{ar ? 'اختبار رسالة واردة وصادرة ثم تفعيل استخدام الخط.' : 'Test one incoming and outgoing message, then activate the line.'}</li></ol><p className="text-sm mt-3 text-brand-earth">{ar ? 'تصل الرسائل إلى سجل العميل وتُنشأ مهام الرد وفق نظام المبيعات. مساعد المشاريع مجهز، وينتظر ربط النظام واختبار الردود قبل التفعيل.' : 'Messages join client history and create reply work through Sales. The project assistant is prepared and awaits connection and reply testing before activation.'}</p></div>
  </section>;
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
  const setOwner = (session: string, owner: string | null) => setLines((rows) => (rows ?? []).map((row) => row.session_name === session ? { ...row, owner_user_id: owner } : row));
  return <section className="max-w-5xl space-y-5" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp line owners">
    <WhatsAppReadiness isAr={ar} lines={error ? 'error' : lines} />
    <p role="status" className="card p-4 text-sm">{ar
      ? 'يمكنك هنا تحديد صاحب كل خط مبيعات. فتح الخطوط وربطها وإيقافها يحتاج صلاحية «إدارة الاتصالات».'
      : 'Here you can choose who owns each sales line. Opening, pairing and pausing lines needs the “Manage connections” permission.'}</p>
    {error && <p role="alert" className="card p-4 text-sm">{error}</p>}
    {lines === null && !error && <p role="status" className="text-sm">{ar ? 'جارٍ تحميل الخطوط…' : 'Loading lines…'}</p>}
    {lines !== null && !error && lines.length === 0 && <p className="card p-4 text-sm">{ar ? 'لا توجد خطوط مبيعات محفوظة بعد.' : 'No sales lines have been saved yet.'}</p>}
    {(lines ?? []).map((line) => <div key={line.session_name} className="card p-5 space-y-3">
      <div className="flex items-center gap-2"><Phone size={19}/><h3 className="font-bold">{(ar ? line.label_ar : line.label_en) || (line.provider === 'meta_cloud' ? (ar ? 'خط رسمي' : 'Official line') : (ar ? 'خط وصل' : 'Wassel line'))}</h3>
        <span className="text-sm ms-auto">{line.provider === 'meta_cloud' ? (ar ? 'رسمي' : 'Official') : (ar ? 'خط وصل' : 'Wassel line')}</span>
        <span className="text-sm" dir="ltr">{line.expected_phone ?? (ar ? 'بلا رقم بعد' : 'No number yet')}</span></div>
      <LineOwnerPicker draft={line} ar={ar} onSaved={(owner) => setOwner(line.session_name, owner)} />
    </div>)}
  </section>;
}

/** The salesperson this sales line belongs to (Sales managers). Project sends from their tasks go out on it. */
function LineOwnerPicker({ draft, ar, onSaved }: { draft: WhatsAppDraft; ar: boolean; onSaved: (owner: string | null) => void }) {
  const me = useAccessStore((s) => s.me);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const salesId = me?.workspaces.find((w) => w.kind === 'sales')?.id ?? null;
  useEffect(() => { if (salesId) void loadWorkspaceConfig(salesId).then((c) => setMembers(c.members.filter((m) => m.status === 'active'))).catch(() => setMembers([])); }, [salesId]);
  const save = async (owner: string | null) => {
    if (!supabase) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('app_whatsapp_line_owner_save', { p_session: draft.session_name, p_user: owner });
    setBusy(false);
    if (error) { console.error('[whatsapp] line owner not saved:', error.code, error.message); setMsg({ ok: false, text: lineSaveMessage(error, ar) }); return; }
    onSaved(owner); setMsg({ ok: true, text: ar ? 'تم حفظ صاحب الخط.' : 'Line owner saved.' });
  };
  const NONE = '__none__';
  const options = [
    { value: NONE, label: ar ? 'بلا صاحب' : 'No owner' },
    ...members.map((m) => ({ value: m.user_id, label: (ar ? m.name_ar || m.name_en : m.name_en || m.name_ar) || '' })),
  ];
  return <div className="grid gap-1.5 max-w-md">
    <SearchPicker
      label={ar ? 'صاحب الخط (موظف المبيعات)' : 'Line owner (salesperson)'}
      options={options}
      value={draft.owner_user_id ?? NONE}
      onChange={(value) => { if (value !== (draft.owner_user_id ?? NONE)) void save(value === NONE ? null : value); }}
      searchPlaceholder={ar ? 'اسم الموظف' : 'Name'}
      disabled={busy || !members.length}
      noRecent
    />
    <p className="text-sm text-brand-earth">{ar ? 'يرسل صاحب الخط المشاريع من مهامه عبر هذا الرقم، وتُقاس رسائله وتُسند إليه.' : 'The owner sends projects from their tasks on this number; its messages are measured and assigned to them.'}</p>
    {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-green-800' : 'text-red-700'}`}>{msg.text}</p>}
  </div>;
}
