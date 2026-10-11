/**
 * Settings → Workspaces → Sales → ManyChat (docs/manychat-signals.md).
 * What each ManyChat tag or field means (mapped by ID, never by name): the
 * project and interest level it gives a client, a sales request, maintenance,
 * a campaign, the registration form, or nothing. Tags seen on contacts but
 * not mapped are listed so new ManyChat tags never go unnoticed. ManyChat
 * users are matched to members by the ManyChat email entered per member, and
 * possible duplicate clients found through ManyChat are reviewed here.
 * Every save goes through alk_manychat_settings_save, which re-checks the
 * caller's permissions; saving a mapping re-reads its past events.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, Pencil, Phone, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import {
  manychatSignalsApi, MEANINGS, meaningLabel, normalizeManyChatEmail,
  type ManyChatSettings, type ManyChatSignalsApi, type SettingsAction, type Signal, type SignalDraft, type SignalMeaning,
} from '@/lib/manychatSignals/client';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';

const blank = (kind: 'tag' | 'field' = 'tag', sourceId = '', label = ''): SignalDraft => ({
  source_kind: kind, source_id: sourceId, field_value: '', label, meaning: 'project_view', project_id: null, model: null, campaign: null, active: true,
});
const fmt = (iso: string | null, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** Loads and saves the ManyChat settings of one workspace. */
export function useManyChatSettings(workspaceId: string, api: ManyChatSignalsApi = manychatSignalsApi) {
  const isAr = useIsAr();
  const [data, setData] = useState<ManyChatSettings | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError('');
    try { setData(await api.settings(workspaceId)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api, workspaceId]);
  useEffect(() => { void load(); }, [load]);
  const save = useCallback(async (action: SettingsAction, payload: Record<string, unknown>) => {
    setBusy(true); setError(''); setNotice('');
    try { setData(await api.save(workspaceId, action, payload)); setNotice(isAr ? 'تم الحفظ.' : 'Saved.'); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  }, [api, workspaceId, isAr]);
  return { data, error, notice, busy, load, save };
}

function Messages({ error, notice }: { error: string; notice: string }) {
  if (error) return <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>;
  if (notice) return <p role="status" className="text-sm text-copper mb-4">{notice}</p>;
  return null;
}

export default function ManyChatSection({ config, api }: SectionProps & { api?: ManyChatSignalsApi }) {
  const isAr = useIsAr();
  const { data, error, notice, busy, load, save } = useManyChatSettings(config.workspace.id, api);
  const canSettings = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [edit, setEdit] = useState<SignalDraft | null>(null);
  const [filter, setFilter] = useState<SignalMeaning | 'all'>('all');
  const [query, setQuery] = useState('');
  const projectName = useCallback((id: string | null) => data?.projects.find((p) => p.id === id)?.name ?? null, [data]);
  const signals = useMemo(() => (data?.signals ?? []).filter((s) => (filter === 'all' || s.meaning === filter)
    && (!query.trim() || `${s.label} ${s.source_id} ${s.campaign ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))), [data, filter, query]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of data?.signals ?? []) c[s.meaning] = (c[s.meaning] ?? 0) + 1;
    return c;
  }, [data]);

  if (!data) return <div className="text-sm text-charcoal/50">
    <Messages error={error} notice="" />
    {!error ? (isAr ? 'جارٍ التحميل…' : 'Loading…') : <Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{isAr ? 'إعادة المحاولة' : 'Retry'}</Button>}
  </div>;

  const submit = async () => {
    if (!edit) return;
    if (await save('signal_save', { ...edit })) setEdit(null);
  };

  return <div>
    <Messages error={error} notice={notice} />
    <Panel title={isAr ? 'معاني إشارات ManyChat' : 'What ManyChat signals mean'}
      hint={isAr ? 'كل وسم أو حقل في ManyChat يُربط برقمه (لا باسمه): المشروع ومستوى الاهتمام الذي يعطيه للعميل، أو طلب موظف مبيعات، أو صيانة، أو حملة، أو نموذج التسجيل، أو لا شيء. حفظ أي ربط يعيد قراءة أحداثه السابقة ويحدّث اهتمام العملاء، دون إنشاء مهام من الماضي.'
        : 'Each ManyChat tag or field is mapped by its ID (not its name): the project and interest level it gives the client, a sales request, maintenance, a campaign, the registration form, or nothing. Saving a mapping re-reads its past events and updates clients’ interest; tasks are never created from the past.'}
      actions={canSettings && !edit ? <Button onClick={() => setEdit(blank())}><Plus size={15} />{isAr ? 'إضافة ربط' : 'Add a mapping'}</Button> : undefined}>
      {edit && <SignalEditor draft={edit} setDraft={setEdit} projects={data.projects} busy={busy} onCancel={() => setEdit(null)} onSave={() => void submit()} />}
      <div className="flex flex-wrap gap-2 mb-3">
        <select className={`${inputClass} max-w-xs`} value={filter} aria-label={isAr ? 'المعنى' : 'Meaning'} onChange={(e) => setFilter(e.target.value as SignalMeaning | 'all')}>
          <option value="all">{isAr ? 'كل المعاني' : 'All meanings'} ({data.signals.length})</option>
          {MEANINGS.map((m) => <option key={m} value={m}>{meaningLabel(m, isAr)} ({counts[m] ?? 0})</option>)}
        </select>
        <input className={`${inputClass} max-w-xs`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={isAr ? 'ابحث بالاسم أو الرقم' : 'Search name or ID'} aria-label={isAr ? 'بحث' : 'Search'} />
      </div>
      {!signals.length ? <Empty>{isAr ? 'لا ربط مطابق.' : 'No matching mapping.'}</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-start text-xs text-charcoal/50 border-b border-sand/50">
              <th className="py-2 pe-3 text-start">{isAr ? 'الإشارة' : 'Signal'}</th>
              <th className="py-2 pe-3 text-start">{isAr ? 'المعنى' : 'Meaning'}</th>
              <th className="py-2 pe-3 text-start">{isAr ? 'المشروع' : 'Project'}</th>
              <th className="py-2 pe-3 text-start">{isAr ? 'أحداث' : 'Events'}</th>
              <th className="py-2" />
            </tr></thead>
            <tbody className="divide-y divide-sand/30">
              {signals.map((s) => <SignalRow key={s.id} s={s} isAr={isAr} project={projectName(s.project_id)} canEdit={canSettings} busy={busy}
                onEdit={() => setEdit({ ...s })} onDelete={() => void save('signal_delete', { id: s.id })} />)}
            </tbody>
          </table>
        </div>
      )}
    </Panel>

    <Panel title={isAr ? 'وسوم لم تُربط بعد' : 'Tags not mapped yet'}
      hint={isAr ? 'وسوم موجودة على جهات اتصال ManyChat وليس لها معنى في التطبيق، الأكثر استخداماً أولاً. اربط ما يهم المبيعات، أو اختر «تجاهل».'
        : 'Tags on ManyChat contacts that have no meaning in the app, most used first. Map what matters to sales, or choose “Ignore”.'}>
      {!data.unmapped_tags.length ? <Empty>{isAr ? 'كل الوسوم مربوطة.' : 'Every tag is mapped.'}</Empty> : (
        <ul className="divide-y divide-sand/30 text-sm">
          {data.unmapped_tags.slice(0, 60).map((t) => <li key={t.tag_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0"><b className="text-charcoal/80">{t.name ?? t.tag_id}</b> <span className="text-xs text-charcoal/45" dir="ltr">#{t.tag_id}</span>
              <span className="text-xs text-charcoal/50"> · {t.contacts} {isAr ? 'جهة اتصال' : 'contacts'}</span></span>
            {canSettings && <Button tone="secondary" onClick={() => setEdit(blank('tag', t.tag_id, t.name ?? ''))}><Plus size={15} />{isAr ? 'ربط' : 'Map'}</Button>}
          </li>)}
        </ul>
      )}
    </Panel>

    <Panel title={isAr ? 'مستخدمو ManyChat والأعضاء' : 'ManyChat users and members'}
      hint={isAr ? 'يُنسب كل رد في ManyChat إلى العضو الذي يطابق بريده في ManyChat (يُدخل في ملف العضو في «الأعضاء») البريد الموجود في قائمة فريق ManyChat.'
        : 'Each ManyChat reply is credited to the member whose ManyChat email (entered on the member in Members) equals the email in ManyChat’s team list.'}>
      <p className="text-xs text-charcoal/50 mb-2">{isAr ? 'آخر تحديث لقائمة فريق ManyChat: ' : 'ManyChat team list last updated: '}{fmt(data.team_list_at, isAr)}</p>
      {!data.agents.length ? <Empty>{isAr ? 'لم يظهر أي مستخدم من ManyChat بعد.' : 'No ManyChat user seen yet.'}</Empty> : (
        <ul className="divide-y divide-sand/30 text-sm">
          {data.agents.map((a) => {
            const member = config.members.find((m) => m.user_id === a.user_id);
            return <li key={a.manychat_user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0"><b className="text-charcoal/80">{a.name ?? a.manychat_user_id}</b>
                <span className="text-xs text-charcoal/50" dir="ltr"> · {a.email ?? (isAr ? 'بلا بريد في قائمة الفريق' : 'no email in the team list')}</span>
                <span className="text-xs text-charcoal/45"> · {isAr ? 'آخر ظهور ' : 'last seen '}{fmt(a.last_seen_at, isAr)}</span></span>
              <span className={`text-xs font-semibold ${member ? 'text-emerald-700' : 'text-amber-700'}`}>
                {member ? nameOf(isAr, member) : (isAr ? 'لا عضو مطابق' : 'No matching member')}</span>
            </li>;
          })}
        </ul>
      )}
      <MembersWithoutMatch config={config} data={data} isAr={isAr} />
    </Panel>

    <Panel title={isAr ? 'عملاء قد يكونون مكررين' : 'Possible duplicate clients'}
      hint={isAr ? 'رقم كتبه العميل في نموذج التسجيل يعود لعميل آخر، أو أكثر من عميل بنفس الرقم (لا يختار التطبيق بينهم). لا دمج تلقائي.'
        : 'A phone typed in the registration form that belongs to another client, or several clients with one phone (the app cannot choose between them). Nothing is merged automatically.'}>
      {!data.duplicates.registration.length && !data.duplicates.shared_phone.length ? <Empty>{isAr ? 'لا شيء للمراجعة.' : 'Nothing to review.'}</Empty> : <>
        <ul className="divide-y divide-sand/30 text-sm">
          {data.duplicates.registration.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0"><Link className="text-copper font-semibold" to={`/model/clients/${d.client_id}`}>{d.client_name ?? '—'}</Link>
              {isAr ? ' كتب رقم ' : ' gave the phone '}<span dir="ltr">{d.phone}</span>{isAr ? ' وهو للعميل ' : ' of '}
              <Link className="text-copper font-semibold" to={`/model/clients/${d.other_client_id}`}>{d.other_client_name ?? '—'}</Link>
              <span className="text-xs text-charcoal/45"> · {fmt(d.detected_at, isAr)}</span></span>
            {canSettings && <Button tone="secondary" disabled={busy} onClick={() => void save('duplicate_dismiss', { id: d.id })}>{isAr ? 'تمت المراجعة' : 'Reviewed'}</Button>}
          </li>)}
          {data.duplicates.shared_phone.map((g) => <li key={g.phone} className="py-2">
            <span dir="ltr" className="font-semibold">{g.phone}</span>{isAr ? ' — ' : ' — '}
            {g.clients.map((c, i) => <span key={c.id}>{i > 0 && ' · '}<Link className="text-copper" to={`/model/clients/${c.id}`}>{c.name ?? c.id}</Link></span>)}
          </li>)}
        </ul>
      </>}
    </Panel>
  </div>;
}

function SignalRow({ s, isAr, project, canEdit, busy, onEdit, onDelete }: {
  s: Signal; isAr: boolean; project: string | null; canEdit: boolean; busy: boolean; onEdit: () => void; onDelete: () => void;
}) {
  return <tr className={s.active ? '' : 'opacity-50'}>
    <td className="py-2 pe-3 align-top">
      <div className="font-semibold text-charcoal/85">{s.label || s.source_id}</div>
      <div className="text-xs text-charcoal/45" dir="ltr">{s.source_kind === 'tag' ? 'tag' : 'field'} #{s.source_id}{s.field_value ? ` = ${s.field_value}` : ''}</div>
    </td>
    <td className="py-2 pe-3 align-top">{meaningLabel(s.meaning, isAr)}{s.model ? <span className="text-xs text-charcoal/50"> · {s.model}</span> : null}
      {s.campaign ? <div className="text-xs text-charcoal/50">{s.campaign}</div> : null}</td>
    <td className="py-2 pe-3 align-top">{project ?? <span className="text-xs text-charcoal/45">{isAr ? 'من آخر مشروع للعميل' : 'client’s latest project'}</span>}</td>
    <td className="py-2 pe-3 align-top tabular-nums">{s.events}</td>
    <td className="py-2 align-top">{canEdit && <span className="flex gap-1.5 justify-end">
      <Button tone="secondary" label={isAr ? 'تعديل' : 'Edit'} onClick={onEdit}><Pencil size={14} /></Button>
      <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={onDelete}><Trash2 size={14} /></Button>
    </span>}</td>
  </tr>;
}

function SignalEditor({ draft, setDraft, projects, busy, onCancel, onSave }: {
  draft: SignalDraft; setDraft: (d: SignalDraft) => void; projects: ManyChatSettings['projects']; busy: boolean; onCancel: () => void; onSave: () => void;
}) {
  const isAr = useIsAr();
  const set = (patch: Partial<SignalDraft>) => setDraft({ ...draft, ...patch });
  const idBad = !/^[0-9]{1,20}$/.test(draft.source_id.trim());
  const fieldOnly = draft.meaning === 'registration_name' || draft.meaning === 'registration_phone';
  const problem = idBad ? (isAr ? 'رقم الوسم أو الحقل أرقام فقط.' : 'The tag or field ID is digits only.')
    : fieldOnly && draft.source_kind !== 'field' ? (isAr ? 'الاسم ورقم التواصل حقول في ManyChat.' : 'Name and phone are ManyChat fields.') : '';
  return <div className="border border-sand/60 rounded-xl p-4 mb-4 grid gap-3 bg-sand/10">
    <div className="grid sm:grid-cols-3 gap-3">
      <Field label={isAr ? 'النوع' : 'Kind'}>
        <select className={inputClass} value={draft.source_kind} onChange={(e) => set({ source_kind: e.target.value as 'tag' | 'field', field_value: '' })}>
          <option value="tag">{isAr ? 'وسم' : 'Tag'}</option><option value="field">{isAr ? 'حقل' : 'Field'}</option>
        </select>
      </Field>
      <Field label={isAr ? 'رقم الوسم أو الحقل في ManyChat' : 'ManyChat tag or field ID'}>
        <input className={inputClass} dir="ltr" inputMode="numeric" value={draft.source_id} onChange={(e) => set({ source_id: e.target.value })} aria-invalid={idBad} />
      </Field>
      {draft.source_kind === 'field' && <Field label={isAr ? 'القيمة (فارغ = أي قيمة)' : 'Value (empty = any value)'}>
        <input className={inputClass} value={draft.field_value ?? ''} onChange={(e) => set({ field_value: e.target.value })} />
      </Field>}
    </div>
    <Field label={isAr ? 'الاسم الظاهر' : 'Display name'}><input className={inputClass} value={draft.label ?? ''} onChange={(e) => set({ label: e.target.value })} /></Field>
    <div className="grid sm:grid-cols-2 gap-3">
      <Field label={isAr ? 'المعنى' : 'Meaning'}>
        <select className={inputClass} value={draft.meaning} onChange={(e) => set({ meaning: e.target.value as SignalMeaning })}>
          {MEANINGS.map((m) => <option key={m} value={m}>{meaningLabel(m, isAr)}</option>)}
        </select>
      </Field>
      <Field label={isAr ? 'المشروع' : 'Project'}>
        <select className={inputClass} value={draft.project_id ?? ''} onChange={(e) => set({ project_id: e.target.value || null })}>
          <option value="">{isAr ? 'آخر مشروع ظهر للعميل' : 'The client’s latest project'}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
        </select>
      </Field>
      <Field label={isAr ? 'النموذج (اختياري)' : 'Model (optional)'}><input className={inputClass} value={draft.model ?? ''} onChange={(e) => set({ model: e.target.value || null })} /></Field>
      <Field label={isAr ? 'الحملة (اختياري)' : 'Campaign (optional)'}><input className={inputClass} value={draft.campaign ?? ''} onChange={(e) => set({ campaign: e.target.value || null })} /></Field>
    </div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.active ?? true} onChange={(e) => set({ active: e.target.checked })} />{isAr ? 'مفعّل' : 'Active'}</label>
    {problem && <p role="alert" className="text-xs text-red-700">{problem}</p>}
    <div className="flex gap-2 justify-end">
      <Button tone="secondary" onClick={onCancel}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
      <Button disabled={busy || Boolean(problem)} onClick={onSave}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button>
    </div>
  </div>;
}

function MembersWithoutMatch({ config, data, isAr }: { config: SectionProps['config']; data: ManyChatSettings; isAr: boolean }) {
  const rows = data.members.map((m) => ({ ...m, member: config.members.find((x) => x.user_id === m.user_id) })).filter((m) => m.member);
  if (!rows.length) return null;
  return <div className="mt-4 border-t border-sand/50 pt-3">
    <p className="text-xs font-semibold text-charcoal/70 mb-1">{isAr ? 'الأعضاء' : 'Members'}</p>
    <ul className="grid gap-1 text-sm">
      {rows.map((m) => <li key={m.user_id} className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-charcoal/80">{nameOf(isAr, m.member)}</span>
        <span className="text-xs text-charcoal/50" dir="ltr">{m.manychat_email ?? (isAr ? 'لا بريد ManyChat' : 'no ManyChat email')}</span>
        {m.manychat_email && <span className={`text-xs ${m.manychat_user_id ? 'text-emerald-700' : 'text-amber-700'}`}>
          {m.manychat_user_id ? (isAr ? 'مطابق' : 'matched') : (isAr ? 'غير موجود في قائمة فريق ManyChat' : 'not in ManyChat’s team list')}</span>}
      </li>)}
    </ul>
  </div>;
}

/** The member's ManyChat email and Maqsam account, on the member's panel (Members). */
export function MemberManyChatEmail({ workspaceId, userId, canEdit, api }: { workspaceId: string; userId: string; canEdit: boolean; api?: ManyChatSignalsApi }) {
  const isAr = useIsAr();
  const { data, error, notice, busy, save } = useManyChatSettings(workspaceId, api);
  const saved = data?.members.find((m) => m.user_id === userId);
  const [value, setValue] = useState('');
  const [maqsam, setMaqsam] = useState('');
  useEffect(() => { setValue(saved?.manychat_email ?? ''); }, [saved?.manychat_email]);
  useEffect(() => { setMaqsam(saved?.maqsam_email ?? ''); }, [saved?.maqsam_email]);
  const { email, valid } = normalizeManyChatEmail(value);
  const mq = normalizeManyChatEmail(maqsam);
  const unchanged = (email ?? null) === (saved?.manychat_email ?? null);
  const mqUnchanged = (mq.email ?? null) === (saved?.maqsam_email ?? null);
  return <div className="mt-5 border-t border-sand/50 pt-4 grid gap-2 max-w-md">
    <Messages error={error} notice={notice} />
    <Field label={isAr ? 'بريد ManyChat' : 'ManyChat email'}>
      <input className={inputClass} dir="ltr" type="email" inputMode="email" placeholder="name@example.com" disabled={!canEdit || !data}
        value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={!valid} />
    </Field>
    <p className="text-xs text-charcoal/50">{isAr ? 'البريد الذي يدخل به إلى ManyChat. تُنسب ردوده في ManyChat إليه — السابقة واللاحقة.'
      : 'The email they sign in to ManyChat with. Their ManyChat replies are credited to them — past and future.'}
      {saved?.manychat_email && <> {saved.manychat_user_id ? (isAr ? ' مطابق لمستخدم في ManyChat.' : ' Matched to a ManyChat user.')
        : (isAr ? ' غير موجود بعد في قائمة فريق ManyChat.' : ' Not in ManyChat’s team list yet.')}</>}</p>
    {!valid && <p role="alert" className="text-xs text-red-700">{isAr ? 'أدخل بريداً صحيحاً.' : 'Enter a valid email.'}</p>}
    {canEdit && <div><Button tone="secondary" disabled={busy || !valid || unchanged || !data}
      onClick={() => void save('member_email_save', { user_id: userId, manychat_email: email })}><Mail size={15} />{isAr ? 'حفظ البريد' : 'Save email'}</Button></div>}
    <Field label={isAr ? 'حساب مقسم (بريد الدخول)' : 'Maqsam account (sign-in email)'}>
      <input className={inputClass} dir="ltr" type="email" inputMode="email" placeholder="name@alkhoyool.com" disabled={!canEdit || !data}
        value={maqsam} onChange={(e) => setMaqsam(e.target.value)} aria-invalid={!mq.valid} />
    </Field>
    <p className="text-xs text-charcoal/50">{isAr ? 'مكالماته في مقسم تُنسب إليه وتُربط بمهامه، ويفتح هاتف مقسم في التطبيق بحسابه.'
      : 'Their Maqsam calls are credited to them and linked to their tasks, and the in-app Maqsam phone opens as this agent.'}</p>
    {!mq.valid && <p role="alert" className="text-xs text-red-700">{isAr ? 'أدخل بريداً صحيحاً.' : 'Enter a valid email.'}</p>}
    {canEdit && <div><Button tone="secondary" disabled={busy || !mq.valid || mqUnchanged || !data}
      onClick={() => void save('member_maqsam_save', { user_id: userId, maqsam_email: mq.email })}><Phone size={15} />{isAr ? 'حفظ حساب مقسم' : 'Save Maqsam account'}</Button></div>}
  </div>;
}
