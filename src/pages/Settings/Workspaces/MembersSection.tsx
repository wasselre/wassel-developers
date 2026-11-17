import { useState } from 'react';
import { CalendarClock, UserPlus, UserMinus } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import { Button, Empty, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import { MemberSchedulePanel } from './SchedulePanels';
import { MemberRoutingPanel } from './SalesRoutingPanels';
import { FollowedByLine, FollowsLine, useRoleLinks } from './roleLinks';

export default function MembersSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const [adding, setAdding] = useState('');
  // Sales: a person's own schedule, another role on certain days, time off, their work number, whether new work reaches them and their project teams.
  const [schedule, setSchedule] = useState<string | null>(null);
  const schedules = config.workspace.kind === 'sales';
  const canManage = scopeRank(config.my_permissions['workspace.members.manage']) > 0;
  const active = config.members.filter((m) => m.status !== 'removed');
  const removed = config.members.filter((m) => m.status === 'removed');
  const defaultRole = config.roles.find((r) => r.id === config.workspace.default_role_id);
  const candidates = config.directory.filter((p) => !active.some((m) => m.user_id === p.id));
  const links = useRoleLinks(config.workspace.id);

  const update = (userId: string, patch: { role_ids?: string[]; team_id?: string | null; status?: string }) => {
    const m = config.members.find((x) => x.user_id === userId);
    return save('member_save', {
      user_id: userId, role_ids: patch.role_ids ?? m?.role_ids ?? [], team_id: patch.team_id !== undefined ? patch.team_id : m?.team_id ?? null,
      status: patch.status ?? (m?.status === 'removed' ? 'active' : m?.status ?? 'active'),
    });
  };

  return (
    <>
      {defaultRole && (
        <p className="text-sm bg-copper/5 border border-copper/20 text-charcoal rounded-xl px-4 py-3 mb-5">
          {isAr
            ? <>كل شخص نشط عضو تلقائياً بدور <b>{nameOf(true, defaultRole)}</b>. أضفه هنا فقط لمنحه أدواراً إضافية.</>
            : <>Every active person is automatically a member with the <b>{defaultRole.name_en}</b> role. Add people here only to give them more roles.</>}
        </p>
      )}
      <Panel title={isAr ? 'الأعضاء' : 'Members'}
        hint={isAr ? 'الشخص يمكن أن يحمل أكثر من دور، وتجتمع صلاحياتها.' : 'A person can hold several roles; their permissions add up.'}
        actions={canManage ? (
          <div className="flex gap-2 min-w-0 max-w-full">
            <select aria-label={isAr ? 'إضافة عضو' : 'Add member'} className={`${inputClass} min-w-0`} value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">{isAr ? 'اختر شخصاً…' : 'Choose a person…'}</option>
              {candidates.map((p) => <option key={p.id} value={p.id}>{nameOf(isAr, p)} · {p.email}</option>)}
            </select>
            <Button disabled={!adding || busy} onClick={() => void update(adding, { role_ids: [], status: 'active' }).then((ok) => ok && setAdding(''))}><UserPlus size={15} />{isAr ? 'إضافة' : 'Add'}</Button>
          </div>
        ) : undefined}>
        {config.roles.map((r) => (
          <div key={r.id}>
            <FollowedByLine isAr={isAr} roleName={nameOf(isAr, r)} links={links.followed_by.filter((l) => l.role_id === r.id)} />
            <FollowsLine isAr={isAr} link={links.follows.find((l) => l.role_id === r.id)} />
          </div>
        ))}
        {!active.length ? <Empty>{isAr ? 'لا يوجد أعضاء بأدوار بعد.' : 'No members with roles yet.'}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-charcoal/45 text-start">
                  <th className="text-start py-2 pe-3">{isAr ? 'الشخص' : 'Person'}</th>
                  {config.roles.map((r) => <th key={r.id} className="py-2 px-2 font-semibold text-center">{nameOf(isAr, r)}</th>)}
                  {config.teams.length > 0 && <th className="py-2 px-2 text-start">{isAr ? 'الفريق' : 'Team'}</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {active.map((m) => (
                  <tr key={m.id} className="border-t border-sand/40">
                    <td className="py-2.5 pe-3">
                      <span className="font-semibold text-charcoal">{nameOf(isAr, m)}</span>
                      <span className="block text-xs text-charcoal/45">{m.email}{!m.is_active && ` · ${isAr ? 'حساب موقوف' : 'inactive account'}`}</span>
                    </td>
                    {config.roles.map((r) => {
                      const isDefault = r.id === config.workspace.default_role_id;
                      const held = m.role_ids.includes(r.id);
                      return (
                        <td key={r.id} className="text-center px-2">
                          <input type="checkbox" aria-label={`${nameOf(isAr, m)} — ${nameOf(isAr, r)}`}
                            className="w-4 h-4 rounded-sm border-sand text-copper focus:ring-copper/30"
                            checked={held || isDefault} disabled={!canManage || busy || isDefault}
                            onChange={(e) => void update(m.user_id, { role_ids: e.target.checked ? [...m.role_ids, r.id] : m.role_ids.filter((x) => x !== r.id) })} />
                        </td>
                      );
                    })}
                    {config.teams.length > 0 && (
                      <td className="px-2">
                        <select aria-label={isAr ? 'الفريق' : 'Team'} className={inputClass} value={m.team_id ?? ''} disabled={!canManage || busy}
                          onChange={(e) => void update(m.user_id, { team_id: e.target.value || null })}>
                          <option value="">{isAr ? 'بدون فريق' : 'No team'}</option>
                          {config.teams.map((t) => <option key={t.id} value={t.id}>{nameOf(isAr, t)}</option>)}
                        </select>
                      </td>
                    )}
                    <td className="text-end whitespace-nowrap">
                      {schedules && <span className="me-2 inline-block"><Button tone="secondary" label={isAr ? 'الجدول والمشاريع والرقم' : 'Schedule, projects and number'} onClick={() => setSchedule(schedule === m.user_id ? null : m.user_id)}><CalendarClock size={15} /></Button></span>}
                      {canManage && <Button tone="danger" disabled={busy} label={isAr ? 'إزالة من المساحة' : 'Remove from workspace'}
                        onClick={() => { if (window.confirm(isAr ? 'إزالة هذا الشخص من المساحة بالكامل؟' : 'Remove this person from the workspace entirely?')) void save('member_remove', { user_id: m.user_id }); }}><UserMinus size={15} /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {schedules && schedule && active.some((m) => m.user_id === schedule) && (
        <>
          <MemberSchedulePanel key={schedule} workspaceId={config.workspace.id} userId={schedule} config={config} onClose={() => setSchedule(null)} />
          <MemberRoutingPanel key={'routing-' + schedule} userId={schedule} config={config} />
        </>
      )}
      {removed.length > 0 && (
        <Panel title={isAr ? 'تمت إزالتهم' : 'Removed'} hint={isAr ? 'لا يحملون أي دور هنا، ولا حتى الدور الافتراضي.' : 'They hold no role here, not even the default role.'}>
          <ul className="grid gap-2">
            {removed.map((m) => (
              <li key={m.id} className="flex items-center justify-between text-sm">
                <span>{nameOf(isAr, m)} <span className="text-charcoal/40">· {m.email}</span></span>
                {canManage && <Button tone="secondary" disabled={busy} onClick={() => void update(m.user_id, { role_ids: [], status: 'active' })}>{isAr ? 'إعادة' : 'Restore'}</Button>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
