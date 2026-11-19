import { useEffect, useState } from 'react';
import { Crown, Save, Trash2 } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import MaqsamSettings from '@/components/MaqsamSettings';
import { Button, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import { SalesInterestPanel } from './SalesRoutingPanels';
import { auditActionLabel } from './auditActions';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { WsSelect } from './WorkspaceStandard';

export default function GeneralSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const canManage = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [form, setForm] = useState({ name_en: '', name_ar: '', default_role_id: '' });
  const [owner, setOwner] = useState('');
  // Giving or taking away every permission asks first and says what changes (P3.2, L7.3).
  const [asking, setAsking] = useState<{ kind: 'add' | 'remove'; id: string } | null>(null);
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
          <WsSelect label={isAr ? 'الدور الافتراضي للجميع' : 'Default role for everyone'} value={form.default_role_id} disabled={!canManage} onChange={(e) => setForm({ ...form, default_role_id: e.target.value })}>
              <option value="">{isAr ? 'بدون — الأعضاء المضافون فقط' : 'None — only added members'}</option>
              {config.roles.map((r) => <option key={r.id} value={r.id}>{nameOf(isAr, r)}</option>)}
            </WsSelect>
        </div>
        <p className="text-sm text-(--standard-earth) mt-3">{isAr ? 'كل شخص نشط في النظام ينضم تلقائياً بهذا الدور، إلا من أزيل من المساحة.' : 'Every active person joins automatically with this role, except people removed from the workspace.'}</p>
      </Panel>

      {config.workspace.kind === 'sales' && <SalesInterestPanel config={config} />}
      {config.workspace.kind === 'sales' && <MaqsamSettings />}

      {config.is_owner && (
        <Panel title={isAr ? 'مالكو النظام' : 'System owners'} hint={isAr ? 'فوق كل المساحات: دعوة الأشخاص وإنشاء المساحات. لا يمكن إزالة آخر مالك.' : 'Above all workspaces: inviting people and creating workspaces. The last owner cannot be removed.'}
          actions={<div className="flex gap-2">
            <WsSelect label={isAr ? 'إضافة مالك' : 'Add owner'} value={owner} onChange={(e) => setOwner(e.target.value)} hideLabel>
              <option value="">{isAr ? 'اختر شخصاً…' : 'Choose a person…'}</option>
              {config.directory.filter((p) => !config.owners.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{nameOf(isAr, p)}</option>)}
            </WsSelect>
            <Button disabled={busy || !owner} onClick={() => setAsking({ kind: 'add', id: owner })}><Crown size={15} />{isAr ? 'إضافة' : 'Add'}</Button>
          </div>}>
          <ul className="grid gap-2">
            {config.owners.map((id) => (
              <li key={id} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><Crown size={14} className="text-(--standard-earth)" />{person(id)}</span>
                <Button tone="danger" disabled={busy || config.owners.length < 2} label={isAr ? 'إزالة' : 'Remove'} onClick={() => setAsking({ kind: 'remove', id })}><Trash2 size={15} /></Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {asking && <ConfirmAction open onClose={() => setAsking(null)}
        title={asking.kind === 'add' ? (isAr ? `جعل ${person(asking.id)} مالكاً للنظام؟` : `Make ${person(asking.id)} a system owner?`) : (isAr ? `إزالة ${person(asking.id)} من مالكي النظام؟` : `Remove ${person(asking.id)} from the system owners?`)}
        consequence={asking.kind === 'add'
          ? (isAr ? 'سيملك كل الصلاحيات في كل مساحات العمل، ويستطيع دعوة الأشخاص وإنشاء المساحات.' : 'They will hold every permission in every workspace, and can invite people and create workspaces.')
          : (isAr ? 'سيفقد كل الصلاحيات التي لا تمنحها له أدواره في المساحات.' : 'They lose every permission their workspace roles do not give them.')}
        actionLabel={asking.kind === 'add' ? (isAr ? 'جعله مالكاً' : 'Make owner') : (isAr ? 'إزالة المالك' : 'Remove owner')}
        onConfirm={async () => {
          const ok = await save(asking.kind === 'add' ? 'owner_add' : 'owner_remove', { user_id: asking.id });
          if (!ok) throw new Error(isAr ? 'لم يتم التغيير. حاول مرة أخرى.' : 'Nothing changed. Try again.');
          if (asking.kind === 'add') setOwner('');
          setAsking(null);
        }} />}

      <Panel title={isAr ? 'آخر التغييرات' : 'Recent changes'} hint={isAr ? 'كل تغيير على الأدوار والأعضاء والإعدادات يُسجل.' : 'Every change to roles, members and settings is logged.'}>
        {!config.audit.length ? <p className="text-sm text-(--standard-earth)">{isAr ? 'لا توجد تغييرات بعد.' : 'No changes yet.'}</p> : (
          <ul className="divide-y divide-sand/40 text-sm">
            {config.audit.map((a, i) => (
              <li key={i} className="flex justify-between gap-3 py-2">
                <span>{auditActionLabel(a.action, isAr)} · <span className="text-(--standard-earth)">{person(a.actor_user_id)}</span></span>
                <time className="text-sm text-(--standard-earth)" dateTime={a.at}>{new Date(a.at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
