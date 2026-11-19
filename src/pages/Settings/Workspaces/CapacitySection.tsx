import { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { CapacityRow } from '@/lib/access/types';
import { scopeRank } from '@/lib/access/types';
import { Button, Empty, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import { WsSelect } from './WorkspaceStandard';

export default function CapacitySection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const canManage = scopeRank(config.my_permissions['workspace.capacity.manage']) > 0;
  const [rows, setRows] = useState<CapacityRow[]>(config.capacity);
  useEffect(() => setRows(config.capacity), [config.capacity]);
  const people = config.members.filter((m) => m.status === 'active');
  const typeName = (id: string | null) => (id ? nameOf(isAr, config.task_types.find((t) => t.id === id)) : (isAr ? 'أي نوع' : 'Any type'));
  const patch = (i: number, p: Partial<CapacityRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const block = (kind: 'role' | 'user') => {
    const list = rows.map((r, i) => ({ r, i })).filter(({ r }) => (kind === 'role' ? r.role_id : r.user_id));
    return (
      <Panel title={kind === 'role' ? (isAr ? 'الافتراضي لكل دور' : 'Default per role') : (isAr ? 'استثناءات لأشخاص' : 'Per-person overrides')}
        hint={kind === 'role'
          ? (isAr ? 'عدد المهام من نوع معين يومياً لكل من يحمل الدور.' : 'Tasks of a type per day for everyone holding the role.')
          : (isAr ? 'تتقدم على الافتراضي — شخصان بالدور نفسه نادراً ما ينجزان القدر نفسه.' : 'Wins over the role default — two people in the same role rarely produce the same.')}
        actions={canManage ? <Button tone="secondary" onClick={() => setRows([...rows, kind === 'role'
          ? { role_id: config.roles[0]?.id ?? null, user_id: null, task_type_id: null, per_day: 4 }
          : { role_id: null, user_id: people[0]?.user_id ?? null, task_type_id: null, per_day: 4 }])} disabled={kind === 'user' && !people.length}><Plus size={15} /></Button> : undefined}>
        {!list.length ? <Empty>{isAr ? 'لا شيء بعد.' : 'Nothing yet.'}</Empty> : (
          <div className="grid gap-2">
            {list.map(({ r, i }) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_90px_auto] gap-2 sm:items-center border-b border-sand/40 pb-3 sm:border-0 sm:pb-0">
                {kind === 'role' ? (
                  <WsSelect label={isAr ? 'الدور' : 'Role'} value={r.role_id ?? ''} disabled={!canManage} onChange={(e) => patch(i, { role_id: e.target.value })} hideLabel>
                    {config.roles.map((x) => <option key={x.id} value={x.id}>{nameOf(isAr, x)}</option>)}
                  </WsSelect>
                ) : (
                  <WsSelect label={isAr ? 'الشخص' : 'Person'} value={r.user_id ?? ''} disabled={!canManage} onChange={(e) => patch(i, { user_id: e.target.value })} hideLabel>
                    {people.map((x) => <option key={x.user_id} value={x.user_id}>{nameOf(isAr, x)}</option>)}
                  </WsSelect>
                )}
                <WsSelect label={isAr ? 'نوع المهمة' : 'Task type'} value={r.task_type_id ?? ''} disabled={!canManage} onChange={(e) => patch(i, { task_type_id: e.target.value || null })} hideLabel>
                  <option value="">{typeName(null)}</option>
                  {config.task_types.map((t) => <option key={t.id} value={t.id}>{nameOf(isAr, t)}</option>)}
                </WsSelect>
                <input aria-label={isAr ? 'في اليوم' : 'Per day'} type="number" min={0} max={1000} className={inputClass} value={r.per_day} disabled={!canManage} onChange={(e) => patch(i, { per_day: Number(e.target.value) })} />
                {canManage ? <Button tone="danger" label={isAr ? 'حذف' : 'Remove'} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={15} /></Button> : <span />}
              </div>
            ))}
          </div>
        )}
      </Panel>
    );
  };

  return (
    <>
      <p className="text-sm text-(--standard-earth) mb-4">{isAr ? 'الطاقة تحتسب داخل هذه المساحة فقط. التجاوز يظهر كتحذير ولا يمنع العمل.' : 'Capacity counts within this workspace only. Going over shows a warning; it never blocks work.'}</p>
      {block('role')}
      {block('user')}
      {canManage && <div className="flex justify-end"><Button disabled={busy} onClick={() => void save('capacity_save', { rows })}><Save size={15} />{isAr ? 'حفظ الطاقة' : 'Save capacity'}</Button></div>}
    </>
  );
}
