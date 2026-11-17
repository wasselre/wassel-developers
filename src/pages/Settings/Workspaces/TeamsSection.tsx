import { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';

export default function TeamsSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const canManage = scopeRank(config.my_permissions['workspace.teams.manage']) > 0;
  const [draft, setDraft] = useState({ name_en: '', name_ar: '', leader_user_id: '' });
  const members = config.members.filter((m) => m.status === 'active');

  // BW-2: Brokers has no teams of its own; a Brokers role's «الفريق» is the person's Sales team.
  if (config.workspace.kind === 'brokers') {
    return (
      <Panel title={isAr ? 'الفرق' : 'Teams'}>
        <p className="text-sm text-charcoal/70">{isAr ? 'لا فرق للوسطاء. «الفريق» في أدوار الوسطاء يعني فريق الشخص في المبيعات، وتُدار الفرق من إعدادات المبيعات.' : 'Brokers has no teams. “Team” in a Brokers role means the person’s Sales team; teams are set in the Sales settings.'}</p>
      </Panel>
    );
  }

  return (
    <Panel title={isAr ? 'الفرق' : 'Teams'}
      hint={isAr ? 'اختيارية. تجعل خيار رؤية «الفريق» يعمل: يرى الشخص عمل أعضاء فريقه، ويرى القائد فريقه.' : 'Optional. Makes the "Team" visibility work: people see their team members\' work, and a leader sees their team.'}>
      {!config.teams.length ? <Empty>{isAr ? 'لا توجد فرق.' : 'No teams yet.'}</Empty> : (
        <ul className="divide-y divide-sand/40 mb-5">
          {config.teams.map((t) => {
            const count = members.filter((m) => m.team_id === t.id).length;
            const leader = members.find((m) => m.user_id === t.leader_user_id);
            return (
              <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold text-charcoal text-sm">{nameOf(isAr, t)}</p>
                  <p className="text-xs text-charcoal/45">{isAr ? 'القائد' : 'Leader'}: {leader ? nameOf(isAr, leader) : '—'} · {count} {isAr ? 'عضو' : count === 1 ? 'member' : 'members'}</p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2">
                    <select aria-label={isAr ? 'قائد الفريق' : 'Team leader'} className={inputClass} value={t.leader_user_id ?? ''} disabled={busy}
                      onChange={(e) => void save('team_save', { id: t.id, name_en: t.name_en, name_ar: t.name_ar, leader_user_id: e.target.value || null })}>
                      <option value="">{isAr ? 'بدون قائد' : 'No leader'}</option>
                      {members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(isAr, m)}</option>)}
                    </select>
                    <Button tone="danger" disabled={busy} label={isAr ? 'حذف الفريق' : 'Delete team'}
                      onClick={() => { if (window.confirm(isAr ? 'حذف الفريق؟ يبقى أعضاؤه بدون فريق.' : 'Delete the team? Its members stay, without a team.')) void save('team_delete', { id: t.id }); }}><Trash2 size={15} /></Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canManage && (
        <div className="grid sm:grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end border-t border-sand/40 pt-4">
          <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={draft.name_en} onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} /></Field>
          <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={draft.name_ar} onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })} /></Field>
          <Field label={isAr ? 'القائد' : 'Leader'}>
            <select className={inputClass} value={draft.leader_user_id} onChange={(e) => setDraft({ ...draft, leader_user_id: e.target.value })}>
              <option value="">{isAr ? 'بدون قائد' : 'No leader'}</option>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(isAr, m)}</option>)}
            </select>
          </Field>
          <Button disabled={busy || !draft.name_en.trim()} onClick={() => void save('team_save', { ...draft, leader_user_id: draft.leader_user_id || null }).then((ok) => ok && setDraft({ name_en: '', name_ar: '', leader_user_id: '' }))}>
            {draft.name_en ? <Save size={15} /> : <Plus size={15} />}{isAr ? 'إنشاء فريق' : 'Create team'}
          </Button>
        </div>
      )}
    </Panel>
  );
}
