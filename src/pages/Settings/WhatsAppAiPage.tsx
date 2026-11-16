/**
 * Settings → WhatsApp → «مساعد واتساب»: loads the assistant's settings, rules and review feed, and
 * saves them. The screen itself is WhatsAppAssistant/AssistantScreen.tsx.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/lib/supabase';
import { whatsappAgent as agentConfig } from '../../../config/runtimeBindings';
import { LoadingShapes, FailedState } from '@/components/ui/standard/States';
import { readAssistantSettings } from '@/lib/whatsappAgent/settings';
import { EMPTY_FOLLOWUP_WORDING, readAssistantRules, readFollowupWording, rulesPayload } from '@/lib/whatsappAgent/rules';
import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';
import type { AgentPolicy } from '@/lib/whatsappAgent/types';
import { AssistantSettingsScreen, emptyAgentFeed, type AgentFeed, type AgentSettings, type AiFacts, type Changes, type Draft } from './WhatsAppAssistant/AssistantScreen';

export type { AgentSettings, AgentFeed } from './WhatsAppAssistant/AssistantScreen';

/** The AI step as this deployment runs it: shown on the screen, never edited there. */
export const AI_FACTS: AiFacts = {
  model: 'Claude Opus 5.5',
  history: agentConfig.maxHistory,
  caching: true,
  rounds: agentConfig.maxRounds,
  providerConnected: agentConfig.providerEnabled,
  activated: agentConfig.enabled && agentConfig.sendingEnabled,
};

/** The server's answer as the screen's settings; an older database without rules reads as today's defaults. */
export function readAgentSettings(raw: Record<string, unknown>): AgentSettings {
  const policy = (raw.policy ?? {}) as AgentPolicy;
  return {
    policy: { ...{ mode: 'off', test_phones: [], schedule_mode: 'outside_hours', work_days: [7, 1, 2, 3, 4], start_hour: 9, end_hour: 18, max_turns: 20, version: 1, runtime_enabled: true }, ...policy, ...readAssistantSettings(policy) } as AgentPolicy,
    projects: (raw.projects ?? []) as AgentSettings['projects'],
    company: (raw.company ?? EMPTY_COMPANY_PROFILE) as AgentSettings['company'],
    people: (raw.people ?? []) as AgentSettings['people'],
    line_ready: raw.line_ready === true,
    can_manage: raw.can_manage === true,
    can_try: raw.can_try === true,
    rules: readAssistantRules(raw.rules),
    followup_wording: raw.followup_wording ? readFollowupWording(raw.followup_wording) : EMPTY_FOLLOWUP_WORDING,
    can_rules: raw.can_rules === true,
    can_stop: raw.can_stop === true,
  };
}

async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export default function WhatsAppAiPage() {
  const { i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [feed, setFeed] = useState<AgentFeed>(emptyAgentFeed);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(1);
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const load = async () => {
    const [s, f] = await Promise.all([call<Record<string, unknown>>('app_wa_agent_settings'), call<AgentFeed>('app_wa_agent_feed')]);
    setSettings(readAgentSettings(s));
    setFeed(f);
    setStatus('ready');
  };
  useEffect(() => { load().catch(() => setStatus('failed')); }, []);
  const failed = (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    setError(/version_mismatch/.test(message)
      ? t('Not saved: someone else changed these settings. The latest are shown; make your change again.', 'لم يُحفظ: غيّر شخص آخر هذه الإعدادات. تظهر الآن الأحدث، فأعد تعديلك.')
      : /Permission required/.test(message) ? t('Not saved: your role cannot make this change.', 'لم يُحفظ: دورك لا يتيح هذا التغيير.')
        : t('Not saved. Your changes are still on screen; try again.', 'لم يُحفظ. تغييراتك ما زالت على الشاشة، حاول مرة أخرى.'));
    setAttempt((n) => n + 1);
  };
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); await load(); } catch (e) { failed(e); throw e; } finally { setBusy(false); }
  };
  if (status === 'loading' || (status === 'ready' && !settings)) return <LoadingShapes variant="form" label={t('Loading the assistant', 'جارٍ تحميل المساعد')} />;
  if (status === 'failed' || !settings) return <FailedState message={t('The assistant\'s settings did not load, or your role cannot see them.', 'لم تُحمّل إعدادات المساعد، أو أن دورك لا يتيح الاطلاع عليها.')} onRetry={async () => { setStatus('loading'); await load().catch((e) => { setStatus('failed'); throw e; }); }} />;
  const save = (draft: Draft, changes: Changes) => act(async () => {
    if (changes.policy && settings.can_manage) {
      const { version, runtime_enabled, ...policy } = draft.policy;
      void runtime_enabled;
      await call('app_wa_agent_save', { p_policy: policy, p_version: version, p_projects: draft.projects.map(({ id, enabled, knowledge }) => ({ id, enabled, knowledge })) });
    }
    if ((changes.rules || changes.wording) && settings.can_rules) {
      await call('app_wa_agent_rules_save', { p_rules: changes.rules ? rulesPayload(draft.rules) : {}, p_followups: changes.wording ? draft.wording : null, p_version: draft.rules.version });
    }
  });
  return <AssistantSettingsScreen settings={settings} feed={feed} ai={AI_FACTS} ar={ar} busy={busy} error={error} errorAttempt={attempt} onCloseError={() => setError('')}
    onSave={save}
    onEmergency={(stop) => act(() => call('app_wa_agent_emergency', { p_stop: stop }))}
    onReview={(id, action, answer) => act(() => call('app_wa_agent_review', { p_id: id, p_action: action, p_answer: answer ?? null }))}
    onResolve={(id, note) => act(() => call('app_wa_agent_resolve', { p_id: id, p_note: note }))}
    onControl={(session, chat, action) => act(() => call('app_wa_agent_control', { p_session: session, p_chat: chat, p_action: action }))} />;
}

