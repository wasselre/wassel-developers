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
import { ServerRefusal, isConnectionFailure } from './WhatsAppAssistant/serverRefusal';
import { AssistantSettingsScreen, emptyAgentFeed, type AgentFeed, type AgentSettings, type AiFacts, type Changes, type Draft, type EmergencyResult } from './WhatsAppAssistant/AssistantScreen';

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
  // supabase-js reports a fetch that got no answer as an error with no code and the fetch's message.
  if (error) throw error.code ? new ServerRefusal(error.message, error.code) : new Error(error.message);
  return data as T;
}

export default function WhatsAppAiPage() {
  const { i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [feed, setFeed] = useState<AgentFeed>(emptyAgentFeed);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [busy, setBusy] = useState(false);
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const load = async () => {
    const [s, f] = await Promise.all([call<Record<string, unknown>>('app_wa_agent_settings'), call<AgentFeed>('app_wa_agent_feed')]);
    setSettings(readAgentSettings(s));
    setFeed(f);
    setStatus('ready');
  };
  useEffect(() => { load().catch(() => setStatus('failed')); }, []);
  /** The failure in the person's words (W4); the screen shows it where the action was. */
  const words = (e: unknown, what: 'save' | 'stop'): string => {
    const message = e instanceof Error ? e.message : String(e);
    if (/version_mismatch/.test(message)) return t('Not saved: someone else changed these settings meanwhile. The latest are shown now; make your change again.', 'لم يُحفظ: غيّر شخص آخر هذه الإعدادات في الأثناء. تظهر الآن الأحدث، فأعد تعديلك.');
    if (/Permission required/.test(message)) return t('Not done: your role cannot make this change.', 'لم يتم: دورك لا يتيح هذا التغيير.');
    if (/three letters/.test(message)) return t('Not saved: a word you added is too short. Use at least three letters, or two words.', 'لم يُحفظ: كلمة أضفتها قصيرة. استخدم ثلاثة أحرف على الأقل أو كلمتين.');
    // Only a request that never reached the server is a connection failure; an answer is a refusal.
    if (!isConnectionFailure(e)) return what === 'save'
      ? t('Not saved: the server refused the change. Your changes are still here; try again, and if it repeats, ask your manager.', 'لم يُحفظ: رفض الخادم التغيير. تغييراتك ما زالت هنا، حاول مرة أخرى، وإن تكرر فاطلب المساعدة من مديرك.')
      : t('Not done: the server refused the change. Nothing changed; try again, and if it repeats, ask your manager.', 'لم يتم: رفض الخادم التغيير. لم يتغير شيء، حاول مرة أخرى، وإن تكرر فاطلب المساعدة من مديرك.');
    return what === 'save'
      ? t('Not saved: the connection failed. Your changes are still here; try again.', 'لم يُحفظ: تعذّر الاتصال. تغييراتك ما زالت هنا، حاول مرة أخرى.')
      : t('Not done: the connection failed. Nothing changed; try again.', 'لم يتم: تعذّر الاتصال. لم يتغير شيء، حاول مرة أخرى.');
  };
  const act = async <R,>(fn: () => Promise<R>, what: 'save' | 'stop'): Promise<R> => {
    setBusy(true);
    try { const result = await fn(); await load(); return result; }
    catch (e) {
      // A newer version on the server: show it, and say so.
      if (/version_mismatch/.test(e instanceof Error ? e.message : String(e))) await load().catch(() => undefined);
      throw new Error(words(e, what));
    } finally { setBusy(false); }
  };
  if (status === 'loading' || (status === 'ready' && !settings)) return <LoadingShapes variant="form" label={t('Loading the assistant', 'جارٍ تحميل المساعد')} />;
  if (status === 'failed' || !settings) return <FailedState message={t('The assistant\'s settings did not load, or your role cannot see them.', 'لم تُحمّل إعدادات المساعد، أو أن دورك لا يتيح الاطلاع عليها.')} onRetry={async () => { setStatus('loading'); await load().catch((e) => { setStatus('failed'); throw e; }); }} />;
  // One call saves the settings and the rules together: both or neither (app_wa_agent_save_all).
  const save = (draft: Draft, changes: Changes) => act(async () => {
    const { version, runtime_enabled, stopped_at, stop_handovers, late_followups, ...policy } = draft.policy;
    void runtime_enabled; void stopped_at; void stop_handovers; void late_followups;
    const policyPart = changes.policy && settings.can_manage;
    const rulesPart = (changes.rules || changes.wording) && settings.can_rules;
    await call('app_wa_agent_save_all', {
      p_policy: policyPart ? policy : null, p_projects: policyPart ? draft.projects.map(({ id, enabled, knowledge }) => ({ id, enabled, knowledge })) : null, p_policy_version: version,
      p_rules: rulesPart && changes.rules ? rulesPayload(draft.rules) : rulesPart ? {} : null, p_followups: rulesPart && changes.wording ? draft.wording : null, p_rules_version: draft.rules.version,
    });
  }, 'save');
  // A review-list action rejects with its message; the screen shows it beside that row.
  const row = (fn: () => Promise<unknown>) => act(fn, 'stop').then(() => undefined);
  return <AssistantSettingsScreen settings={settings} feed={feed} ai={AI_FACTS} ar={ar} busy={busy}
    onSave={save}
    onEmergency={(stop, late) => act(() => call<EmergencyResult>('app_wa_agent_emergency', late ? { p_stop: stop, p_late_followups: late } : { p_stop: stop }), 'stop')}
    onReview={(id, action, answer) => row(() => call('app_wa_agent_review', { p_id: id, p_action: action, p_answer: answer ?? null }))}
    onResolve={(id, note) => row(() => call('app_wa_agent_resolve', { p_id: id, p_note: note }))}
    onControl={(session, chat, action) => row(() => call('app_wa_agent_control', { p_session: session, p_chat: chat, p_action: action }))} />;
}
