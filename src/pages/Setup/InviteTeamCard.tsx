import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Copy, LoaderCircle, Plus, Send, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import Button from '@/components/ui/Button';
import { loadWorkspaceConfig } from '@/lib/access/client';
import { scopeRank, type WorkspaceConfig } from '@/lib/access/types';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { inviteSetupMember, setupInvitationMissing, setupInvitationStarted, type SetupInvitationDraft, type SetupInvitationResult } from '@/lib/setup/invitations';
import type { SetupStatusItem } from '@/lib/setup/items';
import { useAppStore } from '@/stores/appStore';
import ChoicePicker from './ChoicePicker';
import { SetupError, SetupField, SetupStateChip, setupPanelClass, setupQuietButtonClass, setupSecondaryButtonClass } from './ui';

const emptyRow = (): SetupInvitationDraft => ({ id: uuid(), name: '', email: '', workspaceId: '', roleId: '' });

export default function InviteTeamCard({ item, onSaved, inviteMember = inviteSetupMember, loadConfig = loadWorkspaceConfig }: {
  item: SetupStatusItem;
  onSaved: () => Promise<void>;
  inviteMember?: (draft: SetupInvitationDraft) => Promise<SetupInvitationResult>;
  loadConfig?: (workspaceId: string) => Promise<WorkspaceConfig>;
}) {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const t = (ar: string, en: string) => isAr ? ar : en;
  const me = useAccessStore((state) => state.me);
  const canInvite = useHas('technical', 'users.invite');
  const [rows, setRows] = useState<SetupInvitationDraft[]>([emptyRow()]);
  const [configs, setConfigs] = useState<Record<string, WorkspaceConfig>>({});
  const [results, setResults] = useState<Record<string, SetupInvitationResult>>({});
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const workspaces = useMemo(() => (me?.workspaces ?? []).filter((workspace) => me?.kinds.some((kind) => kind.kind === workspace.kind)), [me]);
  if (!canInvite) return null;

  const patch = (id: string, change: Partial<SetupInvitationDraft>) => {
    if (results[id] && results[id].status !== 'error') return;
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...change } : row));
    setResults((current) => { const next = { ...current }; delete next[id]; return next; });
  };
  const chooseWorkspace = async (row: SetupInvitationDraft, workspaceId: string) => {
    patch(row.id, { workspaceId, roleId: '' });
    if (!workspaceId || configs[workspaceId]) return;
    try { const config = await loadConfig(workspaceId); setConfigs((current) => ({ ...current, [workspaceId]: config })); }
    catch { setError(t('لم تُقرأ أدوار مساحة العمل. اخترها مرة أخرى لإعادة المحاولة.', 'The workspace roles could not be read. Choose the workspace again to retry.')); }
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
    setBusy(true); setError('');
    const nextResults = { ...results };
    try {
      for (const row of rows) {
        const previous = nextResults[row.id];
        if (previous && previous.status !== 'error') continue;
        if (!setupInvitationStarted(row)) continue;
        const missing = setupInvitationMissing(row);
        const result = missing ? { status: 'error' as const, error: missing } : await inviteMember(row);
        nextResults[row.id] = result;
        setResults((current) => ({ ...current, [row.id]: result }));
      }
      await onSaved();
    } catch { setError(t('توقفت الدعوات. راجع نتيجة كل صف ثم أعد المحاولة للصفوف الناقصة.', 'Invitations stopped. Review each row’s result, then retry the missing rows.')); }
    finally { setBusy(false); }
  };
  const complete = rows.some((row) => {
    const result = results[row.id];
    return setupInvitationStarted(row) && !setupInvitationMissing(row) && (!result || result.status === 'error');
  });
  const needsMemberPermission = rows.some((row) => {
    const config = row.workspaceId ? configs[row.workspaceId] : undefined;
    return Boolean(config && !config.is_owner && scopeRank(config.my_permissions['workspace.members.manage'] ?? 'none') === 0);
  });

  return <section id="invite-team" className={setupPanelClass} aria-labelledby="invite-team-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="invite-team-title" className="text-xl font-bold leading-7 text-[#302820]">{t('دعوة الفريق', 'Invite the team')}</h2>
        <p className="mt-1 text-base leading-6 text-[#6B4226]">{t('أضف الأشخاص واختر مساحة عمل ودوراً واحداً لكل دعوة. إن كان الشخص موجوداً، تُضاف العضوية دون دعوة جديدة.', 'Add people and choose one workspace and role for each invitation. For an existing person, membership is added without another invitation.')}</p></div>
      <SetupStateChip state={item.state} isAr={isAr} />
    </div>
    {error && <div className="mt-4"><SetupError>{error}</SetupError></div>}
    <div className="mt-6 space-y-6">{rows.map((row, index) => {
      const config = configs[row.workspaceId];
      const result = results[row.id];
      const succeeded = Boolean(result && result.status !== 'error');
      return <article key={row.id} className="rounded-xl border border-[rgba(107,66,38,0.14)] p-4">
        <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-lg font-bold text-[#302820]">{t(`الشخص ${index + 1}`, `Person ${index + 1}`)}</h3>
          {rows.length > 1 && <button type="button" className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[#6B4226] hover:bg-[#F8F5E9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" aria-label={t(`حذف صف الشخص ${index + 1}`, `Remove person ${index + 1}`)} disabled={busy} onClick={() => setRows((current) => current.filter((candidate) => candidate.id !== row.id))}><Trash2 size={20} aria-hidden="true" /></button>}</div>
        <div className="grid gap-4 md:grid-cols-2">
          <SetupField id={`invite-name-${row.id}`} label={t('الاسم', 'Name')} value={row.name} maxLength={160} disabled={busy || succeeded} onChange={(event) => patch(row.id, { name: event.target.value })} />
          <SetupField id={`invite-email-${row.id}`} label={t('البريد الإلكتروني', 'Email')} type="email" inputMode="email" dir="ltr" value={row.email} maxLength={200} disabled={busy || succeeded} onChange={(event) => patch(row.id, { email: event.target.value })} />
          <ChoicePicker label={t('مساحة العمل', 'Workspace')} value={row.workspaceId} disabled={busy || succeeded} searchLabel={t('ابحث عن مساحة عمل', 'Search workspaces')} onChange={(workspaceId) => void chooseWorkspace(row, workspaceId)} choices={workspaces.map((workspace) => ({ id: workspace.id, label: isAr ? workspace.name_ar : workspace.name_en }))} />
          {row.workspaceId && <ChoicePicker label={t('الدور', 'Role')} value={row.roleId} disabled={busy || succeeded || !config} searchLabel={t('ابحث عن دور', 'Search roles')} onChange={(roleId) => patch(row.id, { roleId })} choices={(config?.roles ?? []).map((role) => ({ id: role.id, label: isAr ? role.name_ar : role.name_en }))} />}
        </div>
        {result && <div className="mt-4 rounded-xl bg-[#F8F5E9] p-3 text-base text-[#302820]" role="status"><p>{resultWords(result)}</p>
          {(result.status === 'member_added' || result.status === 'error') && <Link to="/settings/team" className="mt-2 inline-flex min-h-11 items-center font-bold text-[#6B4226] underline">{t('فتح الفريق والصلاحيات', 'Open Team & Access')}</Link>}
          {result.invitationUrl && <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"><SetupField id={`invitation-link-${row.id}`} label={t('رابط الدعوة لاستخدام واحد', 'One-use invitation link')} dir="ltr" readOnly value={result.invitationUrl} />
            <button type="button" className={setupSecondaryButtonClass} onClick={() => { void navigator.clipboard.writeText(result.invitationUrl!).then(() => { setCopied(row.id); setError(''); }).catch(() => { setCopied(''); setError(t('لم يُنسخ الرابط. حدده من الحقل وانسخه يدوياً.', 'The link was not copied. Select it in the field and copy it manually.')); }); }}><Copy size={20} aria-hidden="true" />{copied === row.id ? t('تم النسخ', 'Copied') : t('نسخ الرابط', 'Copy link')}</button>
          </div>}
        </div>}
      </article>;
    })}</div>
    <div className="mt-5 flex flex-wrap gap-3"><button type="button" className={setupQuietButtonClass} disabled={busy} onClick={() => setRows((current) => [...current, emptyRow()])}><Plus size={20} aria-hidden="true" />{t('إضافة شخص آخر', 'Add another person')}</button>
      <Button variant="secondary" className="min-h-11 border-[rgba(107,66,38,0.30)] text-base text-[#6B4226] shadow-none" disabled={busy || !complete || needsMemberPermission} onClick={() => void inviteAll()}>{busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <Send size={20} aria-hidden="true" />}{busy ? t('جارٍ إرسال الدعوات…', 'Sending invitations…') : t('حفظ الأعضاء وإرسال الدعوات', 'Save members and send invitations')}</Button>
    </div>
    {!complete && <p className="mt-2 text-sm text-[#6B4226]">{t('أكمل الاسم والبريد ومساحة العمل والدور في صف جديد أو صف فشلت دعوته.', 'Complete the name, email, workspace and role in a new row or a row whose invitation failed.')}</p>}
    {needsMemberPermission && <p className="mt-2 text-sm text-[#6B4226]">{t('تحتاج صلاحية إدارة الأعضاء في كل مساحة عمل مختارة.', 'You need member management permission in every selected workspace.')}</p>}
  </section>;
}
