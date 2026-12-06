import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { v4 as uuid } from 'uuid';
import { Check, Copy, Plus, Send, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { loadWorkspaceConfig } from '@/lib/access/client';
import { scopeRank, type WorkspaceConfig } from '@/lib/access/types';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { inviteSetupMember, setupInvitationMissing, setupInvitationStarted, type SetupInvitationDraft, type SetupInvitationResult } from '@/lib/setup/invitations';
import type { SetupStatusItem } from '@/lib/setup/items';
import { useAppStore } from '@/stores/appStore';
import ChoicePicker from './ChoicePicker';
import { SetupError, SetupField, SetupStateChip, setupPanelClass } from './ui';

const emptyRow = (): SetupInvitationDraft => ({ id: uuid(), name: '', email: '', workspaceId: '', roleId: '' });
function InvitationChoice(props: ComponentProps<typeof ChoicePicker>) {
  return <div>{props.choices.length <= 7 && <span className="mb-2 block text-base font-medium text-(--standard-earth)">{props.label}</span>}<ChoicePicker {...props} /></div>;
}


function InviteEditor({ item, onSaved, inviteMember = inviteSetupMember, loadConfig = loadWorkspaceConfig }: {
  item: SetupStatusItem;
  onSaved: () => Promise<void>;
  inviteMember?: (draft: SetupInvitationDraft) => Promise<SetupInvitationResult>;
  loadConfig?: (workspaceId: string) => Promise<WorkspaceConfig>;
}) {
  const undo = useOptionalUndo();
  const authUid = useAppStore((state) => state.authUid), draftKey = draftStorageKey(authUid, 'setup-team-entries');
  const mounted = useRef(true), operation = useRef(false);
  const currentActor = () => mounted.current && useAppStore.getState().authUid === authUid;
  const retryAction = useRef<(() => Promise<boolean>) | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isAr = useAppStore((state) => state.language) === 'ar';
  const t = (ar: string, en: string) => isAr ? ar : en;
  const me = useAccessStore((state) => state.me);
  const canInvite = useHas('technical', 'users.invite');
  const [rows, setRows] = useState<SetupInvitationDraft[]>(() => {
    const stored = authUid ? readDraft<unknown>(draftKey, null)?.value : null;
    const valid = Array.isArray(stored) ? stored.flatMap((entry) => entry && typeof entry === 'object' && ['id', 'name', 'email', 'workspaceId', 'roleId'].every((key) => typeof entry[key] === 'string') ? [{ id: entry.id, name: entry.name, email: entry.email, workspaceId: entry.workspaceId, roleId: entry.roleId }] : []) : [];
    return valid.length ? valid : [emptyRow()];
  });
  const [configs, setConfigs] = useState<Record<string, WorkspaceConfig>>({});
  const [results, setResults] = useState<Record<string, SetupInvitationResult>>({});
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [roleFailure, setRoleFailure] = useState('');
  const pendingConfig = useRef(new Set<string>()), failedConfig = useRef(new Set<string>());
  const rowsRef = useRef(rows), resultsRef = useRef(results); rowsRef.current = rows; resultsRef.current = results;
  useEffect(() => { if (!authUid || !canInvite) return; const pending = rows.filter((row) => !results[row.id] || results[row.id]?.status === 'error'); if (pending.length) writeDraft(draftKey, pending, null); else removeDraft(draftKey); }, [authUid, draftKey, rows, results, canInvite]);
  useEffect(() => { if (!copied) return; const timer = window.setTimeout(() => setCopied(''), 2000); return () => window.clearTimeout(timer); }, [copied]);
  const workspaces = useMemo(() => (me?.workspaces ?? []).filter((workspace) => me?.kinds.some((kind) => kind.kind === workspace.kind)), [me]);


  const patch = (id: string, change: Partial<SetupInvitationDraft>) => {
    if (results[id] && results[id].status !== 'error') return;
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...change } : row));
    setResults((current) => { const next = { ...current }; delete next[id]; return next; });
  };
  const readRoles = async (workspaceId: string) => {
    if (!workspaceId || pendingConfig.current.has(workspaceId) || !workspaces.some((workspace) => workspace.id === workspaceId)) return false;
    pendingConfig.current.add(workspaceId);
    try { const config = await loadConfig(workspaceId); if (!currentActor()) return false; failedConfig.current.delete(workspaceId); setConfigs((current) => ({ ...current, [workspaceId]: config })); setRoleFailure((current) => current === workspaceId ? '' : current); return true; }
    catch { failedConfig.current.add(workspaceId); if (currentActor()) setRoleFailure(workspaceId); return false; }
    finally { pendingConfig.current.delete(workspaceId); }
  };
  useEffect(() => { if (canInvite) for (const row of rows) if (row.workspaceId && !configs[row.workspaceId] && !failedConfig.current.has(row.workspaceId)) void readRoles(row.workspaceId); }, [canInvite, rows, configs, roleFailure, workspaces]);
  const chooseWorkspace = async (row: SetupInvitationDraft, workspaceId: string) => {
    if (row.workspaceId !== workspaceId) patch(row.id, { workspaceId, roleId: '' });
    if (!configs[workspaceId]) await readRoles(workspaceId);
  };
  const resultWords = (result: SetupInvitationResult) => {
    if (result.status === 'emailed') return t('أُرسلت الدعوة بالبريد.', 'Invitation emailed.');
    if (result.status === 'link') return t('أُنشئت الدعوة. انسخ الرابط وأرسله للشخص.', 'Invitation created. Copy the link and send it to the person.');
    if (result.status === 'member_added') return t('أُضيفت العضوية للشخص الموجود. لم تُرسل دعوة جديدة.', 'Membership was added for the existing person. No new invitation was sent.');
    if (result.error === 'missing_name') return t('لم تُرسل: أدخل الاسم.', 'Not sent: enter the name.');
    if (result.error === 'missing_email') return t('لم تُرسل: أدخل البريد الإلكتروني.', 'Not sent: enter the email.');
    if (result.error === 'missing_workspace') return t('لم تُرسل: اختر مساحة العمل.', 'Not sent: choose the workspace.');
    if (result.error === 'missing_role') return t('لم تُرسل: اختر الدور.', 'Not sent: choose the role.');
    if (result.error === 'missing_profile') return t('لم تُرسل: يلزم إعداد صلاحيات الأشخاص العاديين. راجع الفريق والصلاحيات.', 'Not sent: ordinary people permissions must be configured. Review Team & Access.');
    if (result.error === 'member_inactive') return t('لم تُرسل: هذا الشخص موقوف. أعد تنشيطه من الفريق والصلاحيات أولاً.', 'Not sent: this person is deactivated. Reactivate them in Team & Access first.');
    if (result.error === 'member_removed') return t('لم تُرسل: أُزيل هذا الشخص من مساحة العمل. راجع الفريق والصلاحيات بدلاً من إعادة تنشيطه هنا.', 'Not sent: this person was removed from the workspace. Review Team & Access instead of reactivating them here.');
    return t('لم تكتمل الدعوة. قد يكون الشخص والدور محفوظين؛ راجع الفريق ثم أعد المحاولة.', 'The invitation was not completed. The person and role may be saved; review the team before retrying.');
  };
  const inviteAll = async () => {
    if (operation.current || !currentActor()) return false;
    operation.current = true; setBusy(true); setAttempt((value) => value + 1);
    const nextResults = { ...resultsRef.current };
    try {
      for (const row of rowsRef.current) {
        if (!currentActor()) return false;
        const previous = nextResults[row.id];
        if (previous && previous.status !== 'error') continue;
        if (!setupInvitationStarted(row)) continue;
        const missing = setupInvitationMissing(row);
        const result = missing ? { status: 'error' as const, error: missing } : await inviteMember(row);
        if (!currentActor()) return false;
        nextResults[row.id] = result; resultsRef.current = nextResults;
        setResults((current) => ({ ...current, [row.id]: result }));
      }
      try { await onSaved(); } catch { if (currentActor()) { setError(t('حُفظت نتائج الدعوات، لكن لم يُقرأ تقدم الإعداد. أعد تحميل التقدم.', 'Invitation results were saved, but setup progress could not be read. Refresh progress.')); retryAction.current = async () => { try { await onSaved(); setError(''); return true; } catch { return false; } }; } return false; }
      if (currentActor()) { setError(''); retryAction.current = null; } return true;
    } catch { if (currentActor()) { setError(t('توقفت الدعوات. راجع نتيجة كل صف ثم أعد المحاولة للصفوف الناقصة.', 'Invitations stopped. Review each row’s result, then retry the missing rows.')); retryAction.current = inviteAll; } return false; }
    finally { operation.current = false; if (currentActor()) setBusy(false); }
  };
  const complete = rows.some((row) => {
    const result = results[row.id];
    return setupInvitationStarted(row) && !setupInvitationMissing(row) && (!result || result.status === 'error');
  });
  const needsMemberPermission = rows.some((row) => {
    const config = row.workspaceId ? configs[row.workspaceId] : undefined;
    return Boolean(config && !config.is_owner && scopeRank(config.my_permissions['workspace.members.manage'] ?? 'none') === 0);
  });
  const unfinished = rows.filter((row) => !results[row.id] || results[row.id]?.status === 'error');
  const rolesPending = unfinished.some((row) => row.workspaceId && (!configs[row.workspaceId] || !workspaces.some((workspace) => workspace.id === row.workspaceId) || (row.roleId && !configs[row.workspaceId]?.roles.some((role) => role.id === row.roleId))));
  const sendReason = needsMemberPermission ? t('تحتاج صلاحية إدارة الأعضاء في كل مساحة عمل مختارة.', 'You need member management permission in every selected workspace.') : rolesPending ? t('اختر مساحة عمل ودوراً متاحين بعد قراءة الأدوار.', 'Wait for roles to load and choose an available workspace and role.') : !complete ? t('أكمل الاسم والبريد ومساحة العمل والدور في صف جديد أو صف فشلت دعوته.', 'Complete the name, email, workspace and role in a new row or a row whose invitation failed.') : undefined;
  const copy = async (id: string, url: string) => {
    try { await navigator.clipboard.writeText(url); if (!currentActor()) return false; setCopied(id); setError(''); retryAction.current = null; return true; }
    catch { if (currentActor()) { setCopied(''); setError(t('لم يُنسخ الرابط. حدده من الحقل وانسخه يدوياً.', 'The link was not copied. Select it in the field and copy it manually.')); setAttempt((value) => value + 1); retryAction.current = () => copy(id, url); } return false; }
  };
  const removeRow = (row: SetupInvitationDraft, index: number) => {
    if (operation.current) return;
    setRows((current) => current.filter((candidate) => candidate.id !== row.id));
    undo?.show({ message: t(`أُزيل صف الشخص ${index + 1} من المسودة.`, `Person ${index + 1} was removed from this draft.`), duration: 5000, undo: () => {
      if (!currentActor()) throw new UserFacingError(t('هذه المسودة تخص جلسة سابقة.', 'This draft belongs to an earlier session.'));
      setRows((current) => current.some((candidate) => candidate.id === row.id) ? current : [...current.slice(0, index), row, ...current.slice(index)]);
    } });
  };
  if (!canInvite) return null;

  return <section id="invite-team" className={setupPanelClass} aria-labelledby="invite-team-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="invite-team-title" className="text-xl font-bold leading-7 text-(--standard-shade)">{t('دعوة الفريق', 'Invite the team')}</h2>
        <p className="mt-1 text-lg leading-7 text-(--standard-earth)">{t('أضف الأشخاص واختر مساحة عمل ودوراً واحداً لكل دعوة. إن كان الشخص موجوداً، تُضاف العضوية دون دعوة جديدة.', 'Add people and choose one workspace and role for each invitation. For an existing person, membership is added without another invitation.')}</p></div>
      <SetupStateChip state={item.state} isAr={isAr} />
    </div>
    {error && <div className="mt-4"><SetupError attempt={attempt} onClose={() => setError('')} retry={retryAction.current ? t('إعادة المحاولة', 'Try again') : undefined} onRetry={retryAction.current ? async () => { if (!await retryAction.current!()) throw new UserFacingError(error); } : undefined}>{error}</SetupError></div>}
    <div className="mt-6 space-y-6">{rows.map((row, index) => {
      const config = configs[row.workspaceId];
      const result = results[row.id];
      const succeeded = Boolean(result && result.status !== 'error');
      return <article key={row.id} className="rounded-xl border border-(--standard-border-20) p-4">
        <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-lg font-bold text-(--standard-shade)">{t(`الشخص ${index + 1}`, `Person ${index + 1}`)}</h3>
          {rows.length > 1 && <IconButton icon={<Trash2 size={20} aria-hidden />} label={t(`حذف صف الشخص ${index + 1}`, `Remove person ${index + 1}`)} disabled={busy} onClick={() => removeRow(row, index)} />}</div>
        <div className="grid gap-4 md:grid-cols-2">
          <SetupField id={`invite-name-${row.id}`} label={t('الاسم', 'Name')} value={row.name} maxLength={160} disabled={busy || succeeded} onChange={(event) => patch(row.id, { name: event.target.value })} />
          <SetupField id={`invite-email-${row.id}`} label={t('البريد الإلكتروني', 'Email')} type="email" inputMode="email" dir="ltr" value={row.email} maxLength={200} disabled={busy || succeeded} onChange={(event) => patch(row.id, { email: event.target.value })} />
          <InvitationChoice label={t('مساحة العمل', 'Workspace')} value={row.workspaceId} disabled={busy || succeeded} searchLabel={t('ابحث عن مساحة عمل', 'Search workspaces')} onChange={(workspaceId) => void chooseWorkspace(row, workspaceId)} choices={workspaces.map((workspace) => ({ id: workspace.id, label: isAr ? workspace.name_ar : workspace.name_en }))} />
          {row.workspaceId && <InvitationChoice label={t('الدور', 'Role')} value={row.roleId} disabled={busy || succeeded || !config} searchLabel={t('ابحث عن دور', 'Search roles')} onChange={(roleId) => patch(row.id, { roleId })} choices={(config?.roles ?? []).map((role) => ({ id: role.id, label: isAr ? role.name_ar : role.name_en }))} />}
        </div>
        {row.workspaceId && config && !config.roles.length && <p className="mt-3 text-base text-(--standard-earth)">{t('لا توجد أدوار متاحة في هذه المساحة. اطلب من مدير مساحة العمل تجهيز دور قبل إرسال الدعوة.', 'This workspace has no available roles. Ask its manager to set up a role before sending the invitation.')}</p>}
        {roleFailure && roleFailure === row.workspaceId && <div className="mt-3"><SetupError attempt={1} onClose={() => setRoleFailure('')} retry={t('إعادة المحاولة', 'Try again')} onRetry={() => readRoles(row.workspaceId)}>{t('لم تُقرأ أدوار مساحة العمل. بيانات الصف ما زالت هنا.', 'Workspace roles could not be read. Your row is still here.')}</SetupError></div>}
        {result && <div className="mt-4 rounded-xl bg-(--standard-cream) p-3 text-base text-(--standard-shade)" role="status"><p>{resultWords(result)}</p>
          {(result.status === 'member_added' || result.status === 'error') && <Link to="/settings/team" className="mt-2 inline-flex min-h-11 items-center font-bold text-(--standard-earth) standard-link">{t('فتح الفريق والصلاحيات', 'Open Team & Access')}</Link>}
          {result.invitationUrl && <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"><SetupField id={`invitation-link-${row.id}`} label={t('رابط الدعوة لاستخدام واحد', 'One-use invitation link')} dir="ltr" readOnly value={result.invitationUrl} />
            <Button tone="secondary" icon={copied === row.id ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />} onClick={() => copy(row.id, result.invitationUrl!)}>{copied === row.id ? t('تم النسخ', 'Copied') : t('نسخ الرابط', 'Copy link')}</Button>
          </div>}
        </div>}
      </article>;
    })}</div>
    <div className="mt-5 flex flex-wrap gap-3"><Button tone="quiet" icon={<Plus size={20} aria-hidden />} disabled={busy} onClick={() => setRows((current) => [...current, emptyRow()])}>{t('إضافة شخص آخر', 'Add another person')}</Button>
      <Button tone="secondary" icon={<Send size={20} aria-hidden />} busy={busy} disabled={busy || !complete || needsMemberPermission || rolesPending} disabledReason={sendReason} onClick={async () => { await inviteAll(); }}>{t('حفظ الأعضاء وإرسال الدعوات', 'Save members and send invitations')}</Button>
    </div>
  </section>;
}

export default function InviteTeamCard(props: Parameters<typeof InviteEditor>[0]) {
  const uid = useAppStore((state) => state.authUid);
  return <InviteEditor key={uid ?? 'signed-out'} {...props} />;
}
