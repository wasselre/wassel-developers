import { scopeRank } from '@/lib/access/types';
import { Button } from '@/components/ui/standard/Button';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { Empty, Panel, nameOf, useIsAr, type SectionProps } from './ui';
import { WsSelect } from './WorkspaceStandard';
import { usePeopleDraft, usePeopleTransient } from './peopleDrafts';

export default function TeamsSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr(), t = (ar: string, en: string) => isAr ? ar : en;
  const canManage = scopeRank(config.my_permissions['workspace.teams.manage']) > 0;
  const [draft, setDraft, clearDraft] = usePeopleDraft(config.workspace.id, 'new-team', { name_en: '', name_ar: '', leader_user_id: '' }, 'new-team', 'workspace.teams.manage');
  const [deleting, setDeleting, confirmationCurrent] = usePeopleTransient<string | null>(config.workspace.id, null);
  const members = config.members.filter(m => m.status === 'active'), target = config.teams.find(team => team.id === deleting);
  if (config.workspace.kind === 'brokers') return <Panel title={t('الفرق', 'Teams')}><p className="text-base">{t('لا فرق للوسطاء. «الفريق» في أدوار الوسطاء يعني فريق الشخص في المبيعات، وتُدار الفرق من إعدادات المبيعات.', 'Brokers has no teams. “Team” in a Brokers role means the person’s Sales team; teams are set in the Sales settings.')}</p></Panel>;
  return <Panel title={t('الفرق', 'Teams')} hint={t('اختيارية. تجعل خيار رؤية «الفريق» يعمل: يرى الشخص عمل أعضاء فريقه، ويرى القائد فريقه.', 'Optional. Makes the "Team" visibility work: people see their team members\' work, and a leader sees their team.')}>
    {!config.teams.length ? <Empty>{t('لا توجد فرق.', 'No teams yet.')}</Empty> : <ul className="grid gap-4 mb-5">{config.teams.map(team => {
      const count = members.filter(m => m.team_id === team.id).length, leader = members.find(m => m.user_id === team.leader_user_id);
      return <li key={team.id} className="grid gap-3 border-b border-(--standard-border-20) pb-4"><h3 className="text-xl font-bold text-(--standard-earth)">{nameOf(isAr, team)}</h3><p className="text-base">{t('القائد', 'Leader')}: {leader ? nameOf(isAr, leader) : '—'} · {count} {t('عضو', count === 1 ? 'member' : 'members')}</p>
        {canManage && <><WsSelect label={`${t('قائد الفريق', 'Team leader')} — ${nameOf(isAr, team)}`} value={team.leader_user_id ?? ''} disabled={busy}
          onChange={e => { void save('team_save', { id: team.id, name_en: team.name_en, name_ar: team.name_ar, leader_user_id: e.target.value || null }); }}><option value="">{t('بدون قائد', 'No leader')}</option>{members.map(m => <option key={m.user_id} value={m.user_id}>{nameOf(isAr, m)}</option>)}</WsSelect>
          <Button tone="quiet" disabled={busy} onClick={() => setDeleting(team.id)}>{t('حذف الفريق', 'Delete team')}</Button></>}
      </li>;
    })}</ul>}
    {canManage && <div className="grid gap-3 border-t border-(--standard-border-20) pt-4"><FormRow>
      <TextField label={t('الاسم بالإنجليزية', 'Name (English)')} value={draft.name_en} disabled={busy} onChange={value => setDraft({ ...draft, name_en: value })} />
      <TextField label={t('الاسم بالعربية', 'Name (Arabic)')} value={draft.name_ar} dir="rtl" disabled={busy} onChange={value => setDraft({ ...draft, name_ar: value })} /></FormRow>
      <WsSelect label={t('القائد', 'Leader')} value={draft.leader_user_id} disabled={busy} onChange={e => setDraft({ ...draft, leader_user_id: e.target.value })}><option value="">{t('بدون قائد', 'No leader')}</option>{draft.leader_user_id && !members.some(m => m.user_id === draft.leader_user_id) && <option value={draft.leader_user_id} disabled>{t('القائد المختار لم يعد متاحاً', 'Selected leader is no longer available')}</option>}{members.map(m => <option key={m.user_id} value={m.user_id}>{nameOf(isAr, m)}</option>)}</WsSelect>
      <Button tone="secondary" busy={busy} disabledReason={!draft.name_en.trim() ? t('أدخل اسم الفريق بالإنجليزية.', 'Enter the team name in English.') : draft.leader_user_id && !members.some(member => member.user_id === draft.leader_user_id) ? t('اختر قائداً متاحاً أو بدون قائد.', 'Choose an available leader or No leader.') : undefined}
        onClick={async () => { if (await save('team_save', { ...draft, leader_user_id: draft.leader_user_id || null })) clearDraft(); }}>{t('إنشاء فريق', 'Create team')}</Button>
    </div>}
    <ConfirmAction open={!!target && canManage} onClose={() => setDeleting(null)} title={t('حذف الفريق', 'Delete team')}
      consequence={t('سيُحذف الفريق. يبقى أعضاؤه بدون فريق.', 'The team will be deleted. Its members stay, without a team.')} typeToConfirm={target ? nameOf(isAr, target) : undefined}
      actionLabel={t('حذف الفريق', 'Delete team')} onConfirm={async () => { if (!confirmationCurrent() || !target || busy || !canManage || !await save('team_delete', { id: target.id })) throw new UserFacingError(t('لم يتأكد حذف الفريق. تحقّق من النتيجة قبل المحاولة مجدداً.', 'The team deletion was not confirmed. Check the result before trying again.')); setDeleting(null); }} />
  </Panel>;
}
