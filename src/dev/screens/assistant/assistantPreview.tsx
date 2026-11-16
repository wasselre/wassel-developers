import React from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantSettingsScreen, emptyAgentFeed, type AgentFeed, type AgentSettings, type Changes, type Draft } from '@/pages/Settings/WhatsAppAssistant/AssistantScreen';
import { AI_FACTS, readAgentSettings } from '@/pages/Settings/WhatsAppAiPage';
import { DEFAULT_ASSISTANT_SETTINGS } from '@/lib/whatsappAgent/settings';
import { rulesPayload } from '@/lib/whatsappAgent/rules';
import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The assistant settings preview is development-only.');

/*
 * The WhatsApp assistant's settings (Settings → WhatsApp → «مساعد واتساب») on sample data.
 *   ?lang=en                 English
 *   ?access=view             a role with assistant.view only (everything shows, nothing changes)
 *   ?access=manage           assistant.manage without assistant.rules or assistant.stop
 *   ?feed=1                  items waiting for the team
 *   ?save=fail               the save fails (the banner, the draft kept)
 *   ?projects=none           no project yet (the empty state)
 *   ?stopped=1               the emergency stop is on
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 * Each save is kept in window.__assistantPreviewSaves for the rendered check.
 */
const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const ar = language === 'ar';
const access = params.get('access');

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
useAppStore.setState({ language } as never);
document.documentElement.lang = language;
document.documentElement.dir = ar ? 'rtl' : 'ltr';

const project = (id: string, name: string, enabled: boolean) => ({
  id, name, enabled,
  knowledge: { city: ar ? 'الرياض' : 'Riyadh', district: ar ? 'حي تجريبي' : 'Sample district', readiness: ar ? 'جاهز' : 'Ready', faq: ar ? 'إجابات معتمدة للعرض فقط.' : 'Reviewed answers, sample only.' },
  assets: [{ id: `${id}-f1`, name: ar ? 'كتيب المشروع.pdf' : 'Project brochure.pdf' }, { id: `${id}-f2`, name: ar ? 'مخطط الدور.png' : 'Floor plan.png' }],
});
const base = readAgentSettings({
  policy: { ...DEFAULT_ASSISTANT_SETTINGS, mode: 'test', test_phones: ['+966500000001'], schedule_mode: 'outside_hours', work_days: [7, 1, 2, 3, 4], start_hour: 9, end_hour: 18, max_turns: 20, version: 3, runtime_enabled: params.get('stopped') !== '1',
    handover: { ...DEFAULT_ASSISTANT_SETTINGS.handover, triggers: [...DEFAULT_ASSISTANT_SETTINGS.handover.triggers, 'high_budget'], budget_line: 3000000 } },
  projects: params.get('projects') === 'none' ? [] : [project('sample-1', ar ? 'مشروع العرض الأول' : 'Sample project one', true), project('sample-2', ar ? 'مشروع العرض الثاني' : 'Sample project two', false)],
  company: { ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة تجريبية', display_name_en: 'Sample Developer' },
  people: [{ id: 'person-1', name_ar: 'عضو تجريبي', name_en: 'Sample member' }],
  line_ready: true,
  can_manage: access !== 'view',
  can_try: false,
  rules: { rules: { broker: { words: [ar ? 'مكتب تسويق' : 'marketing office'] } }, version: 2 },
  followup_wording: {
    check_in_ar: 'السلام عليكم، ما زلنا في خدمتك في {{company}}. هل ما زلت تبحث عن عقار؟', check_in_en: 'Hello from {{company}}. Are you still looking for a home? We are here to help.',
    last_ar: 'السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.', last_en: 'Hello, this is our last follow-up message. We are here whenever you need us.',
  },
  can_rules: !access,
  can_stop: !access,
});
const feed: AgentFeed = params.get('feed') === '1' ? {
  review: [{ id: 'r1', kind: 'question', client_id: 'c1', status: 'open', payload: { question: ar ? 'هل يشمل السعر المطبخ؟' : 'Does the price include the kitchen?' } },
    { id: 'r2', kind: 'handoff', client_id: 'c2', status: 'open', payload: { note: ar ? 'العميل طلب التحدث مع موظف.' : 'The customer asked for a person.' } }],
  conversations: [{ session: 's', chat_wid: 'w', client_id: 'c1', status: 'active', turns: 4 }], deliveries: [], jobs: [],
} : emptyAgentFeed;

const saves: unknown[] = [];
(window as unknown as { __assistantPreviewSaves: unknown[] }).__assistantPreviewSaves = saves;

function Preview() {
  const [settings, setSettings] = React.useState<AgentSettings>(base);
  const [error, setError] = React.useState('');
  const [attempt, setAttempt] = React.useState(1);
  const save = async (draft: Draft, changes: Changes) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (params.get('save') === 'fail') {
      setError(ar ? 'لم يُحفظ. تغييراتك ما زالت على الشاشة، حاول مرة أخرى.' : 'Not saved. Your changes are still on screen; try again.');
      setAttempt((n) => n + 1);
      throw new Error('preview_refused');
    }
    saves.push({ changes, policy: draft.policy, rules: rulesPayload(draft.rules), wording: changes.wording ? draft.wording : null });
    setSettings((s) => ({ ...s, policy: { ...draft.policy, version: draft.policy.version + (changes.policy ? 1 : 0) }, projects: draft.projects,
      rules: { ...draft.rules, version: draft.rules.version + (changes.rules || changes.wording ? 1 : 0) }, followup_wording: draft.wording }));
  };
  const emergency = async (stop: boolean) => { saves.push({ emergency: stop }); setSettings((s) => ({ ...s, policy: { ...s.policy, runtime_enabled: !stop } })); };
  return <main className="design-screens__main" style={{ padding: 'var(--standard-space-16)' }}>
    <AssistantSettingsScreen settings={settings} feed={feed} ai={AI_FACTS} ar={ar} error={error} errorAttempt={attempt} onCloseError={() => setError('')}
      onSave={save} onEmergency={emergency} onReview={async () => { }} onControl={async () => { }} onResolve={async () => { }} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
