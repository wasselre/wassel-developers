/**
 * Workspaces settings — members, roles (with Own / Team / All visibility),
 * teams, task types and workflows, capacity, and general settings for each
 * workspace. Every write goes through app_access_save, which re-checks the
 * caller's permissions and refuses grants beyond what the caller holds.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, Megaphone, Handshake, Building2, Cpu, LayoutGrid, KeyRound, Globe, ShoppingCart, Landmark, Scale, Users, MessageCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { loadWorkspaceConfig, saveWorkspace } from '@/lib/access/client';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import type { SaveAction, WorkspaceConfig, WorkspaceKind } from '@/lib/access/types';
import './workspaceStandard.css';
import { nameOf, useIsAr } from './ui';
import { settingsFailureMessage } from './WorkspaceStandard';
export { workspaceSettingsHref } from './workspaceHref';
import { Tabs } from '@/components/ui/standard/Tabs';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import SettingsSections, { type SettingsSection } from '../components/SettingsSections';
import '../settings.css';
import MembersSection from './MembersSection';
import { peopleAuthorityIsCurrent, usePeopleAuthority } from './peopleDrafts';
import RolesSection from './RolesSection';
import TeamsSection from './TeamsSection';
import WorkflowSection from './WorkflowSection';
import CapacitySection from './CapacitySection';
import GeneralSection from './GeneralSection';
import CoverageSection from './CoverageSection';
import TestNumbersSection from './TestNumbersSection';
import ProjectMessagesSection from './ProjectMessagesSection';
import ReservationFormSection from './ReservationFormSection';
import { MoneyRules } from '@/pages/Sales/Deals/MoneyRules';
import { CollectionRulesPanel } from '@/pages/Sales/Brokers/RulesPanels';
import ManagerBoardSection from './ManagerBoardSection';
import { SourceRuleSection } from '@/pages/Sales/components/SourceRuleSection';

/** Icons a kind may name in app_workspace_kinds; anything else shows the plain grid. */
const KIND_ICONS: Record<string, LucideIcon> = {
  megaphone: Megaphone, handshake: Handshake, 'building-2': Building2, cpu: Cpu, 'layout-grid': LayoutGrid,
  'key-round': KeyRound, globe: Globe, 'shopping-cart': ShoppingCart, landmark: Landmark, scale: Scale, users: Users,
  'message-circle': MessageCircle,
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
  { id: 'collections', en: 'Collections', ar: 'التحصيل' },
  { id: 'client_money', en: 'Client’s money', ar: 'مبلغ العميل' },
  { id: 'test_numbers', en: 'Test numbers', ar: 'أرقام الاختبار' },
  { id: 'client_source', en: 'Client source', ar: 'مصدر العميل' },
  { id: 'general', en: 'Workspace', ar: 'المساحة' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * Fifteen tabs became at most five groups of sections (owner, 17 Nov 2026: fewer, simpler settings). The WhatsApp
 * assistant and the WhatsApp line alerts have one home each, Settings → WhatsApp; here they are links under «عام».
 */
const GROUPS: Array<{ id: string; ar: string; en: string; shortAr: string; shortEn: string; sections: SectionId[] }> = [
  { id: 'people', shortAr: 'الأعضاء', shortEn: 'Members', ar: 'الأعضاء والفرق', en: 'Members and teams', sections: ['members', 'teams'] },
  { id: 'roles', shortAr: 'الأدوار', shortEn: 'Roles', ar: 'الأدوار والصلاحيات', en: 'Roles and permissions', sections: ['roles'] },
  { id: 'work', shortAr: 'المهام', shortEn: 'Tasks', ar: 'المهام والدوام', en: 'Tasks and hours', sections: ['workflow', 'capacity', 'coverage'] },
  { id: 'selling', shortAr: 'البيع', shortEn: 'Selling', ar: 'البيع', en: 'Selling', sections: ['project_messages', 'reservation_form', 'manager_board', 'collections', 'client_money', 'client_source', 'test_numbers'] },
  { id: 'general', shortAr: 'عام', shortEn: 'General', ar: 'عام', en: 'General', sections: ['general'] },
];
/** Workspaces whose work is staffed by shifts (Level Zero). */
const COVERAGE_KINDS: WorkspaceKind[] = ['sales'];
/** Workspaces whose task types something runs: Sales' tasks and Marketing's production steps. Elsewhere those tabs would do nothing. */
const TASK_KINDS: WorkspaceKind[] = ['sales', 'marketing'];
/** Sections and links opened by a feature's own permission rather than by workspace administration. */
const SECTION_KEYS: Partial<Record<SectionId, string>> = { collections: 'collections.settings', client_money: 'refunds.settings', manager_board: 'board.settings.manage', client_source: 'clients.source_rule' };
const NO_TEAMS_KINDS: WorkspaceKind[] = ['brokers', 'whatsapp'];
const SALES_ONLY: SectionId[] = ['coverage', 'test_numbers', 'client_source', 'project_messages', 'reservation_form', 'collections', 'client_money', 'manager_board'];

/**
 * One workspace's settings. `only` fixes the workspace (Sales → الإعدادات); otherwise `?workspace=<kind>` names it and,
 * without it, the list of workspaces this person may configure is shown, each opening its own page (owner decision
 * after round 1: one tab row, and a reload or a shared link opens the same workspace).
 */
type WorkspaceSettingsProps = { only?: WorkspaceKind; initialKind?: WorkspaceKind };
export default function WorkspacesSettings(props: WorkspaceSettingsProps = {}) {
  const authority = usePeopleAuthority();
  const [params] = useSearchParams();
  const workspace = props.only ?? params.get('workspace') ?? props.initialKind ?? '';
  return <WorkspaceSettingsScope key={`${authority}:${workspace}`} {...props} authority={authority} />;
}

function WorkspaceSettingsScope({ only, initialKind, authority }: WorkspaceSettingsProps & { authority: number }) {
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const { me, status, error: loadError, load } = useAccessStore();
  const [params, setParams] = useSearchParams();
  const [config, setConfig] = useState<WorkspaceConfig | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true), readTicket = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; readTicket.current++; }; }, []);
  const canBrokerRules = useHas('brokers', 'brokerage.settings');
  // The assistant and the line alerts live in the WhatsApp workspace (owner, 2026-12-15), under its own keys.
  const canAssistant = useHas('whatsapp', 'whatsapp.assistant.view');
  const canLineAlerts = useHas('whatsapp', 'whatsapp.alerts.recipients');

  useEffect(() => { void load(); }, [load]);
  const configurable = (me?.workspaces ?? []).filter((w) => w.can_configure);
  // `initialKind` opens that workspace when the address names none (Marketing → Settings → Team).
  const wanted = only ?? params.get('workspace') ?? initialKind ?? null;
  const chosen = wanted ? configurable.find((w) => w.kind === wanted || w.id === wanted) ?? null : null;
  const workspaceId = chosen?.id ?? null;
  const currentWorkspace = useRef(workspaceId);
  currentWorkspace.current = workspaceId;

  const refresh = useCallback(async (id: string) => {
    if (!mounted.current || !peopleAuthorityIsCurrent(authority) || currentWorkspace.current !== id) return;
    const request = ++readTicket.current;
    const current = () => mounted.current && request === readTicket.current && peopleAuthorityIsCurrent(authority) && currentWorkspace.current === id;
    setError('');
    try {
      const next = await loadWorkspaceConfig(id);
      if (current()) setConfig(next);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
    }
  }, [authority]);
  useEffect(() => { if (workspaceId) { setConfig(null); void refresh(workspaceId); } }, [workspaceId, refresh]);

  const save = useCallback(async (action: SaveAction, payload: Record<string, unknown>) => {
    const current = () => mounted.current && peopleAuthorityIsCurrent(authority) && currentWorkspace.current === workspaceId;
    if (!workspaceId || !current()) return false;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await saveWorkspace(workspaceId, action, payload);
      if (!current()) return false;
      setConfig(next);
      setNotice(isAr ? 'تم الحفظ.' : 'Saved.');
      void load(true); // own permissions may have changed
      return true;
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally { if (current()) setBusy(false); }
  }, [workspaceId, authority, isAr, load]);

  if (status === 'error') return <FailedState message={loadError || (isAr ? 'تعذّر تحميل الصلاحيات.' : 'Access could not be loaded.')} onRetry={() => load(true)} />;
  if (!me) return <LoadingShapes variant="form" label={isAr ? 'جارٍ التحميل' : 'Loading'} />;
  if (!configurable.length) return <p className="settings-std__empty">{isAr ? 'لا تملك صلاحية إعداد أي مساحة عمل. يمنحها مالك النظام من «الفريق والصلاحيات».' : 'You cannot configure any workspace. A system owner grants it from Team & access.'}</p>;

  if (!chosen) return <WorkspaceList workspaces={configurable} kinds={me.kinds ?? []} />;

  const allowed = (id: SectionId, c: WorkspaceConfig) => {
    const key = SECTION_KEYS[id];
    return !key || c.is_owner || (c.my_permissions[key] ?? 'none') !== 'none';
  };
  const shows = (id: SectionId, c: WorkspaceConfig) => {
    const kind = c.workspace.kind;
    if (SALES_ONLY.includes(id) && !COVERAGE_KINDS.includes(kind)) return false;
    if ((id === 'workflow' || id === 'capacity') && !TASK_KINDS.includes(kind)) return false;
    // Brokers has no teams: its roles follow Sales (migration 20261117900000_brokers_follow_sales.sql).
    if (id === 'teams' && NO_TEAMS_KINDS.includes(kind)) return false;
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
      case 'collections': return <CollectionRulesPanel />;
      case 'client_money': return <MoneyRules />;
      case 'test_numbers': return <TestNumbersSection {...p} />;
      case 'client_source': return <SourceRuleSection />;
      case 'general': return <>
        <GeneralSection {...p} />
        <ElsewhereLinks brokerRules={COVERAGE_KINDS.includes(p.config.workspace.kind) && canBrokerRules}
          assistant={COVERAGE_KINDS.includes(p.config.workspace.kind) && canAssistant}
          lineAlerts={p.config.workspace.kind === 'technical' && canLineAlerts} />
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

      {error && props && <FailureBanner message={settingsFailureMessage(error, isAr, 'save')} attempt={1} onClose={() => setError('')} />}
      {notice && !error && <p role="status" className="text-base font-bold text-[#2F5634]">{notice}</p>}
      {!props ? (
        error && workspaceId
          ? <FailedState message={isAr ? 'تعذّر تحميل إعدادات المساحة.' : 'The workspace settings could not be loaded.'} onRetry={() => refresh(workspaceId)} />
          : <LoadingShapes variant="form" label={isAr ? 'جارٍ تحميل الإعدادات' : 'Loading settings'} />
      ) : groups.length === 1 || !activeGroup ? (
        activeGroup ? groupContent(activeGroup) : null
      ) : (
        <Tabs label={isAr ? `إعدادات ${workspaceName}` : `${workspaceName} settings`} selectedKey={activeGroup.id} onChange={selectGroup}
          items={groups.map((g) => ({ key: g.id, label: narrow ? (isAr ? g.shortAr : g.shortEn) : (isAr ? g.ar : g.en), content: groupContent(g) }))} />
      )}
    </div>
  );
}

/** Settings that live elsewhere, linked from «عام» so each has one home. */
function ElsewhereLinks({ assistant, lineAlerts, brokerRules = false }: { assistant: boolean; lineAlerts: boolean; brokerRules?: boolean }) {
  const isAr = useIsAr();
  if (!assistant && !lineAlerts && !brokerRules) return null;
  return (
    <section className="settings-std__empty" aria-label={isAr ? 'إعدادات في مكان آخر' : 'Settings kept elsewhere'}>
      <h3 className="settings-std__section-title">{isAr ? 'إعدادات في مكان آخر' : 'Settings kept elsewhere'}</h3>
      <p className="settings-std__desc" style={{ margin: '4px 0 12px' }}>{isAr ? 'لكل منها مكان واحد، وهذه روابط إليه.' : 'Each has one place; these link to it.'}</p>
      <div className="settings-std__links">
        {assistant && <Link className="settings-std__link" to="/whatsapp-workspace/automations?view=assistant">{isAr ? 'إعدادات مساعد واتساب في مساحة واتساب' : 'WhatsApp assistant settings: WhatsApp workspace'}</Link>}
        {brokerRules && <Link className="settings-std__link" to="/brokers-workspace/rules">{isAr ? 'قواعد الوسطاء في مساحة الوسطاء ← القواعد' : 'Broker rules: Brokers workspace → Rules'}</Link>}
        {lineAlerts && <Link className="settings-std__link" to="/whatsapp-workspace/lines?section=alerts">{isAr ? 'تنبيهات خطوط واتساب في مساحة واتساب ← الخطوط' : 'WhatsApp line alerts: WhatsApp workspace → Lines'}</Link>}
      </div>
    </section>
  );
}

/** The workspaces this person may configure; each opens its own settings page (`?workspace=<kind>`). */
function WorkspaceList({ workspaces, kinds }: { workspaces: Array<{ id: string; kind: WorkspaceKind; name_en: string; name_ar: string }>; kinds: Array<{ kind: WorkspaceKind; icon: string }> }) {
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const [params] = useSearchParams();
  const link = (kind: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'workspaces');
    next.set('workspace', kind);
    next.delete('group'); next.delete('section');
    return `?${next}`;
  };
  return (
    <div className={`settings-std${narrow ? ' settings-std--phone' : ''}`}>
      <section className="settings-std__group" aria-labelledby="settings-workspaces-title">
        <div className="settings-std__group-head"><h2 id="settings-workspaces-title">{isAr ? 'مساحات العمل' : 'Workspaces'}</h2></div>
        <p className="settings-std__hint">{isAr ? 'لكل مساحة أعضاؤها وأدوارها وطريقة عملها. افتح مساحة لضبطها.' : 'Each workspace has its own members, roles and way of working. Open one to set it up.'}</p>
        <ul className="settings-std__rows">
          {workspaces.map((w) => {
            const Icon = KIND_ICONS[kinds.find((k) => k.kind === w.kind)?.icon ?? ''] ?? LayoutGrid;
            return (
              <li key={w.id}>
                <Link to={link(w.kind)} className="settings-std__row">
                  <span className="settings-std__icon"><Icon aria-hidden="true" /></span>
                  <span className="settings-std__text">
                    <span className="settings-std__name">{nameOf(isAr, w)}</span>
                    <span className="settings-std__desc">{isAr ? 'الأعضاء والأدوار والإعدادات' : 'Members, roles and settings'}</span>
                  </span>
                  <ChevronRight className="settings-std__chevron" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
