import { useEffect, useState } from 'react';
import { Crown, Save, Trash2 } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import MaqsamSettings from '@/components/MaqsamSettings';
import { Button, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import { SalesInterestPanel } from './SalesRoutingPanels';

const ACTIONS: Record<string, [string, string]> = {
  role_save: ['Role saved', 'حُفظ دور'], role_delete: ['Role deleted', 'حُذف دور'], member_save: ['Member updated', 'حُدّث عضو'],
  member_remove: ['Member removed', 'أزيل عضو'], team_save: ['Team saved', 'حُفظ فريق'], team_delete: ['Team deleted', 'حُذف فريق'],
  settings_save: ['Settings saved', 'حُفظت الإعدادات'], task_type_save: ['Task type saved', 'حُفظ نوع مهمة'], task_type_delete: ['Task type deleted', 'حُذف نوع مهمة'],
  workflow_save: ['Workflow saved', 'حُفظ مسار'], workflow_delete: ['Workflow deleted', 'حُذف مسار'], capacity_save: ['Capacity saved', 'حُفظت الطاقة'],
  owner_add: ['System owner added', 'أضيف مالك للنظام'], owner_remove: ['System owner removed', 'أزيل مالك للنظام'],
  ops_settings_save: ['Response targets saved', 'حُفظت أهداف الاستجابة'], shift_save: ['Shift saved', 'حُفظت وردية'], shift_delete: ['Shift deleted', 'حُذفت وردية'],
  member_routing_save: ['New work and projects saved', 'حُفظ التوزيع والمشاريع'], interest_save: ['Project signals saved', 'حُفظت إشارات المشاريع'],
  closure_save: ['Closure saved', 'حُفظ إغلاق'], closure_delete: ['Closure deleted', 'حُذف إغلاق'], absence_save: ['Absence saved', 'حُفظ غياب'], absence_delete: ['Absence deleted', 'حُذف غياب'],
};

export default function GeneralSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const canManage = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [form, setForm] = useState({ name_en: '', name_ar: '', default_role_id: '' });
  const [owner, setOwner] = useState('');
  useEffect(() => setForm({ name_en: config.workspace.name_en, name_ar: config.workspace.name_ar, default_role_id: config.workspace.default_role_id ?? '' }), [config.workspace]);
  const person = (id: string | null) => {
    const p = config.directory.find((d) => d.id === id) ?? config.members.find((m) => m.user_id === id);
    return p ? nameOf(isAr, p) : (isAr ? 'شخص' : 'Someone');
  };

  return (
    <>
      <Panel title={isAr ? 'إعدادات المساحة' : 'Workspace settings'}
        actions={canManage ? <Button disabled={busy || !form.name_en.trim()} onClick={() => void save('settings_save', { ...form, default_role_id: form.default_role_id || null })}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button> : undefined}>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={form.name_en} disabled={!canManage} onChange={(e) => setForm({ ...form, name_en: e.target.value })} /></Field>
          <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={form.name_ar} disabled={!canManage} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} /></Field>
          <Field label={isAr ? 'الدور الافتراضي للجميع' : 'Default role for everyone'}>
            <select className={inputClass} value={form.default_role_id} disabled={!canManage} onChange={(e) => setForm({ ...form, default_role_id: e.target.value })}>
              <option value="">{isAr ? 'بدون — الأعضاء المضافون فقط' : 'None — only added members'}</option>
              {config.roles.map((r) => <option key={r.id} value={r.id}>{nameOf(isAr, r)}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-xs text-charcoal/50 mt-3">{isAr ? 'كل شخص نشط في النظام ينضم تلقائياً بهذا الدور، إلا من أزيل من المساحة.' : 'Every active person joins automatically with this role, except people removed from the workspace.'}</p>
      </Panel>

      {config.workspace.kind === 'sales' && <SalesInterestPanel config={config} />}
      {config.workspace.kind === 'sales' && <MaqsamSettings />}

      {config.is_owner && (
        <Panel title={isAr ? 'مالكو النظام' : 'System owners'} hint={isAr ? 'فوق كل المساحات: دعوة الأشخاص وإنشاء المساحات. لا يمكن إزالة آخر مالك.' : 'Above all workspaces: inviting people and creating workspaces. The last owner cannot be removed.'}
          actions={<div className="flex gap-2">
            <select aria-label={isAr ? 'إضافة مالك' : 'Add owner'} className={inputClass} value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">{isAr ? 'اختر شخصاً…' : 'Choose a person…'}</option>
              {config.directory.filter((p) => !config.owners.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{nameOf(isAr, p)}</option>)}
            </select>
            <Button disabled={busy || !owner} onClick={() => { if (window.confirm(isAr ? 'منح هذا الشخص كل الصلاحيات في النظام؟' : 'Give this person every permission in the system?')) void save('owner_add', { user_id: owner }).then((ok) => ok && setOwner('')); }}><Crown size={15} />{isAr ? 'إضافة' : 'Add'}</Button>
          </div>}>
          <ul className="grid gap-2">
            {config.owners.map((id) => (
              <li key={id} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><Crown size={14} className="text-copper" />{person(id)}</span>
                <Button tone="danger" disabled={busy || config.owners.length < 2} label={isAr ? 'إزالة' : 'Remove'} onClick={() => { if (window.confirm(isAr ? 'إزالة هذا المالك؟' : 'Remove this owner?')) void save('owner_remove', { user_id: id }); }}><Trash2 size={15} /></Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title={isAr ? 'آخر التغييرات' : 'Recent changes'} hint={isAr ? 'كل تغيير على الأدوار والأعضاء والإعدادات يُسجل.' : 'Every change to roles, members and settings is logged.'}>
        {!config.audit.length ? <p className="text-sm text-charcoal/40">{isAr ? 'لا توجد تغييرات بعد.' : 'No changes yet.'}</p> : (
          <ul className="divide-y divide-sand/40 text-sm">
            {config.audit.map((a, i) => (
              <li key={i} className="flex justify-between gap-3 py-2">
                <span>{(ACTIONS[a.action] ?? [a.action, a.action])[isAr ? 1 : 0]} · <span className="text-charcoal/50">{person(a.actor_user_id)}</span></span>
                <time className="text-xs text-charcoal/40" dateTime={a.at}>{new Date(a.at).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
