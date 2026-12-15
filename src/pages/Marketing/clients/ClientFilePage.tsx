/**
 * /m/clients/:clientId: one client's file (docs/marketing/clients.md): its identities, accounts, projects with the
 * identity each publishes under, staff and approval paths. Every change goes through a checked database function; a
 * control a person may not use is left out, and one line says the file is view-only.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ChoiceCards, FormRow, TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { MarketingPageHead } from '../MarketingPageHead';
import {
  clientName, identityName, marketingClientsApi, personLabel, refusalCode, refusalText, useMarketingClients,
  type ApprovalStep, type ApprovalSubject, type ClientAccount, type ClientFile, type ClientProject, type MarketingClient,
  type PersonOption, type PublishAs,
} from '@/lib/marketingClients';
import './clients.css';

type Words = [string, string];
const SUBJECTS: [ApprovalSubject, Words][] = [
  ['plan', ['الخطط', 'Plans']], ['content', ['المحتوى', 'Content']], ['publishing', ['النشر', 'Publishing']], ['spend', ['الإنفاق على الإعلانات', 'Ad spend']], ['report', ['تقارير النتائج', 'Results reports']],
];
const PUBLISH: Record<PublishAs, Words> = {
  developer: ['باسم المطوّر', 'As the developer'], agency: ['باسم الوكالة', 'As the agency'], both: ['باسم المطوّر والوكالة', 'As both'],
};
const PLATFORMS: Record<string, string> = {
  meta: 'Meta', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', snapchat: 'Snapchat', google_ads: 'Google Ads', linkedin: 'LinkedIn', x: 'X',
};
const ACCOUNT_KIND: Record<ClientAccount['kind'], Words> = {
  social_connection: ['حساب متصل', 'Connected account'], ad_account: ['حساب إعلانات', 'Ad account'], platform_account: ['حساب نشر', 'Publishing account'],
};

type Dialog =
  | { kind: 'client' }
  | { kind: 'identity'; id?: string }
  | { kind: 'move'; account: ClientAccount }
  | { kind: 'project'; project: ClientProject }
  | { kind: 'staff' }
  | { kind: 'path'; subject: ApprovalSubject };

export function ClientFilePage() {
  const ar = useStandardLanguage() === 'ar';
  const t = useCallback((a: string, e: string) => (ar ? a : e), [ar]);
  const { clientId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { me, load: reloadMe } = useMarketingClients();
  const { run: runUndoable } = useUndoableAction();
  const [file, setFile] = useState<ClientFile | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [actFailure, setActFailure] = useState<{ message: string; attempt: number; retry: () => Promise<void> } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const read = useCallback(async () => {
    setFailed(null);
    try { setFile(await marketingClientsApi.file(clientId)); } catch (e) { console.error('[marketing] client file', e); setFailed(e); }
  }, [clientId]);
  useEffect(() => { setFile(null); void read(); }, [read]);

  const saved = useCallback(async () => { setDialog(null); await Promise.all([read(), reloadMe(true)]); }, [read, reloadMe]);
  const can = me?.can ?? { manage: false, staff: false, publishing: false, approvals: false, client_answer: false };
  const Back = ar ? ArrowRight : ArrowLeft;
  const back = <Link className="standard-button standard-button--secondary standard-icon-button" to={`/m/clients${location.search}`}
    aria-label={t('العملاء', 'Clients')} title={t('العملاء', 'Clients')}><Back size={20} aria-hidden /></Link>;

  if (failed) {
    const code = refusalCode(failed);
    return <div className="mw-page mc-page"><MarketingPageHead title={t('ملف العميل', 'Client file')} back={back} />
      {code === 'mkt_client_denied' || code === 'access_denied'
        ? <NoAccessState message={t('لست مسندًا إلى هذا العميل.', 'You are not assigned to this client.')} />
        : <FailedState message={refusalText(failed, ar, ['تعذّر تحميل ملف العميل.', 'The client file could not be loaded.'])} onRetry={read} />}
    </div>;
  }
  if (!file || !me) return <div className="mw-page mc-page"><MarketingPageHead title={t('ملف العميل', 'Client file')} back={back} /><LoadingShapes variant="record" /></div>;

  const company = me.clients.find((c) => c.is_default) ?? null;
  const identities = file.identities;
  const idName = (id: string | null) => identityName([...identities, ...(company?.identities ?? []), ...file.archived_identities].find((i) => i.id === id), ar);
  const STATUS: Record<MarketingClient['status'], Words> = { active: ['نشط', 'Active'], paused: ['موقوف', 'Paused'], archived: ['مؤرشف', 'Archived'] };
  const readOnly = !can.manage && !can.staff && !can.publishing && !can.approvals;
  const arrow = ar ? ' ← ' : ' → ';

  /** Runs a one-click change; a refusal shows the shared failure banner with a retry. */
  async function act(work: () => Promise<unknown>) {
    const attempt = async () => { await work(); setActFailure(null); await saved(); };
    try { await attempt(); } catch (e) {
      setActFailure((f) => ({ message: refusalText(e, ar, ['لم يُحفظ التغيير، والملف كما كان.', 'The change was not saved; the file is as it was.']), attempt: (f?.attempt ?? 0) + 1, retry: attempt }));
    }
  }
  const archive = (id: string, name: string) => act(() => runUndoable({
    action: async () => { await marketingClientsApi.saveIdentity({ id, archived: true }); },
    undo: async () => { await marketingClientsApi.saveIdentity({ id, archived: false }); await saved(); },
    message: t(`أُرشفت هوية «${name}»`, `Archived “${name}”`),
  }));
  const unassign = (s: ClientFile['staff'][number]) => act(() => runUndoable({
    action: async () => { await marketingClientsApi.saveStaff({ client_id: file.id, user_id: s.user_id, remove: true }); },
    undo: async () => { await marketingClientsApi.saveStaff({ client_id: file.id, user_id: s.user_id, duty: s.duty ?? '' }); await saved(); },
    message: t(`لم يعد ${personLabel(s, ar)} من فريق العميل`, `${personLabel(s, ar)} is no longer on the client team`),
  }));
  const restore = (id: string) => act(() => marketingClientsApi.saveIdentity({ id, archived: false }));

  const identitiesSection = (
    <section className="mc-section" aria-labelledby="mc-identities">
      <div className="mc-section__head">
        <h2 id="mc-identities">{t('الهويات', 'Identities')}</h2>
        {can.manage && <Button tone="secondary" onClick={() => setDialog({ kind: 'identity' })}>{t('إضافة هوية', 'Add identity')}</Button>}
      </div>
      <ul className="mc-list">
        {identities.map((i) => (
          <li key={i.id} className="mc-row mc-row--static">
            <span className="mc-row__main">
              <span className="mc-row__title">{identityName(i, ar)}</span>
              <span className="mc-row__sub">
                {i.is_main ? t('الهوية الرئيسية', 'Main identity') : i.kind === 'project' ? t('هوية مشروع', 'Project identity') : t('هوية', 'Identity')}
                {i.website ? <> · <bdi>{i.website}</bdi></> : null}
              </span>
            </span>
            {i.uses_company_brand
              ? <Link className="standard-button standard-button--quiet" to={`/m/studio/brand${location.search}`}>{t('تعديلها في «الهوية»', 'Edit in Brand')}</Link>
              : can.manage && <ActionsMenu compact label={t('خيارات الهوية', 'Identity options')} items={[
                { key: 'edit', label: t('تعديل', 'Edit'), onClick: () => setDialog({ kind: 'identity', id: i.id }) },
                ...(!i.is_main ? [
                  { key: 'main', label: t('اجعلها الرئيسية', 'Make main'), onClick: () => { void act(() => marketingClientsApi.saveIdentity({ id: i.id, is_main: true })); },
                    disabledReason: file.is_default ? t('الهوية الرئيسية للشركة هي هويتها في «الهوية».', 'The company’s main identity is its brand.') : undefined },
                  { key: 'archive', label: t('أرشفة', 'Archive'), onClick: () => { void archive(i.id, identityName(i, ar)); } },
                ] : []),
              ]} />}
          </li>
        ))}
      </ul>
      {file.archived_identities.length > 0 && (
        <div className="mc-archived">
          <Button tone="quiet" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
            {t(`الهويات المؤرشفة (${file.archived_identities.length})`, `Archived identities (${file.archived_identities.length})`)}
          </Button>
          {showArchived && (
            <ul className="mc-list">
              {file.archived_identities.map((i) => (
                <li key={i.id} className="mc-row mc-row--static">
                  <span className="mc-row__main"><span className="mc-row__title">{identityName(i, ar)}</span></span>
                  {can.manage && <Button tone="quiet" onClick={() => { void restore(i.id); }}>{t('إعادة', 'Restore')}</Button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );

  const accountsSection = (
    <section className="mc-section" aria-labelledby="mc-accounts">
      <div className="mc-section__head"><h2 id="mc-accounts">{t('الحسابات', 'Accounts')}</h2></div>
      {file.accounts.length === 0
        ? <EmptyLine message={t('لا حسابات لهذا العميل بعد.', 'No accounts for this client yet.')}
          action={{ label: t('ربط حساب', 'Connect an account'), onClick: () => navigate(`/m/connections${location.search}`) }} />
        : <ul className="mc-list">
          {file.accounts.map((a) => (
            <li key={`${a.kind}-${a.id}`} className="mc-row mc-row--static">
              <span className="mc-row__main">
                <span className="mc-row__title"><bdi>{a.name || PLATFORMS[a.platform] || a.platform}</bdi></span>
                <span className="mc-row__sub">{PLATFORMS[a.platform] ?? a.platform} · {t(...ACCOUNT_KIND[a.kind])} · {idName(a.identity_id)}</span>
              </span>
              {can.manage && <Button tone="quiet" onClick={() => setDialog({ kind: 'move', account: a })}>{t('نقل', 'Move')}</Button>}
            </li>
          ))}
        </ul>}
    </section>
  );

  const projectsSection = (
    <section className="mc-section" aria-labelledby="mc-projects">
      <div className="mc-section__head"><h2 id="mc-projects">{t('المشاريع', 'Projects')}</h2></div>
      {file.projects.length === 0
        ? <EmptyLine message={t('لا مشاريع لهذا العميل. يُنقل المشروع إليه من ملف الشركة نفسها.', 'No projects for this client. Move a project to it from the company’s own file.')}
          action={company && company.id !== file.id && can.publishing ? { label: t('فتح ملف الشركة', 'Open the company’s file'), onClick: () => navigate(`/m/clients/${company.id}${location.search}`) } : undefined} />
        : <ul className="mc-list">
          {file.projects.map((p) => (
            <li key={p.project_id} className="mc-row mc-row--static">
              <span className="mc-row__main">
                <span className="mc-row__title">{p.name || t('مشروع بلا اسم', 'Unnamed project')}</span>
                <span className="mc-row__sub">
                  {t(...PUBLISH[p.publish_as])}: {p.publish_as === 'agency' ? idName(p.agency_identity_id) : p.publish_as === 'both' ? (ar ? `${idName(p.developer_identity_id)} و${idName(p.agency_identity_id)}` : `${idName(p.developer_identity_id)} & ${idName(p.agency_identity_id)}`) : idName(p.developer_identity_id)}
                  {' · '}{t(`المنشورات ${p.posts} · الحملات ${p.campaigns}`, `Posts ${p.posts} · Campaigns ${p.campaigns}`)}
                </span>
              </span>
              {can.publishing && <Button tone="quiet" onClick={() => setDialog({ kind: 'project', project: p })}>{t('تغيير', 'Change')}</Button>}
            </li>
          ))}
        </ul>}
    </section>
  );

  const staffSection = (
    <section className="mc-section" aria-labelledby="mc-staff">
      <div className="mc-section__head">
        <h2 id="mc-staff">{t('فريق العميل', 'Client team')}</h2>
        {can.staff && <Button tone="secondary" onClick={() => setDialog({ kind: 'staff' })}>{t('إسناد موظف', 'Assign someone')}</Button>}
      </div>
      {file.staff.length === 0
        ? <EmptyLine message={t('لا أحد في فريق هذا العميل، فلن يراه من يرى عملاءه فقط.', 'Nobody is on this client’s team, so people who see only their own clients will not see it.')} />
        : <ul className="mc-list">
          {file.staff.map((s) => (
            <li key={s.user_id} className="mc-row mc-row--static">
              <span className="mc-row__main">
                <span className="mc-row__title">{personLabel(s, ar)}</span>
                {s.duty && <span className="mc-row__sub">{s.duty}</span>}
              </span>
              {can.staff && <Button tone="quiet" onClick={() => { void unassign(s); }}>{t('إخراج من الفريق', 'Remove from team')}</Button>}
            </li>
          ))}
        </ul>}
    </section>
  );

  const approvalsSection = (
    <section className="mc-section" aria-labelledby="mc-approvals">
      <div className="mc-section__head"><h2 id="mc-approvals">{t('مسارات الاعتماد', 'Approval paths')}</h2></div>
      <ul className="mc-list">
        {SUBJECTS.map(([subject, words]) => {
          const steps = file.approval_paths[subject] ?? [];
          return (
            <li key={subject} className="mc-row mc-row--static">
              <span className="mc-row__main">
                <span className="mc-row__title">{t(...words)}</span>
                <span className="mc-row__sub">{steps.length === 0 ? t('بلا اعتماد إضافي', 'No extra approval') : steps.map((s) => <StepName key={JSON.stringify(s)} step={s} />).reduce<ReactNode[]>((all, n, i) => (i ? [...all, arrow, n] : [n]), [])}</span>
              </span>
              {can.approvals && <Button tone="quiet" onClick={() => setDialog({ kind: 'path', subject })}>{t('تعديل', 'Edit')}</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className="mw-page mc-page">
      <MarketingPageHead title={clientName(file, ar)} back={back} kind={t('عميل', 'Client')}
        tags={file.is_default ? [{ key: 'self', label: t('الشركة نفسها', 'The company itself') }] : file.status !== 'active' ? [{ key: 's', label: t(...STATUS[file.status]) }] : undefined}
        menu={file.is_default || !can.manage ? undefined : [{ key: 'edit', label: t('تعديل العميل', 'Edit client'), onClick: () => setDialog({ kind: 'client' }) }]} />

      <KeyFigures label={t('أعمال العميل', 'Client work')} items={[
        { key: 'plans', label: t('الخطط', 'Plans'), value: file.work.plans },
        { key: 'campaigns', label: t('الحملات', 'Campaigns'), value: file.work.campaigns },
        { key: 'posts', label: t('المنشورات', 'Posts'), value: file.work.posts },
        { key: 'styles', label: t('الأساليب', 'Styles'), value: file.styles.writing + file.styles.design + file.styles.brochure,
          hint: t(`كتابة ${file.styles.writing} · تصميم ${file.styles.design} · بروشور ${file.styles.brochure}`, `Writing ${file.styles.writing} · Design ${file.styles.design} · Brochure ${file.styles.brochure}`) },
      ]} />

      {readOnly && <p className="mc-note">{t('تطّلع على الملف فقط، والتعديل يحتاج صلاحية «إدارة العملاء».', 'You can view this file only; changing it needs the Manage clients permission.')}</p>}
      {me.scope !== 'all' && (
        <p className="mc-note">{t('ترى العملاء المسندين إليك' + (me.scope === 'team' ? ' وإلى فريقك' : '') + ' فقط، ولا ترى أعمال الشركة نفسها إلا إذا أُسندت إليها.',
          'You see only the clients assigned to you' + (me.scope === 'team' ? ' or your team' : '') + '; the company’s own work shows only if you are assigned to it.')}</p>
      )}
      {actFailure && <FailureBanner message={actFailure.message} attempt={actFailure.attempt} onRetry={actFailure.retry} onClose={() => setActFailure(null)} />}

      <div className="mc-columns">
        <div className="mc-column mc-column--main">{projectsSection}{approvalsSection}</div>
        <div className="mc-column mc-column--side">{identitiesSection}{accountsSection}{staffSection}</div>
      </div>

      {dialog?.kind === 'client' && <ClientDialog file={file} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'identity' && <IdentityDialog clientId={file.id} identity={identities.find((i) => i.id === dialog.id) ?? null} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'move' && <MoveDialog account={dialog.account} clients={me.clients} from={file.id} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'project' && <ProjectDialog project={dialog.project} file={file} company={company} clients={me.clients} canMoveClient={can.manage} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'staff' && <StaffDialog clientId={file.id} taken={file.staff.map((s) => s.user_id)} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'path' && <PathDialog clientId={file.id} subject={dialog.subject} steps={file.approval_paths[dialog.subject] ?? []} staff={file.staff} onClose={() => setDialog(null)} onSaved={saved} />}
    </div>
  );
}

function StepName({ step }: { step: ApprovalStep }) {
  const ar = useStandardLanguage() === 'ar';
  const names = useNames();
  if (step.who === 'client') return <span>{step.label || (ar ? 'العميل' : 'The client')}</span>;
  if (step.who === 'role') return <span>{names.role(step.role_id)}</span>;
  return <span>{names.person(step.user_id)}</span>;
}

/** Role and people names for approval steps, read once. */
type Names = { roles: Map<string, { name_ar: string | null; name_en: string | null }>; people: Map<string, PersonOption> };
// One read of the roles and people for every reader on the page, so a retry in the path dialog also renames the steps
// listed on the file. A failed read is never kept; `failures` counts them so each new one is announced (FailureBanner D7).
let namesStore: { names: Names | null; failed: boolean; failures: number } = { names: null, failed: false, failures: 0 };
let namesLoading: Promise<void> | null = null;
const namesListeners = new Set<() => void>();
const namesSet = (next: typeof namesStore) => { namesStore = next; namesListeners.forEach((l) => l()); };
function loadNames(): Promise<void> {
  if (namesStore.names) return Promise.resolve();
  namesLoading ??= Promise.all([marketingClientsApi.roles(), marketingClientsApi.staffCandidates()])
    .then(([roles, people]) => {
      namesSet({ names: { roles: new Map(roles.map((r) => [r.id, r])), people: new Map(people.map((p) => [p.user_id, p])) }, failed: false, failures: namesStore.failures });
    }, (e) => {
      // A failed retry keeps the same count, so the banner itself says the retry failed and keeps the focus on Retry.
      namesSet({ names: null, failed: true, failures: namesStore.failed ? namesStore.failures : namesStore.failures + 1 }); throw e;
    })
    .finally(() => { namesLoading = null; });
  return namesLoading;
}
function useNames() {
  const ar = useStandardLanguage() === 'ar';
  const store = useSyncExternalStore((l) => { namesListeners.add(l); return () => { namesListeners.delete(l); }; }, () => namesStore);
  // Each new reader tries again after a failure, so a view-only file page never keeps the general words for good.
  useEffect(() => { if (!namesStore.names && !namesLoading) loadNames().catch(() => {}); }, []);
  const { names } = store;
  return {
    role: (id: string) => { const r = names?.roles.get(id); return r ? personLabel(r, ar) : (ar ? 'دور' : 'A role'); },
    person: (id: string) => { const p = names?.people.get(id); return p ? personLabel(p, ar) : (ar ? 'شخص' : 'A person'); },
    roles: names ? [...names.roles.entries()].map(([id, r]) => ({ value: id, label: personLabel(r, ar) })) : [],
    people: names ? [...names.people.values()].map((p) => ({ value: p.user_id, label: personLabel(p, ar) })) : [],
    loading: !names && !store.failed,
    failed: store.failed,
    failures: store.failures,
    // Resolves once loaded, rejects when the retry fails too, so the banner can say so.
    // The failure stays until a read succeeds, so the banner keeps its Retry (and the focus on it) while it runs and can say a retry failed.
    retry: () => loadNames(),
  };
}

function useSave(onSaved: () => Promise<void>) {
  const ar = useStandardLanguage() === 'ar';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); await onSaved(); } catch (e) { setError(refusalText(e, ar, ['تعذّر الحفظ. حاول مرة أخرى.', 'Could not save. Try again.'])); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

function DialogError({ error }: { error: string }) {
  return error ? <p className="mc-error" role="alert">{error}</p> : null;
}

function ClientDialog({ file, onClose, onSaved }: { file: ClientFile; onClose: () => void; onSaved: () => Promise<void> }) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const [nameAr, setNameAr] = useState(file.name_ar ?? '');
  const [nameEn, setNameEn] = useState(file.name_en ?? '');
  const [status, setStatus] = useState<string>(file.status);
  const [note, setNote] = useState(file.note ?? '');
  const { busy, error, run } = useSave(onSaved);
  return (
    <Overlay open onClose={onClose} title={t('تعديل العميل', 'Edit client')}
      primary={{ label: t('حفظ', 'Save'), busy, onClick: () => run(() => marketingClientsApi.saveClient({ id: file.id, name_ar: nameAr, name_en: nameEn, status, note })) }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      <FormRow>
        <TextField label={t('الاسم بالعربية', 'Name in Arabic')} value={nameAr} onChange={setNameAr} dir="rtl" />
        <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={nameEn} onChange={setNameEn} dir="ltr" optional />
      </FormRow>
      <SelectField label={t('الحالة', 'Status')} value={status} onChange={setStatus}
        options={[{ value: 'active', label: t('نشط', 'Active') }, { value: 'paused', label: t('موقوف', 'Paused') }, { value: 'archived', label: t('مؤرشف', 'Archived') }]} />
      <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} textarea rows={3} optional />
      <DialogError error={error} />
    </Overlay>
  );
}

function IdentityDialog({ clientId, identity, onClose, onSaved }: { clientId: string; identity: ClientFile['identities'][number] | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const [nameAr, setNameAr] = useState(identity?.name_ar ?? '');
  const [nameEn, setNameEn] = useState(identity?.name_en ?? '');
  const [kind, setKind] = useState<string>(identity?.kind ?? 'company');
  const [website, setWebsite] = useState(identity?.website ?? '');
  const { busy, error, run } = useSave(onSaved);
  return (
    <Overlay open onClose={onClose} title={identity ? t('تعديل الهوية', 'Edit identity') : t('هوية جديدة', 'New identity')}
      primary={{ label: t('حفظ', 'Save'), busy, onClick: () => run(() => marketingClientsApi.saveIdentity({ ...(identity ? { id: identity.id } : { client_id: clientId }), name_ar: nameAr, name_en: nameEn, kind, website })) }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      <FormRow>
        <TextField label={t('الاسم بالعربية', 'Name in Arabic')} value={nameAr} onChange={setNameAr} dir="rtl" />
        <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={nameEn} onChange={setNameEn} dir="ltr" optional />
      </FormRow>
      <ChoiceCards label={t('نوع الهوية', 'Kind')} value={kind} onChange={setKind} options={[
        { value: 'company', label: t('هوية الجهة', 'Company identity'), description: t('اسم العميل وشعاره', 'The client’s own name and logo') },
        { value: 'project', label: t('هوية مشروع', 'Project identity'), description: t('هوية خاصة بمشروع واحد', 'Made for one project') },
      ]} />
      <TextField label={t('الموقع الإلكتروني', 'Website')} value={website} onChange={setWebsite} type="url" dir="ltr" optional />
      <DialogError error={error} />
    </Overlay>
  );
}

function MoveDialog({ account, clients, from, onClose, onSaved }: { account: ClientAccount; clients: MarketingClient[]; from: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const others = clients.filter((c) => c.status !== 'archived');
  const [to, setTo] = useState(from);
  const target = others.find((c) => c.id === to);
  const [identity, setIdentity] = useState(account.identity_id);
  useEffect(() => { if (target && !target.identities.some((i) => i.id === identity)) setIdentity(target.identities.find((i) => i.is_main)?.id ?? ''); }, [target, identity]);
  const { busy, error, run } = useSave(onSaved);
  return (
    <Overlay open onClose={onClose} title={t('نقل الحساب', 'Move account')}
      primary={{ label: t('نقل', 'Move'), busy, onClick: () => run(() => marketingClientsApi.move({ kind: account.kind, id: account.id, client_id: to, identity_id: identity })),
        disabledReason: to === from && identity === account.identity_id ? t('اختر عميلًا أو هوية أخرى.', 'Choose another client or identity.') : undefined }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      <SearchPicker label={t('العميل', 'Client')} noRecent value={to} onChange={setTo} options={others.map((c) => ({ value: c.id, label: clientName(c, ar) }))} />
      <SelectField label={t('الهوية', 'Identity')} value={identity} onChange={setIdentity} options={(target?.identities ?? []).map((i) => ({ value: i.id, label: identityName(i, ar) }))} />
      <p className="mc-note">{t('لا يُنقل حساب استُخدم في أعمال عميله الحالي.', 'An account already used in its current client’s work stays where it is.')}</p>
      <DialogError error={error} />
    </Overlay>
  );
}

function ProjectDialog({ project, file, company, clients, canMoveClient, onClose, onSaved }: {
  project: ClientProject; file: ClientFile; company: MarketingClient | null; clients: MarketingClient[]; canMoveClient: boolean; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const [clientId, setClientId] = useState(file.id);
  const owner = clients.find((c) => c.id === clientId) ?? file;
  const [publishAs, setPublishAs] = useState<string>(project.publish_as);
  const [developer, setDeveloper] = useState(project.developer_identity_id);
  const [agency, setAgency] = useState(project.agency_identity_id ?? company?.identities.find((i) => i.is_main)?.id ?? '');
  useEffect(() => { if (!owner.identities.some((i) => i.id === developer)) setDeveloper(owner.identities.find((i) => i.is_main)?.id ?? ''); }, [owner, developer]);
  const { busy, error, run } = useSave(onSaved);
  return (
    <Overlay open onClose={onClose} title={project.name || t('المشروع', 'Project')}
      primary={{ label: t('حفظ', 'Save'), busy, onClick: () => run(() => marketingClientsApi.saveProject({
        project_id: project.project_id, client_id: clientId, publish_as: publishAs as PublishAs, developer_identity_id: developer,
        agency_identity_id: publishAs === 'developer' ? null : agency })) }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      {canMoveClient && clients.length > 1 && (
        <SearchPicker label={t('عميل المشروع', 'Project’s client')} noRecent value={clientId} onChange={setClientId}
          options={clients.filter((c) => c.status !== 'archived').map((c) => ({ value: c.id, label: clientName(c, ar) }))} />
      )}
      <ChoiceCards label={t('يُنشر المشروع', 'The project publishes')} value={publishAs} onChange={setPublishAs} options={[
        { value: 'developer', label: t(...PUBLISH.developer), description: t('على حسابات هوية المطوّر', 'On the developer identity’s accounts') },
        { value: 'agency', label: t(...PUBLISH.agency), description: t('على حسابات هوية الوكالة فقط', 'On the agency identity’s accounts only') },
        { value: 'both', label: t(...PUBLISH.both), description: t('على حسابات الهويتين', 'On both identities’ accounts') },
      ]} />
      {publishAs !== 'agency' && (
        <SelectField label={t('هوية المطوّر', 'Developer identity')} value={developer} onChange={setDeveloper}
          options={owner.identities.map((i) => ({ value: i.id, label: identityName(i, ar) }))} />
      )}
      {publishAs !== 'developer' && (
        <SelectField label={t('هوية الوكالة', 'Agency identity')} value={agency} onChange={setAgency}
          options={(company?.identities ?? []).map((i) => ({ value: i.id, label: identityName(i, ar) }))} />
      )}
      <DialogError error={error} />
    </Overlay>
  );
}

function StaffDialog({ clientId, taken, onClose, onSaved }: { clientId: string; taken: string[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const [people, setPeople] = useState<PersonOption[] | null>(null);
  const [person, setPerson] = useState('');
  const [duty, setDuty] = useState('');
  useEffect(() => { marketingClientsApi.staffCandidates().then(setPeople).catch(() => setPeople([])); }, []);
  const options = useMemo(() => (people ?? []).filter((p) => !taken.includes(p.user_id)).map((p) => ({ value: p.user_id, label: personLabel(p, ar) })), [people, taken, ar]);
  const { busy, error, run } = useSave(onSaved);
  return (
    <Overlay open onClose={onClose} title={t('إسناد موظف', 'Assign someone')}
      primary={{ label: t('إسناد', 'Assign'), busy, onClick: () => run(() => marketingClientsApi.saveStaff({ client_id: clientId, user_id: person, duty })),
        disabledReason: person ? undefined : t('اختر الموظف.', 'Choose the person.') }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      <SearchPicker label={t('الموظف', 'Person')} recentKey="mkt-client-staff" value={person} onChange={setPerson} options={options}
        placeholder={people === null ? t('جارٍ التحميل…', 'Loading…') : t('اختر', 'Choose')} disabled={people === null} />
      <TextField label={t('مهمته مع العميل', 'Role with this client')} value={duty} onChange={setDuty} placeholder={t('مثل: مسؤول الحساب', 'For example: account lead')} optional />
      <p className="mc-note">{t('الإسناد يحدد العملاء الذين يراهم، والصلاحيات تبقى من أدواره.', 'Assigning decides which clients they see; what they may do still comes from their roles.')}</p>
      <DialogError error={error} />
    </Overlay>
  );
}

function PathDialog({ clientId, subject, steps: given, staff, onClose, onSaved }: {
  clientId: string; subject: ApprovalSubject; steps: ApprovalStep[]; staff: ClientFile['staff']; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const names = useNames();
  const [steps, setSteps] = useState<ApprovalStep[]>(given);
  const { busy, error, run } = useSave(onSaved);
  const title = SUBJECTS.find(([s]) => s === subject)?.[1] ?? ['', ''];
  const empty = steps.findIndex((s) => (s.who === 'person' && !s.user_id) || (s.who === 'role' && !s.role_id));
  const missing = empty < 0 ? undefined
    : names.failed ? t('تعذّر تحميل الأدوار والأشخاص.', 'The roles and people could not be loaded.')
      : names.loading ? t('جارٍ تحميل الأدوار والأشخاص…', 'Loading the roles and people…')
        : t(`اختر من يعتمد في الخطوة ${empty + 1}.`, `Choose who approves in step ${empty + 1}.`);
  // A role step added before the roles arrived takes the first role once they do.
  const firstRole = names.roles[0]?.value ?? '';
  useEffect(() => {
    if (firstRole) setSteps((all) => (all.some((s) => s.who === 'role' && !s.role_id) ? all.map((s) => (s.who === 'role' && !s.role_id ? { who: 'role', role_id: firstRole } : s)) : all));
  }, [firstRole]);
  const set = (i: number, step: ApprovalStep) => setSteps((all) => all.map((s, n) => (n === i ? step : s)));
  return (
    <Overlay open onClose={onClose} title={t(`اعتماد ${title[0]}`, `${title[1]} approval`)}
      primary={{ label: t('حفظ', 'Save'), busy, onClick: () => run(() => marketingClientsApi.saveApprovalPath(clientId, subject, steps)), disabledReason: missing }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}>
      {/* In place, with no close: while the names are missing, retrying is the only way forward (S3). */}
      {names.failed && (
        <FailureBanner placement="in-place" message={t('تعذّر تحميل الأدوار والأشخاص. خطواتك ما زالت هنا.', 'The roles and people could not be loaded. Your steps are still here.')}
          attempt={names.failures} onRetry={names.retry} />
      )}
      {steps.length === 0 && <p className="mc-note">{t('بلا خطوات: لا يُطلب اعتماد غير ما في سير عمل التسويق.', 'No steps: nothing is asked beyond Marketing’s own workflow.')}</p>}
      <ol className="mc-steps">
        {steps.map((step, i) => (
          <li key={i} className="mc-step">
            <span className="mc-step__no">{i + 1}</span>
            <div className="mc-step__fields">
              <ChoiceCards label={t('من يعتمد', 'Who approves')} value={step.who} onChange={(who) =>
                set(i, who === 'role' ? { who: 'role', role_id: names.roles[0]?.value ?? '' } : who === 'person' ? { who: 'person', user_id: '' } : { who: 'client', label: '' })} options={[
                { value: 'role', label: t('دور', 'A role') }, { value: 'person', label: t('شخص', 'A person') }, { value: 'client', label: t('العميل', 'The client') },
              ]} />
              {step.who === 'role' && <SelectField label={t('الدور', 'Role')} value={step.role_id} onChange={(id) => set(i, { who: 'role', role_id: id })} options={names.roles}
                disabled={names.loading || names.failed} />}
              {step.who === 'role' && names.loading && <p className="mc-note">{t('جارٍ تحميل الأدوار…', 'Loading the roles…')}</p>}
              {step.who === 'person' && <SearchPicker label={t('الشخص', 'Person')} noRecent value={step.user_id} onChange={(id) => set(i, { who: 'person', user_id: id })} options={names.people}
                disabled={names.loading || names.failed} placeholder={names.loading ? t('جارٍ التحميل…', 'Loading…') : undefined} />}
              {step.who === 'client' && <TextField label={t('من لدى العميل', 'Who at the client')} value={step.label ?? ''} onChange={(label) => set(i, { who: 'client', label })}
                placeholder={t('مثل: مدير التسويق لدى العميل', 'For example: the client’s marketing manager')} optional
                hint={staff.length === 0 ? t('يُسجَّل رد العميل بواسطة من أُسند إليه، فأسند أحدًا أولًا.', 'The client’s answer is recorded by someone assigned to it, so assign someone first.') : undefined} />}
            </div>
            <Button tone="quiet" onClick={() => setSteps((all) => all.filter((_, n) => n !== i))}>{t('حذف', 'Remove')}</Button>
          </li>
        ))}
      </ol>
      <Button tone="secondary" onClick={() => setSteps((all) => [...all, { who: 'role', role_id: names.roles[0]?.value ?? '' }])}
        disabledReason={steps.length >= 8 ? t('ثماني خطوات على الأكثر.', 'Up to eight steps.') : undefined}>{t('إضافة خطوة', 'Add step')}</Button>
      <DialogError error={error} />
    </Overlay>
  );
}
