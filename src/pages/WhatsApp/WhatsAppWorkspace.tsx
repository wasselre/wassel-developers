/**
 * The WhatsApp workspace «واتساب» (owner, 2026-12-15: WhatsApp is its own workspace, for both products, the staff
 * numbers of the Business solution and the official numbers; study part 1; docs/whatsapp/workspace.md). One route,
 * /whatsapp-workspace/:section, one section bar; each section opens by its own WhatsApp key (PAGE_GRANTS whatsapp_*)
 * and shows only when the company has its product's module. The database decides the rest. Sales keeps its own chat
 * section (/sales-workspace/whatsapp); the chats here are the same inbox under this workspace's address.
 */
import { lazy, Suspense, useRef, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useModules } from '@/lib/modules/useModules';
import { useAppStore } from '@/stores/appStore';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import WhatsAppLineBanner from '@/components/chat/WhatsAppLineBanner';
import { ChatsBasePathContext, WHATSAPP_CHATS_BASE } from '@/pages/Chats/chatsBasePath';
import WhatsAppLinesTab from '@/pages/Settings/components/WhatsAppLinesTab';
import { realPanel, useWhatsAppAccess, whatsappLinesParts } from '@/pages/Settings/WhatsAppSettingsPage';
import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
import { WHATSAPP_BASE } from '@/lib/whatsapp/navigation';
import AutomationsSection from './AutomationsSection';
import ConsentSection from './ConsentSection';
import UsageSection from './UsageSection';
import { WHATSAPP_SECTIONS } from './sections';
import { useInboxPlacement } from './useInboxPlacement';
// The workspace look (headings, buttons, colours) and the inbox's full-height frame are the Sales workspace's.
import '../Sales/sales.css';
import '../Sales/salesNav.css';
import '@/pages/Settings/settings.css';

const ChatsSplitPage = lazy(() => import('@/pages/Chats/ChatsSplitPage'));

/** The inbox fills the screen under the bar; its title is only for screen readers. */
function InboxFrame({ isAr, notice, children }: { isAr: boolean; notice?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  // An open conversation hides the header on a phone; back at the list it returns. A notice changes the height too.
  useInboxPlacement(ref, `${pathname}|${notice ?? ''}`);
  return <div ref={ref} className="app-sales-whatsapp flex flex-col min-h-0" dir={isAr ? 'rtl' : 'ltr'}>{children}</div>;
}

export default function WhatsAppWorkspace() {
  const params = useParams();
  const { state } = useLocation();
  const isAr = useAppStore((s) => s.language) === 'ar';
  const { on } = useModules();
  const can = useWhatsAppAccess();
  // The chats also need the chats record type. The inbox key opens their rows itself (own, team or all; migration
  // 20261225300000), so a role made here sees chats without Sales conversations.view.
  const chatsModelId = useAppStore((s) => s.models.find((model) => model.name === 'chats')?.id ?? '');
  const pages: Record<string, boolean> = {
    inbox: useCanAccessPage('whatsapp_inbox') && !!chatsModelId,
    campaigns: useCanAccessPage('whatsapp_campaigns'),
    templates: useCanAccessPage('whatsapp_templates'),
    automations: useCanAccessPage('whatsapp_automations'),
    consent: useCanAccessPage('whatsapp_consent'),
    usage: useCanAccessPage('whatsapp_usage'),
    lines: useCanAccessPage('whatsapp_lines'),
    settings: useCanAccessPage('whatsapp_settings'),
  };
  const canTeam = useCanAccessPage('settings_team');
  const configures = useAccessStore((s) => !!s.me && (s.me.is_owner || s.me.workspaces.some((w) => w.kind === 'whatsapp' && w.can_configure)));
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const waiting = !me && (status === 'idle' || status === 'loading');

  // What each section would draw for this person in this company: a section with nothing in it is not shown.
  const automations = { flows: can.flows && on('whatsapp_official'), assistant: can.assistant && on('ai_agent') };
  const { wassel, official } = whatsappLinesParts(can, realPanel);
  const tags = can.tags && on('whatsapp_official');
  const content: Record<string, boolean> = {
    inbox: true,
    campaigns: true,
    templates: true,
    automations: automations.flows || automations.assistant,
    consent: true,
    usage: true,
    lines: [...Object.values(wassel), ...Object.values(official)].some((part) => part.allowed),
    settings: tags || configures,
  };
  const access = Object.fromEntries(WHATSAPP_SECTIONS.map((s) => [s.id, pages[s.id] && content[s.id] && s.modules.some(on)]));
  const visible = WHATSAPP_SECTIONS.filter((s) => access[s.id]);

  // /whatsapp-workspace/inbox/:recordId is an open conversation in the chats section.
  const section = params.section ?? (params.recordId ? 'inbox' : undefined);
  const active = section && access[section] ? section : visible[0]?.id;
  // A link to a section this person may not open says so above the first one they may (as Brokers, UI-BW-3).
  const refused = !waiting && section && !access[section] ? WHATSAPP_SECTIONS.find((s) => s.id === section) : undefined;
  if (!waiting && active && section !== active) return <Navigate to={`${WHATSAPP_BASE}/${active}`} replace state={refused ? { refused: refused.id } : undefined} />;
  const refusedId = (state as { refused?: string } | null)?.refused;
  const notice = refusedId && refusedId !== active ? WHATSAPP_SECTIONS.find((s) => s.id === refusedId) : undefined;
  const tabs = visible.map((s) => ({ key: s.id, label: isAr ? s.label_ar : s.label_en, href: `${WHATSAPP_BASE}/${s.id}`, icon: s.icon }));
  const label = isAr ? 'أقسام واتساب' : 'WhatsApp sections';

  const refusedText = notice ? (isAr ? `لا تملك صلاحية «${notice.label_ar}».` : `You do not have access to “${notice.label_en}”.`) : undefined;

  if (active === 'inbox') return <InboxFrame isAr={isAr} notice={notice?.id}>
    <WorkspaceFrame label={label} tabs={tabs} active={active} title="hidden">
      {refusedText && <div className="shell-view-notice wa-inbox-notice" role="status"><p>{refusedText}</p></div>}
      <ChatsBasePathContext.Provider value={WHATSAPP_CHATS_BASE}><Suspense fallback={null}><ChatsSplitPage embedded /></Suspense></ChatsBasePathContext.Provider>
    </WorkspaceFrame>
  </InboxFrame>;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame label={label} tabs={tabs} active={active}>
      <div className="min-w-0 app-settings">
        {refusedText && <div className="shell-view-notice" role="status"><p>{refusedText}</p></div>}
        {active && <WhatsAppLineBanner className="rounded-xl my-3" />}
        {active === 'campaigns' && realPanel('broadcasts')}
        {active === 'templates' && realPanel('templates')}
        {active === 'consent' && <ConsentSection ar={isAr} />}
        {active === 'usage' && <UsageSection ar={isAr} />}
        {active === 'automations' && <AutomationsSection ar={isAr} flows={automations.flows} assistant={automations.assistant} />}
        {active === 'lines' && <WhatsAppLinesTab wassel={wassel} official={official} />}
        {active === 'settings' && <>
          {tags && <section className="settings-std__section">{realPanel('tags')}</section>}
          {configures && <WorkspacesSettings only="whatsapp" />}
          {!configures && <p className="settings-std__desc">
            {isAr ? 'أعضاء المساحة وأدوارها يضبطها من يدير مساحة واتساب.' : 'The workspace’s members and roles are set by whoever manages the WhatsApp workspace.'}
            {canTeam && <>{' '}<Link className="settings-std__link" to="/settings/team">{isAr ? 'الفريق والصلاحيات' : 'Team & access'}</Link></>}
          </p>}
        </>}
        {!active && !waiting && <p className="settings-std__empty">{isAr ? 'لا توجد أقسام متاحة لهذا الحساب في واتساب.' : 'No WhatsApp sections are available for this account.'}</p>}
      </div>
    </WorkspaceFrame>
  </div>;
}
