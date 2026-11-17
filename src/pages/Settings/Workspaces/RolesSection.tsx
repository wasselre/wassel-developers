import { useEffect, useMemo, useState } from 'react';
import { Plus, Save, Trash2, ExternalLink } from 'lucide-react';
import type { CatalogEntry, GrantScope, RolePermission, Scope } from '@/lib/access/types';
import { scopeRank } from '@/lib/access/types';
import { builderKeyClosed } from '@/lib/isolation/builders';
import { keyRetired } from '@/lib/access/retired';
import { filterRoleCatalog } from '@/lib/modules/state';
import { useModules } from '@/lib/modules/useModules';
import { Button, Field, Panel, ScopePicker, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import { FollowedByLine, FollowsLine, useRoleLinks } from './roleLinks';
import { RoleSchedulePanel } from './SchedulePanels';

interface Draft { id: string | null; name_en: string; name_ar: string; description: string; permissions: Record<string, GrantScope> }
const blank: Draft = { id: null, name_en: '', name_ar: '', description: '', permissions: {} };

export default function RolesSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr();
  const { modules } = useModules();
  const [selected, setSelected] = useState<string | null>(config.roles[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft>(blank);
  const mine = config.my_permissions;
  const canManage = scopeRank(mine['workspace.roles.manage']) > 0;
  const links = useRoleLinks(config.workspace.id);

  useEffect(() => {
    const role = config.roles.find((r) => r.id === selected);
    setDraft(role
      ? { id: role.id, name_en: role.name_en, name_ar: role.name_ar, description: role.description ?? '',
          permissions: Object.fromEntries(role.permissions.map((p: RolePermission) => [p.key, p.scope])) }
      : blank);
  }, [selected, config.roles]);

  const groups = useMemo(() => {
    const offered = filterRoleCatalog(config.catalog).filter((c) => !builderKeyClosed(c.key) && !keyRetired(c.key));
    const ws = offered.filter((c) => c.workspace_kind === 'any');
    const own = offered.filter((c) => c.workspace_kind === config.workspace.kind);
    return [
      { title: isAr ? 'هذه المساحة' : config.workspace.name_en, rows: own },
      { title: isAr ? 'إدارة المساحة' : 'Workspace administration', rows: ws },
    ];
  }, [config.catalog, config.workspace, isAr, modules]);

  const maxFor = (key: string): Scope => (config.is_owner ? 'all' : mine[key] ?? 'none');
  const toggle = (c: CatalogEntry, on: boolean) => setDraft((d) => {
    const next = { ...d.permissions };
    if (on) next[c.key] = c.scoped ? (maxFor(c.key) === 'none' ? 'own' : (maxFor(c.key) as GrantScope)) : 'all';
    else delete next[c.key];
    return { ...d, permissions: next };
  });

  const submit = async () => {
    const ok = await save('role_save', {
      id: draft.id, name_en: draft.name_en.trim(), name_ar: draft.name_ar.trim(), description: draft.description.trim() || null,
      permissions: Object.entries(draft.permissions).map(([key, scope]) => ({ key, scope })),
    });
    if (ok && !draft.id) setSelected(null);
  };
  const remove = async () => {
    if (!draft.id) return;
    if (!window.confirm(isAr ? 'حذف هذا الدور؟ سيفقده كل من يحمله.' : 'Delete this role? Everyone holding it loses it.')) return;
    if (await save('role_delete', { id: draft.id })) setSelected(config.roles.find((r) => r.id !== draft.id)?.id ?? null);
  };

  return (
    <div className="grid lg:grid-cols-[260px_1fr] gap-5 items-start">
      <Panel title={isAr ? 'الأدوار' : 'Roles'} actions={canManage ? <Button tone="secondary" onClick={() => setSelected(null)} label={isAr ? 'دور جديد' : 'New role'}><Plus size={15} /></Button> : undefined}>
        <ul className="grid gap-1">
          {config.roles.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setSelected(r.id)}
                className={`w-full text-start px-3 py-2 rounded-xl text-sm ${selected === r.id ? 'bg-copper/10 text-copper font-bold' : 'hover:bg-sand/20 text-charcoal'}`}>
                {nameOf(isAr, r)}
                <span className="block text-[11px] text-charcoal/45 font-normal">
                  {config.workspace.default_role_id === r.id ? (isAr ? 'الدور الافتراضي للجميع' : 'Default role for everyone') : `${r.member_count} ${isAr ? 'عضو' : r.member_count === 1 ? 'member' : 'members'}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title={draft.id ? nameOf(isAr, draft) || (isAr ? 'دور' : 'Role') : (isAr ? 'دور جديد' : 'New role')}
        hint={isAr ? 'حدد ما يستطيع الدور فعله ومقدار ما يراه. لا يمكنك منح صلاحية أو رؤية أوسع مما تملك.' : 'Tick what the role can do and pick how much it can see. You can only grant what you hold yourself.'}
        actions={canManage ? <>
          {draft.id && <Button tone="danger" onClick={() => void remove()} disabled={busy} label={isAr ? 'حذف' : 'Delete'}><Trash2 size={15} /></Button>}
          <Button onClick={() => void submit()} disabled={busy || !draft.name_en.trim()}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button>
        </> : undefined}>
        <div className="grid sm:grid-cols-2 gap-3 mb-5">
          <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={draft.name_en} disabled={!canManage} onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} /></Field>
          <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={draft.name_ar} disabled={!canManage} onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Field label={isAr ? 'الوصف' : 'Description'}><input className={inputClass} value={draft.description} disabled={!canManage} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field></div>
        </div>
        {groups.map((g) => (
          <div key={g.title} className="mb-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-charcoal/45 mb-1">{g.title}</p>
            <div className="divide-y divide-sand/40">
              {g.rows.map((c) => {
                const held = draft.permissions[c.key];
                const max = maxFor(c.key);
                const grantable = config.is_owner || max !== 'none';
                return (
                  <div key={c.key} className="flex items-center justify-between gap-3 py-2">
                    <label className="flex items-center gap-2.5 text-sm text-charcoal min-w-0">
                      <input type="checkbox" className="w-4 h-4 rounded-sm border-sand text-copper focus:ring-copper/30"
                        checked={Boolean(held)} disabled={!canManage || (!grantable && !held)} onChange={(e) => toggle(c, e.target.checked)} />
                      {/* The permission's code stays out of sight: support can still find it on hover. */}
                      <span className="min-w-0" title={c.key}>
                        {isAr ? c.label_ar : c.label_en}
                        {c.external && <ExternalLink size={12} className="inline ms-1.5 text-terracotta" aria-label={isAr ? 'إجراء خارج النظام' : 'Acts outside the app'} />}
                      </span>
                    </label>
                    {c.scoped && held && (
                      <ScopePicker label={isAr ? c.label_ar : c.label_en} value={held} max={config.is_owner ? 'all' : max as GrantScope | 'none'} disabled={!canManage}
                        onChange={(s) => setDraft((d) => ({ ...d, permissions: { ...d.permissions, [c.key]: s } }))} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {draft.id && <FollowsLine isAr={isAr} link={links.follows.find((l) => l.role_id === draft.id)} />}
        {draft.id && <FollowedByLine isAr={isAr} roleName={isAr ? draft.name_ar : draft.name_en} links={links.followed_by.filter((l) => l.role_id === draft.id)} />}
        {/* BW-2: a Brokers role's «الفريق» is the person's Sales team (the broker checks read Sales teams). */}
        {config.workspace.kind === 'brokers' && Object.values(draft.permissions).includes('team') && (
          <p className="text-xs text-charcoal/70">{isAr ? '«الفريق» هنا يعني فريقه في المبيعات.' : '“Team” here means the person’s Sales team.'}</p>
        )}
        {config.workspace.kind !== 'brokers' && !config.teams.length && Object.values(draft.permissions).includes('team') && (
          <p className="text-xs text-terracotta">{isAr ? 'رؤية «الفريق» تعمل بعد إنشاء الفرق في تبويب الفرق.' : '"Team" visibility takes effect once teams exist (Teams tab).'}</p>
        )}
      </Panel>
      {/* Sales: the role's default working week (who is on duty, docs/level-zero.md). */}
      {draft.id && config.workspace.kind === 'sales' && (
        <div className="lg:col-start-2"><RoleSchedulePanel workspaceId={config.workspace.id} roleId={draft.id} config={config} /></div>
      )}
    </div>
  );
}
