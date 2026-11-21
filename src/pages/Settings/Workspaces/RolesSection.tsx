import { useMemo, useState, useRef } from 'react';
import { Plus, Save, Trash2, ExternalLink } from 'lucide-react';
import type { CatalogEntry, GrantScope, RolePermission, Scope } from '@/lib/access/types';
import { scopeRank } from '@/lib/access/types';
import { builderKeyClosed } from '@/lib/isolation/builders';
import { keyRetired } from '@/lib/access/retired';
import { filterRoleCatalog } from '@/lib/modules/state';
import { useModules } from '@/lib/modules/useModules';
import { Panel, nameOf, useIsAr, type SectionProps } from './ui';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import '@/components/ui/standard/Frame.css';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { WsSelect } from './WorkspaceStandard';
import { usePeopleDraft, usePeopleTransient } from './peopleDrafts';
import { FollowedByLine, FollowsLine, useRoleLinks } from './roleLinks';
import { RoleSchedulePanel } from './SchedulePanels';

interface Draft { id: string | null; name_en: string; name_ar: string; description: string; permissions: Record<string, GrantScope> }
const blank: Draft = { id: null, name_en: '', name_ar: '', description: '', permissions: {} };

export default function RolesSection({ config, save, busy }: SectionProps) {
  const isAr = useIsAr(), phone = useNarrowScreen(), saving = useRef(false);
  const { modules } = useModules();
  const [selection, setSelected] = usePeopleDraft<string | null>(config.workspace.id, 'role-selection', config.roles[0]?.id ?? null, 'role-selection');
  const selected = selection && config.roles.some(role => role.id === selection) ? selection : null;
  const role = config.roles.find(item => item.id === selected);
  const initial: Draft = role ? { id: role.id, name_en: role.name_en, name_ar: role.name_ar, description: role.description ?? '', permissions: Object.fromEntries(role.permissions.map((p: RolePermission) => [p.key, p.scope])) } : blank;
  const [draft, setDraft, clearDraft] = usePeopleDraft(config.workspace.id, 'role:' + (selected ?? 'new'), initial, initial, 'workspace.roles.manage');
  const [deleting, setDeleting, confirmationCurrent] = usePeopleTransient<string | null>(config.workspace.id, null);
  const [saved, setSaved] = useState(false);
  const target = config.roles.find(item => item.id === deleting);
  const mine = config.my_permissions;
  const canManage = scopeRank(mine['workspace.roles.manage']) > 0;
  const links = useRoleLinks(config.workspace.id);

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
    if (saving.current || busy || !canManage) return;
    saving.current = true;
    try {
    const ok = await save('role_save', {
      id: draft.id, name_en: draft.name_en.trim(), name_ar: draft.name_ar.trim(), description: draft.description.trim() || null,
      permissions: Object.entries(draft.permissions).map(([key, scope]) => ({ key, scope })),
    });
    if (!ok) throw new UserFacingError(isAr ? 'لم يتأكد الحفظ. تحقّق من القيم الحالية قبل المحاولة مجدداً.' : 'The save was not confirmed. Check the current values before trying again.');
    setSaved(true);
    clearDraft();
    if (!draft.id) setSelected(null);
    } finally { saving.current = false; }
  };
  const saveAction = <Button tone={phone ? 'main' : 'secondary'} fullWidth={phone} icon={<Save size={20}/>} onClick={submit} busy={busy} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)} disabledReason={!draft.name_en.trim() ? isAr ? 'أدخل اسم الدور بالإنجليزية.' : 'Enter the role name in English.' : undefined}>{isAr ? 'حفظ الدور' : 'Save role'}</Button>;

  return (
    <div className="ws-role-editor grid lg:grid-cols-[260px_1fr] gap-5 items-start">
      <Panel title={isAr ? 'الأدوار' : 'Roles'} actions={canManage ? <IconButton onClick={() => setSelected(null)} label={isAr ? 'دور جديد' : 'New role'} icon={<Plus size={20}/>} /> : undefined}>
        <ul className="grid gap-1">
          {config.roles.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setSelected(r.id)}
                className={`w-full min-h-11 text-start px-3 py-2 rounded-xl text-base text-(--standard-earth) focus-visible:outline-2 focus-visible:outline-(--standard-copper) ${selected === r.id ? 'bg-(--standard-sand) font-bold' : 'bg-white'}`} aria-pressed={selected === r.id}>
                {nameOf(isAr, r)}
                <span className="block text-sm text-(--standard-earth) font-normal">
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
          {draft.id && <IconButton onClick={() => setDeleting(draft.id)} disabled={busy} label={isAr ? 'حذف' : 'Delete'} icon={<Trash2 size={20}/>} />}
          {!phone && saveAction}
        </> : undefined}>
        <div className="grid sm:grid-cols-2 gap-3 mb-5">
          <TextField label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'} value={draft.name_en} disabled={!canManage || busy} onChange={value => { setSaved(false); setDraft({ ...draft, name_en: value }); }} />
          <TextField label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'} value={draft.name_ar} dir="rtl" disabled={!canManage || busy} onChange={value => { setSaved(false); setDraft({ ...draft, name_ar: value }); }} />
          <div className="sm:col-span-2"><TextField label={isAr ? 'الوصف' : 'Description'} value={draft.description} disabled={!canManage || busy} onChange={value => { setSaved(false); setDraft({ ...draft, description: value }); }} /></div>
        </div>
        {groups.map((g) => (
          <div key={g.title} className="mb-4">
            <h3 className="text-xl font-bold text-(--standard-earth) mb-2">{g.title}</h3>
            <div className="divide-y divide-sand/40">
              {g.rows.map((c) => {
                const held = draft.permissions[c.key];
                const max = maxFor(c.key);
                const grantable = config.is_owner || max !== 'none';
                return (
                  <div key={c.key} className="grid gap-3 py-3">
                    <Tick label={<span title={c.key}>{isAr ? c.label_ar : c.label_en}{c.external && <ExternalLink size={20} className="inline ms-2 text-(--standard-earth)" aria-hidden="true" />}</span>}
                      description={c.external ? isAr ? 'إجراء خارج النظام' : 'Acts outside the app' : undefined}
                      checked={Boolean(held)} disabled={!canManage || busy || (!grantable && !held)} onChange={checked => { setSaved(false); toggle(c, checked); }} />
                    {c.scoped && held && <WsSelect label={isAr ? c.label_ar : c.label_en} value={held} disabled={!canManage || busy}
                      onChange={event => { setSaved(false); setDraft(d => ({ ...d, permissions: { ...d.permissions, [c.key]: event.target.value as GrantScope } })); }}>
                      {(['own', 'team', 'all'] as const).map(scope => <option key={scope} value={scope} disabled={!config.is_owner && scopeRank(scope) > scopeRank(max)}>{({ own: isAr ? 'الخاص' : 'Own', team: isAr ? 'الفريق' : 'Team', all: isAr ? 'الكل' : 'All' })[scope]}</option>)}
                    </WsSelect>}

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
          <p className="text-base text-(--standard-earth)">{isAr ? '«الفريق» هنا يعني فريقه في المبيعات.' : '“Team” here means the person’s Sales team.'}</p>
        )}
        {config.workspace.kind !== 'brokers' && !config.teams.length && Object.values(draft.permissions).includes('team') && (
          <p className="text-base text-(--standard-earth)">{isAr ? 'رؤية «الفريق» تعمل بعد إنشاء الفرق في تبويب الفرق.' : '"Team" visibility takes effect once teams exist (Teams tab).'}</p>
        )}
        {!phone && canManage && <div className="mt-4">{saveAction}</div>}
      </Panel>
      {phone && canManage && <><div aria-hidden="true" style={{height:72}}/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{saveAction}</div></div></>}
      <ConfirmAction open={!!target && canManage} onClose={() => setDeleting(null)} title={isAr ? 'حذف الدور' : 'Delete role'}
        consequence={isAr ? 'سيُحذف هذا الدور. سيفقده كل من يحمله.' : 'This role will be deleted. Everyone holding it loses it.'}
        typeToConfirm={target ? nameOf(isAr, target) : undefined} actionLabel={isAr ? 'حذف الدور' : 'Delete role'}
        onConfirm={async () => { if (!confirmationCurrent() || !target || busy || !canManage || !await save('role_delete', { id: target.id })) throw new UserFacingError(isAr ? 'لم يتأكد حذف الدور. تحقّق من النتيجة قبل المحاولة مجدداً.' : 'The role deletion was not confirmed. Check the result before trying again.'); setDeleting(null); setSelected(config.roles.find(item => item.id !== target.id)?.id ?? null); }} />
      {/* Sales: the role's default working week (who is on duty, docs/level-zero.md). */}
      {draft.id && config.workspace.kind === 'sales' && (
        <div className="lg:col-start-2"><RoleSchedulePanel workspaceId={config.workspace.id} roleId={draft.id} config={config} /></div>
      )}
    </div>
  );
}
