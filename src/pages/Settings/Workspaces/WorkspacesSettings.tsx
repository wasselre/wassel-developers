/**
 * Workspaces settings — members, roles (with Own / Team / All visibility),
 * teams, task types and workflows, capacity, and general settings for each
 * workspace. Every write goes through app_access_save, which re-checks the
 * caller's permissions and refuses grants beyond what the caller holds.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Megaphone, Handshake, Building2, Cpu, LayoutGrid, KeyRound, Globe, ShoppingCart, Landmark, Scale, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { loadWorkspaceConfig, saveWorkspace } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import type { SaveAction, WorkspaceConfig, WorkspaceKind } from '@/lib/access/types';
import { nameOf, useIsAr } from './ui';
import { Tabs } from '@/components/ui/standard/Tabs';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import SettingsSections, { type SettingsSection } from '../components/SettingsSections';
import '../settings.css';
import MembersSection from './MembersSection';
import RolesSection from './RolesSection';
import TeamsSection from './TeamsSection';
import WorkflowSection from './WorkflowSection';
import CapacitySection from './CapacitySection';
import GeneralSection from './GeneralSection';
import CoverageSection from './CoverageSection';
import TestNumbersSection from './TestNumbersSection';
import ProjectMessagesSection from './ProjectMessagesSection';
import ReservationFormSection from './ReservationFormSection';
import { BrokerRulesPanel, CollectionRulesPanel } from '@/pages/Sales/Brokers/RulesPanels';
import ManagerBoardSection from './ManagerBoardSection';

/** Icons a kind may name in app_workspace_kinds; anything else shows the plain grid. */
const KIND_ICONS: Record<string, LucideIcon> = {
  megaphone: Megaphone, handshake: Handshake, 'building-2': Building2, cpu: Cpu, 'layout-grid': LayoutGrid,
  'key-round': KeyRound, globe: Globe, 'shopping-cart': ShoppingCart, landmark: Landmark, scale: Scale, users: Users,
};
const SECTIONS = [
  { id: 'members', en: 'Members', ar: 'الأعضاء' },
  { id: 'teams', en: 'Teams', ar: 'الفرق' },
  { id: 'roles', en: 'Roles', ar: 'الأدوار' },
  { id: 'workflow', en: 'Task types & workflows', ar: 'أنواع المهام والمسارات' },
  { id: 'capacity', en: 'Capacity', ar: 'الطاقة اليومية' },
  { id: 'coverage', en: 'Coverage', ar: 'التغطية والدوام' },
  { id: 'project_messages', en: 'Project messages', ar: 'رسائل المشاريع' },
  { id: 'reservation_form', en: 'Reservation form', ar: 'نموذج الحجز' },
  { id: 'manager_board', en: 'Manager board', ar: 'لوحة المدير' },
  { id: 'brokers', en: 'Brokers & commission', ar: 'الوسطاء والعمولات' },
  { id: 'collections', en: 'Collections', ar: 'التحصيل' },
  { id: 'test_numbers', en: 'Test numbers', ar: 'أرقام الاختبار' },
  { id: 'general', en: 'Workspace', ar: 'المساحة' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * Fifteen tabs became at most five groups of sections (owner, 17 Nov 2026: fewer, simpler settings). The WhatsApp
 * assistant and the WhatsApp line alerts have one home each, Settings → WhatsApp; here they are links under «عام».
 */
const GROUPS: Array<{ id: string; ar: string; en: string; sections: SectionId[] }> = [
  { id: 'people', ar: 'الأعضاء والفرق', en: 'Members and teams', sections: ['members', 'teams'] },
  { id: 'roles', ar: 'الأدوار والصلاحيات', en: 'Roles and permissions', sections: ['roles'] },
  { id: 'work', ar: 'المهام والدوام', en: 'Tasks and hours', sections: ['workflow', 'capacity', 'coverage'] },
  { id: 'selling', ar: 'البيع', en: 'Selling', sections: ['project_messages', 'reservation_form', 'manager_board', 'brokers', 'collections', 'test_numbers'] },
  { id: 'general', ar: 'عام', en: 'General', sections: ['general'] },
];
/** Workspaces whose work is staffed by shifts (Level Zero). */
const COVERAGE_KINDS: WorkspaceKind[] = ['sales'];
/** Workspaces whose task types something runs: Sales' tasks and Marketing's production steps. Elsewhere those tabs would do nothing. */
const TASK_KINDS: WorkspaceKind[] = ['sales', 'marketing'];
/** Sections and links opened by a feature's own permission rather than by workspace administration. */
const SECTION_KEYS: Partial<Record<SectionId | 'assistant' | 'line_alerts', string>> = { brokers: 'brokers.settings', collections: 'collections.settings', manager_board: 'board.settings.manage', assistant: 'assistant.view', line_alerts: 'connections.alerts.manage' };
const SALES_ONLY: SectionId[] = ['coverage', 'test_numbers', 'project_messages', 'reservation_form', 'brokers', 'collections', 'manager_board'];

/** `only` shows a single workspace without the picker (the Sales tab's settings). */
export default function WorkspacesSettings({ initialKind, only }: { initialKind?: WorkspaceKind; only?: WorkspaceKind } = {}) {
  const isAr = useIsAr();
  const { me, status, error: loadError, load } = useAccessStore();
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [config, setConfig] = useState<WorkspaceConfig | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { void load(); }, [load]);
  const configurable = (me?.workspaces ?? []).filter((w) => w.can_configure && (!only || w.kind === only));
  useEffect(() => {
    if (!workspaceId && configurable.length) setWorkspaceId((configurable.find((w) => w.kind === (only ?? initialKind)) ?? configurable[0]!).id);
  }, [configurable, workspaceId, initialKind, only]);

  const refresh = useCallback(async (id: string) => {
    setError('');
    try { setConfig(await loadWorkspaceConfig(id)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { if (workspaceId) { setConfig(null); void refresh(workspaceId); } }, [workspaceId, refresh]);

  const save = useCallback(async (action: SaveAction, payload: Record<string, unknown>) => {
    if (!workspaceId) return false;
    setBusy(true); setError(''); setNotice('');
    try {
      setConfig(await saveWorkspace(workspaceId, action, payload));
      setNotice(isAr ? 'تم الحفظ.' : 'Saved.');
      void load(true); // own permissions may have changed
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally { setBusy(false); }
  }, [workspaceId, isAr, load]);

  if (status === 'error') return <FailedState message={loadError || (isAr ? 'تعذّر تحميل الصلاحيات.' : 'Access could not be loaded.')} onRetry={() => load(true)} />;
  if (!me) return <LoadingShapes variant="form" label={isAr ? 'جارٍ التحميل' : 'Loading'} />;
  if (!configurable.length) return <p className="settings-std__empty">{isAr ? 'لا تملك صلاحية إعداد أي مساحة عمل. يمنحها مالك النظام من «الفريق والصلاحيات».' : 'You cannot configure any workspace. A system owner grants it from Team and access.'}</p>;

  const allowed = (id: SectionId | 'assistant' | 'line_alerts', c: WorkspaceConfig) => {
    const key = SECTION_KEYS[id];
    return !key || c.is_owner || (c.my_permissions[key] ?? 'none') !== 'none';
  };
  const shows = (id: SectionId, c: WorkspaceConfig) => {
    const kind = c.workspace.kind;
    if (SALES_ONLY.includes(id) && !COVERAGE_KINDS.includes(kind)) return false;
    if ((id === 'workflow' || id === 'capacity') && !TASK_KINDS.includes(kind)) return false;
    return allowed(id, c);
  };
  const renderSection = (id: SectionId, p: { config: WorkspaceConfig; save: typeof save; busy: boolean }) => {
    switch (id) {
      case 'members': return <MembersSection {...p} />;
      case 'teams': return <TeamsSection {...p} />;
      case 'roles': return <RolesSection {...p} />;
      case 'workflow': return <WorkflowSection {...p} />;
      case 'capacity': return <CapacitySection {...p} />;
      case 'coverage': return <CoverageSection {...p} />;
      case 'project_messages': return <ProjectMessagesSection {...p} />;
      case 'reservation_form': return <ReservationFormSection {...p} />;
      case 'manager_board': return <ManagerBoardSection isAr={isAr} />;
      case 'brokers': return <BrokerRulesPanel />;
      case 'collections': return <CollectionRulesPanel />;
      case 'test_numbers': return <TestNumbersSection {...p} />;
      case 'general': return <>
        <GeneralSection {...p} />
        <ElsewhereLinks assistant={COVERAGE_KINDS.includes(p.config.workspace.kind) && allowed('assistant', p.config)}
          lineAlerts={p.config.workspace.kind === 'technical' && allowed('line_alerts', p.config)} />
      </>;
    }
  };

  const props = config ? { config, save, busy } : null;
  const groups = props ? GROUPS
    .map((g) => ({ ...g, sections: g.sections.filter((id) => shows(id, props.config)) }))
    .filter((g) => g.sections.length > 0) : [];
  const activeGroup = groups.find((g) => g.id === params.get('group')) ?? groups[0];
  const selectGroup = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('group', id);
    next.delete('section');
    setParams(next, { replace: true });
  };
  const groupContent = (g: (typeof groups)[number]) => props && (
    <SettingsSections label={isAr ? g.ar : g.en} focus={g.id === activeGroup?.id ? params.get('section') : null}
      sections={g.sections.map((id): SettingsSection => {
        const meta = SECTIONS.find((x) => x.id === id)!;
        return { id, page: 'settings_team', ar: meta.ar, en: meta.en, render: () => renderSection(id, props) };
      })} />
  );
  const workspaceName = config ? nameOf(isAr, config.workspace) : '';
  return (
    <div className="settings-std">
      {!only && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" role="group" aria-label={isAr ? 'مساحة العمل' : 'Workspace'}>
        {configurable.map((w) => {
          const Icon = KIND_ICONS[me.kinds?.find((k) => k.kind === w.kind)?.icon ?? ''] ?? LayoutGrid;
          const on = w.id === workspaceId;
          return (
            <button key={w.id} type="button" onClick={() => { setWorkspaceId(w.id); const next = new URLSearchParams(params); next.delete('group'); next.delete('section'); setParams(next, { replace: true }); }} aria-pressed={on}
              className={`flex items-center gap-3 min-h-[56px] px-4 rounded-2xl border text-start transition ${on ? 'border-[#B8734F] bg-[#E8D9C0] ring-2 ring-[#B8734F]/30' : 'border-[rgba(107,66,38,0.20)] bg-white hover:border-[rgba(107,66,38,0.30)]'}`}>
              <Icon size={20} aria-hidden="true" className="text-[#B8734F] shrink-0" />
              <span className="font-bold text-base text-[#302820] min-w-0">{nameOf(isAr, w)}</span>
            </button>
          );
        })}
      </div>}

      {error && props && <FailureBanner message={isAr ? `لم يُحفظ التغيير: ${error}. ما كتبته ما زال هنا.` : `The change was not saved: ${error}. What you typed is still here.`} attempt={1} onClose={() => setError('')} />}
      {notice && !error && <p role="status" className="text-base font-bold text-[#2F5634]">{notice}</p>}
      {!props ? (
        error && workspaceId
          ? <FailedState message={isAr ? 'تعذّر تحميل إعدادات المساحة.' : 'The workspace settings could not be loaded.'} onRetry={() => refresh(workspaceId)} />
          : <LoadingShapes variant="form" label={isAr ? 'جارٍ تحميل الإعدادات' : 'Loading settings'} />
      ) : groups.length === 1 || !activeGroup ? (
        activeGroup ? groupContent(activeGroup) : null
      ) : (
        <Tabs label={isAr ? `إعدادات ${workspaceName}` : `${workspaceName} settings`} selectedKey={activeGroup.id} onChange={selectGroup}
          items={groups.map((g) => ({ key: g.id, label: isAr ? g.ar : g.en, content: groupContent(g) }))} />
      )}
    </div>
  );
}

/** Settings that live elsewhere, linked from «عام» so each has one home. */
function ElsewhereLinks({ assistant, lineAlerts }: { assistant: boolean; lineAlerts: boolean }) {
  const isAr = useIsAr();
  if (!assistant && !lineAlerts) return null;
  return (
    <section className="settings-std__empty" aria-label={isAr ? 'في صفحة واتساب' : 'On the WhatsApp page'}>
      <h3 className="settings-std__section-title">{isAr ? 'في صفحة واتساب' : 'On the WhatsApp page'}</h3>
      <p className="settings-std__desc" style={{ margin: '4px 0 12px' }}>{isAr ? 'هذه الإعدادات لها مكان واحد: الإعدادات ← واتساب.' : 'These settings have one place: Settings → WhatsApp.'}</p>
      <div className="settings-std__links">
        {assistant && <Link className="settings-std__link" to="/settings/whatsapp?tab=ai">{isAr ? 'فتح إعدادات مساعد واتساب' : 'Open the WhatsApp assistant settings'}</Link>}
        {lineAlerts && <Link className="settings-std__link" to="/settings/whatsapp?tab=lines&section=alerts">{isAr ? 'فتح تنبيهات خطوط واتساب' : 'Open the WhatsApp line alerts'}</Link>}
      </div>
    </section>
  );
}
