import { useState } from 'react';
import { CalendarClock, UserPlus, UserMinus } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import { Button } from '@/components/ui/standard/Button';
import { Tick } from '@/components/ui/standard/Field';
import { DataList } from '@/components/ui/standard/DataList';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { Empty, Panel, nameOf, useIsAr, type SectionProps } from './ui';
import { WsSelect } from './WorkspaceStandard';
import { MemberSchedulePanel } from './SchedulePanels';
import { MemberRoutingPanel } from './SalesRoutingPanels';
import { FollowedByLine, FollowsLine, useRoleLinks } from './roleLinks';
import { usePeopleDraft, usePeopleTransient } from './peopleDrafts';

export default function MembersSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr(), t = (ar: string, en: string) => isAr ? ar : en;
  const [adding, setAdding, clearAdding] = usePeopleDraft(config.workspace.id, 'adding', '', 'new-member', 'workspace.members.manage');
  const [schedule, setSchedule] = useState<string | null>(null);
  const [removing, setRemoving, confirmationCurrent] = usePeopleTransient<string | null>(config.workspace.id, null);
  const schedules = config.workspace.kind === 'sales', canManage = scopeRank(config.my_permissions['workspace.members.manage']) > 0;
  const active = config.members.filter(m => m.status !== 'removed'), removed = config.members.filter(m => m.status === 'removed');
  const defaultRole = config.roles.find(r => r.id === config.workspace.default_role_id), candidates = config.directory.filter(p => !active.some(m => m.user_id === p.id));
  const links = useRoleLinks(config.workspace.id), target = active.find(m => m.user_id === removing);
  const update = (userId: string, patch: { role_ids?: string[]; team_id?: string | null; status?: string }) => {
    const m = config.members.find(x => x.user_id === userId);
    return save('member_save', { user_id: userId, role_ids: patch.role_ids ?? m?.role_ids ?? [], team_id: patch.team_id !== undefined ? patch.team_id : m?.team_id ?? null,
      status: patch.status ?? (m?.status === 'removed' ? 'active' : m?.status ?? 'active') });
  };
  return <>
    {defaultRole && <p className="text-base text-(--standard-earth) mb-5">{isAr
      ? <>كل شخص نشط عضو تلقائياً بدور <b>{nameOf(true, defaultRole)}</b>. أضفه هنا فقط لمنحه أدواراً إضافية.</>
      : <>Every active person is automatically a member with the <b>{nameOf(false, defaultRole)}</b> role. Add people here only to give them more roles.</>}</p>}
    <Panel title={t('الأعضاء', 'Members')} hint={t('الشخص يمكن أن يحمل أكثر من دور، وتجتمع صلاحياتها.', 'A person can hold several roles; their permissions add up.')}>
      {canManage && <div className="grid gap-3 mb-5">
        <WsSelect label={t('إضافة عضو', 'Add member')} value={adding} disabled={busy} onChange={e => setAdding(e.target.value)}>
          <option value="">{t('اختر شخصاً…', 'Choose a person…')}</option>{adding && !candidates.some(p => p.id === adding) && <option value={adding} disabled>{t('الشخص المختار لم يعد متاحاً', 'Selected person is no longer available')}</option>}{candidates.map(p => <option key={p.id} value={p.id}>{nameOf(isAr, p)} · {p.email}</option>)}
        </WsSelect>
        <Button tone="secondary" icon={<UserPlus />} busy={busy} disabledReason={!adding ? t('اختر شخصاً لإضافته.', 'Choose a person to add.') : !candidates.some(person => person.id === adding) ? t('اختر شخصاً متاحاً من القائمة.', 'Choose an available person from the list.') : undefined}
          onClick={async () => { if (await update(adding, { role_ids: [], status: 'active' })) clearAdding(); }}>{t('إضافة', 'Add')}</Button>
      </div>}
      {config.roles.map(r => <div key={r.id}><FollowedByLine isAr={isAr} roleName={nameOf(isAr, r)} links={links.followed_by.filter(l => l.role_id === r.id)} /><FollowsLine isAr={isAr} link={links.follows.find(l => l.role_id === r.id)} /></div>)}
      {!active.length ? <Empty>{t('لا يوجد أعضاء بأدوار بعد.', 'No members with roles yet.')}</Empty> : <DataList phoneFactColumns={1} rows={active.map(m => ({ ...m }))} columns={[
        { key: 'name', label: t('الشخص', 'Person'), kind: 'text', primary: true, phone: 'title', value: m => nameOf(isAr, m) },
        { key: 'email', label: t('الحساب', 'Account'), kind: 'text', phone: 'fact', render: m => <span className="break-all">{m.email}{!m.is_active && ` · ${t('حساب موقوف', 'inactive account')}`}</span> },
        { key: 'roles', label: t('الأدوار', 'Roles'), kind: 'text', phone: 'fact', render: m => <div className="grid gap-2">{config.roles.map(r => {
          const isDefault = r.id === config.workspace.default_role_id;
          return <Tick key={r.id} label={`${nameOf(isAr, m)} — ${nameOf(isAr, r)}`} description={isDefault ? t('الدور الافتراضي لكل شخص نشط.', 'The default role for every active person.') : undefined}
            checked={m.role_ids.includes(r.id) || isDefault} disabled={!canManage || busy || isDefault}
            onChange={checked => { void update(m.user_id, { role_ids: checked ? [...m.role_ids, r.id] : m.role_ids.filter(x => x !== r.id) }); }} />;
        })}</div> },
        ...(config.teams.length ? [{ key: 'team', label: t('الفريق', 'Team'), kind: 'text' as const, phone: 'fact' as const, render: (m: typeof active[number]) => <WsSelect label={`${t('الفريق', 'Team')} — ${nameOf(isAr, m)}`} value={m.team_id ?? ''} disabled={!canManage || busy}
          onChange={e => { void update(m.user_id, { team_id: e.target.value || null }); }}><option value="">{t('بدون فريق', 'No team')}</option>{config.teams.map(team => <option key={team.id} value={team.id}>{nameOf(isAr, team)}</option>)}</WsSelect> }] : []),
      ]} rowActions={m => [
        ...(schedules ? [{ key: 'schedule', label: t('الجدول والمشاريع والرقم', 'Schedule, projects and number'), icon: <CalendarClock />, onClick: () => setSchedule(schedule === m.user_id ? null : m.user_id) }] : []),
        ...(canManage ? [{ key: 'remove', label: t('إزالة من المساحة', 'Remove from workspace'), icon: <UserMinus />, disabledReason: busy ? t('انتظر انتهاء الحفظ.', 'Wait for the save to finish.') : undefined, onClick: () => setRemoving(m.user_id) }] : []),
      ]} />}
    </Panel>
    {schedules && schedule && active.some(m => m.user_id === schedule) && <><MemberSchedulePanel key={schedule} workspaceId={config.workspace.id} userId={schedule} config={config} onClose={() => setSchedule(null)} /><MemberRoutingPanel key={'routing-' + schedule} userId={schedule} config={config} /></>}
    {!!removed.length && <Panel title={t('تمت إزالتهم', 'Removed')} hint={t('لا يحملون أي دور هنا، ولا حتى الدور الافتراضي.', 'They hold no role here, not even the default role.')}>
      <ul className="grid gap-3">{removed.map(m => <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 text-base"><span>{nameOf(isAr, m)} · <bdi>{m.email}</bdi></span>{canManage && <Button tone="secondary" busy={busy} onClick={() => { void update(m.user_id, { role_ids: [], status: 'active' }); }}>{t('إعادة', 'Restore')}</Button>}</li>)}</ul>
    </Panel>}
    <ConfirmAction open={!!target && canManage} onClose={() => setRemoving(null)} title={t('إزالة من المساحة', 'Remove from workspace')}
      consequence={t(`إزالة ${target ? nameOf(isAr, target) : ''} من المساحة بالكامل؟ لن يحمل أي دور هنا، ولا حتى الدور الافتراضي.`, `Remove ${target ? nameOf(isAr, target) : ''} from the workspace entirely? They will hold no role here, not even the default role.`)}
      typeToConfirm={target ? nameOf(isAr, target) : undefined} actionLabel={t('إزالة من المساحة', 'Remove from workspace')}
      onConfirm={async () => { if (!confirmationCurrent() || !target || busy || !canManage || !await save('member_remove', { user_id: target.user_id })) throw new UserFacingError(t('لم تُحفظ الإزالة. تحقّق من النتيجة قبل المحاولة مجدداً.', 'Removal was not confirmed. Check the result before trying again.')); setRemoving(null); }} />
  </>;
}
