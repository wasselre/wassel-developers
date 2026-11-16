/**
 * Workspaces settings — members, roles (with Own / Team / All visibility),
 * teams, task types and workflows, capacity, and general settings for each
 * workspace. Every write goes through app_access_save, which re-checks the
 * caller's permissions and refuses grants beyond what the caller holds.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Megaphone, Handshake, Building2, Cpu, LayoutGrid, RefreshCw, KeyRound, Globe, ShoppingCart, Landmark, Scale, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { loadWorkspaceConfig, saveWorkspace } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import type { SaveAction, WorkspaceConfig, WorkspaceKind } from '@/lib/access/types';
import { Button, nameOf, useIsAr } from './ui';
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
import WhatsAppLineAlertsPanel from '@/pages/Settings/components/WhatsAppLineAlertsPanel';

/** The assistant has one home, Settings → WhatsApp → مساعد واتساب (BW-S7-13): this section points there. */
function AssistantHome() {
  const isAr = useIsAr();
  return (
    <section className="card p-5 space-y-3" dir={isAr ? 'rtl' : 'ltr'}>
      <h2 className="text-xl font-bold text-brand-shade">{isAr ? 'مساعد واتساب' : 'WhatsApp assistant'}</h2>
      <p className="text-base text-brand-earth">{isAr
        ? 'إعدادات المساعد في مكان واحد: الإعدادات ← واتساب ← مساعد واتساب.'
        : 'The assistant\'s settings are in one place: Settings → WhatsApp → WhatsApp assistant.'}</p>
      <Link to="/settings/whatsapp?tab=ai" className="inline-flex min-h-[44px] items-center rounded-xl border border-brand-earth/30 bg-white px-4 text-base font-bold text-brand-earth">
        {isAr ? 'فتح إعدادات المساعد' : 'Open the assistant settings'}
      </Link>
    </section>
  );
}

/** Icons a kind may name in app_workspace_kinds; anything else shows the plain grid. */
const KIND_ICONS: Record<string, LucideIcon> = {
  megaphone: Megaphone, handshake: Handshake, 'building-2': Building2, cpu: Cpu, 'layout-grid': LayoutGrid,
  'key-round': KeyRound, globe: Globe, 'shopping-cart': ShoppingCart, landmark: Landmark, scale: Scale, users: Users,
};
const SECTIONS = [
  { id: 'members', en: 'Members', ar: 'الأعضاء' },
  { id: 'roles', en: 'Roles', ar: 'الأدوار' },
  { id: 'teams', en: 'Teams', ar: 'الفرق' },
  { id: 'workflow', en: 'Task types & workflows', ar: 'أنواع المهام والمسارات' },
  { id: 'capacity', en: 'Capacity', ar: 'الطاقة اليومية' },
  { id: 'coverage', en: 'Coverage', ar: 'التغطية والدوام' },
  { id: 'assistant', en: 'WhatsApp assistant', ar: 'مساعد واتساب' },
  { id: 'test_numbers', en: 'Test numbers', ar: 'أرقام الاختبار' },
  { id: 'project_messages', en: 'Project messages', ar: 'رسائل المشاريع' },
  { id: 'reservation_form', en: 'Reservation form', ar: 'نموذج الحجز' },
  { id: 'brokers', en: 'Brokers & commission', ar: 'الوسطاء والعمولات' },
  { id: 'collections', en: 'Collections', ar: 'التحصيل' },
  { id: 'manager_board', en: 'Manager board', ar: 'لوحة المدير' },
  { id: 'line_alerts', en: 'WhatsApp line alerts', ar: 'تنبيهات خطوط واتساب' },
  { id: 'general', en: 'General', ar: 'عام' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];
/** Workspaces whose work is staffed by shifts (Level Zero). */
const COVERAGE_KINDS: WorkspaceKind[] = ['sales'];
/** Workspaces whose task types something runs: Sales' tasks and Marketing's production steps. Elsewhere those tabs would do nothing. */
const TASK_KINDS: WorkspaceKind[] = ['sales', 'marketing'];
/** Sections opened by a feature's own permission rather than by workspace administration. */
const SECTION_KEYS: Partial<Record<SectionId, string>> = { brokers: 'brokers.settings', collections: 'collections.settings', manager_board: 'board.settings.manage', assistant: 'assistant.view', line_alerts: 'connections.alerts.manage' };

/** `only` shows a single workspace without the picker (the Sales tab's settings). */
export default function WorkspacesSettings({ initialKind, only }: { initialKind?: WorkspaceKind; only?: WorkspaceKind } = {}) {
  const isAr = useIsAr();
  const { me, status, error: loadError, load } = useAccessStore();
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [section, setSection] = useState<SectionId>('members');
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

  if (status === 'error') return <p role="alert" className="text-sm text-red-600">{loadError}</p>;
  if (!me) return <p role="status" className="text-sm text-charcoal/50">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p>;
  if (!configurable.length) return <p className="text-sm text-charcoal/60">{isAr ? 'لا تملك صلاحية إعداد أي مساحة عمل.' : 'You cannot configure any workspace.'}</p>;

  const props = config ? { config, save, busy } : null;
  return (
    <div>
      {!only && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        {configurable.map((w) => {
          const Icon = KIND_ICONS[me.kinds?.find((k) => k.kind === w.kind)?.icon ?? ''] ?? LayoutGrid;
          const on = w.id === workspaceId;
          return (
            <button key={w.id} type="button" onClick={() => setWorkspaceId(w.id)} aria-pressed={on}
              className={`flex items-center gap-3 p-4 rounded-2xl border text-start transition ${on ? 'border-copper bg-copper/10 ring-2 ring-copper/20' : 'border-sand/60 bg-white hover:border-copper/40'}`}>
              <Icon size={22} className={on ? 'text-copper' : 'text-charcoal/50'} />
              <span className="font-bold text-sm text-charcoal">{nameOf(isAr, w)}</span>
            </button>
          );
        })}
      </div>}

      <div role="tablist" className="tab-row gap-1 border-b border-sand/50 mb-5">
        {SECTIONS.filter((s) => !['coverage', 'test_numbers', 'project_messages', 'reservation_form', 'brokers', 'collections', 'manager_board', 'assistant'].includes(s.id) || COVERAGE_KINDS.includes(config?.workspace.kind ?? 'marketing'))
          .filter((s) => (s.id !== 'workflow' && s.id !== 'capacity') || TASK_KINDS.includes(config?.workspace.kind ?? 'marketing'))
          .filter((s) => s.id !== 'line_alerts' || config?.workspace.kind === 'technical')
          .filter((s) => !SECTION_KEYS[s.id] || config?.is_owner || (config?.my_permissions[SECTION_KEYS[s.id]!] ?? 'none') !== 'none').map((s) => (
          <button key={s.id} role="tab" type="button" aria-selected={section === s.id} onClick={() => setSection(s.id)}
            className={`px-3.5 py-2 text-sm whitespace-nowrap border-b-2 -mb-px ${section === s.id ? 'border-copper text-copper font-bold' : 'border-transparent text-charcoal/60'}`}>
            {isAr ? s.ar : s.en}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
      {notice && !error && <p role="status" className="text-sm text-copper mb-4">{notice}</p>}
      {!props ? (
        <div className="flex items-center gap-3 text-sm text-charcoal/50">{isAr ? 'جارٍ تحميل الإعدادات…' : 'Loading settings…'}
          {error && workspaceId && <Button tone="secondary" onClick={() => void refresh(workspaceId)}><RefreshCw size={15} />{isAr ? 'إعادة المحاولة' : 'Retry'}</Button>}</div>
      ) : section === 'members' ? <MembersSection {...props} />
        : section === 'roles' ? <RolesSection {...props} />
        : section === 'teams' ? <TeamsSection {...props} />
        : section === 'workflow' && TASK_KINDS.includes(props.config.workspace.kind) ? <WorkflowSection {...props} />
        : section === 'capacity' && TASK_KINDS.includes(props.config.workspace.kind) ? <CapacitySection {...props} />
        : section === 'coverage' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <CoverageSection {...props} />
        : section === 'assistant' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <AssistantHome />
        : section === 'test_numbers' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <TestNumbersSection {...props} />
        : section === 'project_messages' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <ProjectMessagesSection {...props} />
        : section === 'reservation_form' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <ReservationFormSection {...props} />
        : section === 'brokers' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <BrokerRulesPanel />
        : section === 'collections' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <CollectionRulesPanel />
        : section === 'manager_board' && COVERAGE_KINDS.includes(props.config.workspace.kind) ? <ManagerBoardSection isAr={isAr} />
        : section === 'line_alerts' && props.config.workspace.kind === 'technical' ? <WhatsAppLineAlertsPanel />
        : <GeneralSection {...props} />}
    </div>
  );
}
