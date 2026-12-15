/**
 * The flow runner on official lines (docs/whatsapp/official-platform.md, milestone 6). The
 * webhook starts or resumes a customer's run as their message arrives; the timer carries on
 * waits, question timeouts and retries. Each run is leased while it is walked, so only one
 * runner moves it, and every message it sends is recorded in the inbox like a person's.
 * The walking itself is src/lib/whatsappFlows/engine.ts.
 */

import { newRunState, stepFlow } from '../../../src/lib/whatsappFlows/engine.js';
import { matchTrigger, type TriggerMessage } from '../../../src/lib/whatsappFlows/triggers.js';
import type { FlowAction, FlowGraph, FlowInput, FlowRunState, FlowTrigger } from '../../../src/lib/whatsappFlows/types.js';
import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { recordOutboundMessage } from '../whatsappSendAuth.js';
import { HaberchatError } from '../whatsappTypes.js';
import { mediaRequest } from './graph.js';
import { cloudLineBySession, type CloudLineRecord } from './lines.js';
import { sendCloudButtons, sendCloudList, sendCloudMessage, sendCloudTemplate, sendOnCloudLine, type CloudSent } from './send.js';

const LIVE = ['running', 'waiting_reply', 'waiting_timer'] as const;
/** Steps one runner takes before handing the rest to the timer. */
const STEPS_PER_TURN = 25;
const TIME_ZONE = 'Asia/Riyadh';

export interface FlowRow {
  id: string;
  sessions: string[];
  published_triggers: FlowTrigger[] | null;
  published_graph: FlowGraph | null;
  published_version: number | null;
}

interface RunRow {
  id: string;
  flow_id: string;
  session_name: string;
  chat_wid: string;
  chat_record_id: string | null;
  contact_name: string | null;
  status: string;
  state: FlowRunState;
  lease_token: string | null;
  last_error?: string | null;
  /** A customer's answer kept while the line was paused (migration 20261218700000). */
  held_input?: FlowInput | null;
}

export interface FlowInbound {
  line: CloudLineRecord;
  chatWid: string;
  chatRecordId: string | null;
  contactName: string | null;
  messageId: string;
  /** When the customer sent it. A stop ends only the runs from before it, so a run counts from this time. */
  sentAt?: string | null;
  text: string | null;
  /** The id of a tapped reply button or list row. */
  choiceId: string | null;
  /** A template quick-reply payload. */
  buttonPayload: string | null;
  adId: string | null;
  fromAd: boolean;
}

export function flowsOn(): boolean {
  return whatsappCloudCapability.flowsEnabled === true && whatsappCloudCapability.sendingEnabled === true;
}

function db() {
  return getServiceSupabase();
}

function phoneOf(chatWid: string): string {
  return chatWid.startsWith('bsuid:') ? chatWid.slice('bsuid:'.length) : `+${chatWid.split('@')[0] ?? ''}`;
}

/** Active flows for a line, in the order a company arranged them. */
export async function activeFlows(session: string): Promise<FlowRow[]> {
  const { data, error } = await db().from('app_whatsapp_flows')
    .select('id, sessions, published_triggers, published_graph, published_version')
    .eq('status', 'active').not('published_graph', 'is', null)
    .order('position').order('created_at');
  if (error) throw new Error(`Flows: ${error.message}`);
  return (data as FlowRow[]).filter((f) => f.sessions.length === 0 || f.sessions.includes(session));
}

async function liveRun(session: string, chatWid: string): Promise<RunRow | null> {
  const { data, error } = await db().from('app_whatsapp_flow_runs')
    .select('id, flow_id, session_name, chat_wid, chat_record_id, contact_name, status, state, lease_token')
    .eq('session_name', session).eq('chat_wid', chatWid).in('status', [...LIVE]).maybeSingle();
  if (error) throw new Error(`Flow runs: ${error.message}`);
  return data as RunRow | null;
}

async function lastDefaultReplies(chatWid: string): Promise<Map<string, string>> {
  const { data, error } = await db().from('app_whatsapp_flow_runs')
    .select('flow_id, started_at').eq('chat_wid', chatWid).eq('trigger', 'any_message')
    .order('started_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Flow runs: ${error.message}`);
  const last = new Map<string, string>();
  for (const row of data as Array<{ flow_id: string; started_at: string }>) if (!last.has(row.flow_id)) last.set(row.flow_id, row.started_at);
  return last;
}

async function firstMessage(session: string, chatWid: string, messageId: string): Promise<boolean> {
  const { data, error } = await db().from('chat_messages').select('id')
    .eq('chat_wid', chatWid).eq('device_id', session).eq('flow', 'in').neq('id', messageId).limit(1);
  if (error) throw new Error(`Messages: ${error.message}`);
  return (data ?? []).length === 0;
}

async function tagKeys(chatRecordId: string | null): Promise<Set<string>> {
  if (!chatRecordId) return new Set();
  const { data, error } = await db().from('app_whatsapp_chat_tags').select('tag:app_whatsapp_tags!inner(key)').eq('chat_record_id', chatRecordId);
  if (error) throw new Error(`Tags: ${error.message}`);
  return new Set((data as unknown as Array<{ tag: { key: string } | null }>).map((row) => row.tag?.key).filter((key): key is string => !!key));
}

/** The customer wrote to this line within 24 hours, so free-form messages may go. */
async function windowOpen(session: string, chatWid: string, now: Date): Promise<boolean> {
  const { data, error } = await db().from('chat_messages').select('date')
    .eq('chat_wid', chatWid).eq('device_id', session).eq('flow', 'in').order('date', { ascending: false }).limit(1);
  if (error) throw new Error(`Messages: ${error.message}`);
  const last = (data as Array<{ date: string }>)[0]?.date;
  return !!last && now.getTime() - Date.parse(last) < 24 * 3_600_000;
}

/** What the inbox shows for a message the flow sent. */
function inboxText(action: FlowAction): string {
  switch (action.type) {
    case 'text':
      return action.text;
    case 'media':
      return action.caption ?? '';
    case 'buttons':
      return `${action.text}\n\n${action.buttons.map((b) => `• ${b.title}`).join('\n')}`;
    case 'list':
      return `${action.text}\n\n${action.rows.map((r) => `• ${r.title}`).join('\n')}`;
    case 'template':
      return `[${action.name}] ${action.params.join(' · ')}`.trim();
    default:
      return '';
  }
}

interface Applied {
  ok: boolean;
  retry: boolean;
  error: string | null;
  /** The step was not sent and the run goes on: the customer has not agreed to marketing, or turned it off at WhatsApp. */
  skipped?: SkipReason;
}

/** A MARKETING template, as Meta classed it for this line's account. */
async function marketingTemplate(line: CloudLineRecord, name: string, language: string): Promise<boolean> {
  const { data, error } = await db().from('app_whatsapp_templates').select('category')
    .eq('waba_id', line.wabaId).eq('name', name).eq('language', language).maybeSingle();
  if (error) throw new Error(`Templates: ${error.message}`);
  return (data as { category?: string } | null)?.category === 'MARKETING';
}

/**
 * Agreed to marketing now: an agreement recorded and not withdrawn, no stop, and marketing not turned off at WhatsApp
 * (app_whatsapp_marketing_consent, docs/whatsapp/workspace.md "Consent").
 */
type SkipReason = 'marketing_off' | 'no_consent' | 'stopped';
/** Why a marketing message may not go to this customer now (a stop, marketing off in WhatsApp, no consent), or null. */
async function marketingBlock(chatWid: string): Promise<SkipReason | null> {
  const { data, error } = await db().rpc('app_whatsapp_marketing_block', { p_chat_wid: chatWid });
  if (error) throw new Error(`Consent: ${error.message}`);
  return data === 'marketing_off' || data === 'no_consent' || data === 'stopped' ? data : null;
}

/** Meta's 131050 on a flow's template: recorded as for a broadcast, so later marketing skips them too. */
async function recordMarketingOff(run: RunRow): Promise<void> {
  const { error } = await db().rpc('app_whatsapp_marketing_off_flow', { p_chat_wid: run.chat_wid, p_chat_record_id: run.chat_record_id });
  if (error) throw new Error(`Marketing off: ${error.message}`);
}

async function setTags(flowId: string, chatRecordId: string | null, chatWid: string, add: string[], remove: string[], tags: Set<string>): Promise<void> {
  if (!chatRecordId) return;
  const keys = [...new Set([...add, ...remove])];
  if (keys.length === 0) return;
  const { data, error } = await db().from('app_whatsapp_tags').select('id, key').in('key', keys);
  if (error) throw new Error(`Tags: ${error.message}`);
  const ids = new Map((data as Array<{ id: string; key: string }>).map((t) => [t.key, t.id]));
  const adding = add.map((key) => ids.get(key)).filter((id): id is string => !!id);
  const removing = remove.map((key) => ids.get(key)).filter((id): id is string => !!id);
  if (adding.length > 0) {
    const { error: addError } = await db().from('app_whatsapp_chat_tags').upsert(
      adding.map((tag_id) => ({ chat_record_id: chatRecordId, tag_id, chat_wid: chatWid, added_by_flow: flowId })),
      { onConflict: 'chat_record_id,tag_id', ignoreDuplicates: true },
    );
    if (addError) throw new Error(`Tags: ${addError.message}`);
  }
  if (removing.length > 0) {
    const { error: removeError } = await db().from('app_whatsapp_chat_tags').delete().eq('chat_record_id', chatRecordId).in('tag_id', removing);
    if (removeError) throw new Error(`Tags: ${removeError.message}`);
  }
  // A tag the company deleted is skipped; the later steps see what is really there.
  for (const key of add) if (ids.has(key)) tags.add(key);
  for (const key of remove) tags.delete(key);
}

async function applyAction(run: RunRow, line: CloudLineRecord, action: FlowAction, tags: Set<string>): Promise<Applied> {
  const phone = phoneOf(run.chat_wid);
  const reference = `flow:${run.id}:${action.node}:${run.state.steps}`;
  try {
    let sent: CloudSent | null = null;
    switch (action.type) {
      case 'text':
        sent = await sendOnCloudLine(line, { phone, body: action.text, reference });
        break;
      case 'media':
        sent = await sendCloudMessage(line, (auth) => mediaRequest(auth, line.phoneNumberId, phone, action.kind, {
          link: action.link,
          caption: action.caption ?? undefined,
          filename: action.filename ?? undefined,
        }), reference);
        break;
      case 'buttons':
        sent = await sendCloudButtons(line, phone, { body: action.text, header: action.header, footer: action.footer }, action.buttons, reference);
        break;
      case 'list':
        sent = await sendCloudList(line, phone, { body: action.text, header: action.header, footer: action.footer }, action.button, action.rows, reference);
        break;
      case 'template':
        // A marketing step goes only to a customer who agreed to marketing; the run goes on (as a broadcast skips).
        if (await marketingTemplate(line, action.name, action.language)) {
          const blocked = await marketingBlock(run.chat_wid);
          if (blocked) return { ok: true, retry: false, error: null, skipped: blocked };
        }
        sent = await sendCloudTemplate(line, phone, { name: action.name, language: action.language, bodyParams: action.params, shape: action.shape ?? null }, reference);
        break;
      case 'tag':
        await setTags(run.flow_id, run.chat_record_id, run.chat_wid, action.add, action.remove, tags);
        return { ok: true, retry: false, error: null };
      case 'assign':
        // Not offered in the builder yet; an imported step is skipped, not guessed at.
        console.warn(`[whatsapp-flows] run ${run.id}: assigning is not available yet, step ${action.node} skipped`);
        return { ok: true, retry: false, error: null };
      case 'handoff':
        return { ok: true, retry: false, error: null };
    }
    await recordOutboundMessage({
      chatWid: run.chat_wid,
      deviceId: run.session_name,
      body: inboxText(action),
      reference,
      sendSource: 'flow',
      messageWid: sent.wid,
      outcome: 'accepted',
    });
    return { ok: true, retry: false, error: null };
  } catch (err) {
    if (err instanceof HaberchatError) {
      const body = err.body as { code?: string; meta_code?: string | number; retryable?: boolean } | undefined;
      if (action.type === 'template' && String(body?.meta_code ?? body?.code ?? '') === '131050') {
        await recordMarketingOff(run);
        return { ok: true, retry: false, error: null, skipped: 'marketing_off' };
      }
      return { ok: false, retry: body?.retryable === true, error: (body?.code ?? err.message).slice(0, 500) };
    }
    throw err;
  }
}

/**
 * The run is still this runner's: a customer's stop, a colleague or a pause can end it between two steps. The stop
 * list is read too: a run being made while the stop was saved was not there yet for the stop to end.
 */
async function stillMine(run: RunRow, leaseToken: string, now: Date): Promise<boolean> {
  const { data, error } = await db().from('app_whatsapp_flow_runs').select('started_at').eq('id', run.id).eq('lease_token', leaseToken).in('status', [...LIVE]).maybeSingle();
  if (error) throw new Error(`Flow runs: ${error.message}`);
  if (!data) return false;
  const { data: stop, error: stopError } = await db().from('app_whatsapp_opt_outs').select('chat_wid')
    .eq('chat_wid', run.chat_wid).gte('opted_out_at', (data as { started_at: string }).started_at).maybeSingle();
  if (stopError) throw new Error(`Opt-outs: ${stopError.message}`);
  if (stop) await release(run.id, leaseToken, { status: 'stopped', last_error: 'opted_out', ended_at: now.toISOString(), wake_at: null });
  return !stop;
}

async function release(runId: string, leaseToken: string, patch: Record<string, unknown>): Promise<void> {
  // A kept answer is spent by whatever moves the run on; only a hold says to keep one (review M1). A run whose walk
  // failed before releasing keeps it, and the timer tries again once the lease lapses.
  const { error } = await db().from('app_whatsapp_flow_runs')
    .update({ held_input: null, ...patch, lease_until: null, lease_token: null, updated_at: new Date().toISOString() })
    .eq('id', runId).eq('lease_token', leaseToken);
  if (error) throw new Error(`Flow runs: ${error.message}`);
}

/**
 * Walks a leased run from what just happened until it waits, ends, or has taken its share of
 * steps. A step whose send Meta refused for now is tried again by the timer a minute later;
 * any other refusal ends the run with Meta's reason.
 */
export async function advanceRun(runId: string, leaseToken: string, input: FlowInput, now: Date = new Date()): Promise<void> {
  const { data, error } = await db().from('app_whatsapp_flow_runs')
    .select('id, flow_id, session_name, chat_wid, chat_record_id, contact_name, status, state, lease_token, last_error, held_input')
    .eq('id', runId).eq('lease_token', leaseToken).maybeSingle();
  if (error) throw new Error(`Flow runs: ${error.message}`);
  const run = data as RunRow | null;
  if (!run) return;

  const [{ data: flow, error: flowError }, line] = await Promise.all([
    db().from('app_whatsapp_flows').select('id, status, published_graph').eq('id', run.flow_id).maybeSingle(),
    cloudLineBySession(run.session_name),
  ]);
  if (flowError) throw new Error(`Flows: ${flowError.message}`);
  const graph = (flow as { status: string; published_graph: FlowGraph | null } | null)?.published_graph ?? null;
  if (!flow || (flow as { status: string }).status !== 'active' || !graph) {
    await release(run.id, leaseToken, { status: 'stopped', last_error: 'flow_paused', ended_at: now.toISOString(), wake_at: null });
    return;
  }
  if (line && !line.active) {
    // Paused or not yet checked: the run keeps its place, and a customer's answer is kept for when the line is
    // active again (app_whatsapp_flow_runs_due holds the run until then). A started run waits to be taken.
    // The first answer is kept: for a question with choices it is the one that counts (review M2).
    await release(run.id, leaseToken, {
      last_error: 'line_paused',
      held_input: run.held_input ?? (input.type === 'reply' ? input : null),
      ...(run.status === 'running' ? { wake_at: now.toISOString() } : {}),
    });
    return;
  }
  if (!line?.active) {
    await release(run.id, leaseToken, { status: 'failed', last_error: 'line_not_active', ended_at: now.toISOString(), wake_at: null });
    return;
  }

  const tags = await tagKeys(run.chat_record_id);
  // A live answer opens Meta's 24-hour window; one kept through a pause is judged by when the customer really wrote.
  const resumed = run.last_error === 'line_paused';
  const open = input.type === 'reply' && !resumed ? true : await windowOpen(run.session_name, run.chat_wid, now);
  let state = run.state;
  let next: FlowInput = input;
  for (let i = 0; i < STEPS_PER_TURN; i += 1) {
    const step = stepFlow(graph, state, { now, timeZone: TIME_ZONE, contact: { name: run.contact_name, phone: phoneOf(run.chat_wid) }, tags, windowOpen: open }, next);
    next = { type: 'none' };
    if (resumed && step.halt === 'failed' && step.error === 'window_closed') {
      // After a pause longer than Meta's window a free-form step cannot go (a template still can, and did): a person
      // takes the conversation, where it shows as waiting for a reply, rather than the run failing unseen (BW-H2).
      await release(run.id, leaseToken, { status: 'handed_off', state, last_error: 'line_paused_window_closed', ended_at: now.toISOString(), wake_at: null });
      return;
    }
    for (const action of step.actions) {
      if (!(await stillMine(run, leaseToken, now))) return;
      const applied = await applyAction({ ...run, state }, line, action, tags);
      if (applied.skipped) {
        // Counted on the run with its reason, so the flow's card says how many marketing steps did not go and why, and
        // the conversation can say a step was skipped for no consent.
        const { error: skipError } = await db().rpc('app_whatsapp_flow_run_skipped', { p_run: run.id, p_lease: leaseToken, p_reason: applied.skipped });
        if (skipError) throw new Error(`Flow runs: ${skipError.message}`);
        continue;
      }
      if (applied.ok) continue;
      if (applied.retry) {
        // Nothing after this send happened; the timer runs the same step again.
        await release(run.id, leaseToken, { status: 'running', state, wake_at: new Date(now.getTime() + 60_000).toISOString(), last_error: applied.error });
      } else {
        await release(run.id, leaseToken, { status: 'failed', state: step.state, last_error: applied.error, ended_at: now.toISOString(), wake_at: null });
      }
      return;
    }
    state = step.state;
    if (step.halt === 'continue') continue;
    const ended = step.halt === 'done' || step.halt === 'handoff' || step.halt === 'failed';
    const status = step.halt === 'wait_reply' ? 'waiting_reply' : step.halt === 'wait_timer' ? 'waiting_timer' : step.halt === 'handoff' ? 'handed_off' : step.halt;
    await release(run.id, leaseToken, {
      status,
      state,
      wake_at: step.wakeAt,
      last_error: step.error,
      ...(ended ? { ended_at: now.toISOString() } : {}),
    });
    return;
  }
  // A long flow continues on the timer's next round.
  await release(run.id, leaseToken, { status: 'running', state, wake_at: now.toISOString() });
}

async function lease(runId: string): Promise<string | null> {
  const { data, error } = await db().rpc('app_whatsapp_flow_run_lease', { p_run: runId });
  if (error) throw new Error(`Flow lease: ${error.message}`);
  return typeof data === 'string' ? data : null;
}

/**
 * A customer's message on an official line: it continues the flow waiting for their answer,
 * or starts the flow it triggers. A failure here never fails the message's filing; the
 * webhook logs it.
 */
export async function flowsOnInbound(message: FlowInbound, now: Date = new Date()): Promise<void> {
  if (!flowsOn()) return;
  const session = message.line.session;
  // A paused line starts and replaces nothing, as the assistant does not answer then (review BW-H1): only an answer
  // to a question already asked is kept for when the line is active again.
  if (!message.line.active) {
    const waiting = await liveRun(session, message.chatWid);
    if (waiting?.status !== 'waiting_reply') return;
    const token = await lease(waiting.id);
    if (token) await advanceRun(waiting.id, token, { type: 'reply', text: message.text, choiceId: message.choiceId }, now);
    return;
  }
  const [flows, run] = await Promise.all([activeFlows(session), liveRun(session, message.chatWid)]);
  const trigger: TriggerMessage = {
    text: message.text,
    buttonPayload: message.buttonPayload,
    adId: message.adId,
    fromAd: message.fromAd,
    firstMessage: flows.some((f) => (f.published_triggers ?? []).some((t) => t.type === 'first_message')) ? await firstMessage(session, message.chatWid, message.messageId) : false,
  };
  const lastDefault = flows.some((f) => (f.published_triggers ?? []).some((t) => t.type === 'any_message')) ? await lastDefaultReplies(message.chatWid) : new Map<string, string>();
  const match = matchTrigger(flows.map((f) => ({ id: f.id, triggers: f.published_triggers ?? [] })), trigger, { now, running: !!run, lastDefaultReply: lastDefault });

  if (match) {
    const flow = flows.find((f) => f.id === match.flowId);
    if (!flow?.published_graph) return;
    if (run) {
      const { error } = await db().from('app_whatsapp_flow_runs')
        .update({ status: 'replaced', last_error: `replaced_by:${flow.id}`, ended_at: now.toISOString(), updated_at: now.toISOString(), wake_at: null })
        .eq('id', run.id).in('status', [...LIVE]);
      if (error) throw new Error(`Flow runs: ${error.message}`);
    }
    const { data, error } = await db().from('app_whatsapp_flow_runs').insert({
      flow_id: flow.id,
      flow_version: flow.published_version ?? 0,
      session_name: session,
      chat_wid: message.chatWid,
      chat_record_id: message.chatRecordId,
      contact_name: message.contactName?.slice(0, 200) ?? null,
      trigger: match.trigger,
      status: 'running',
      state: newRunState(flow.published_graph),
      started_at: new Date(Math.min(now.getTime(), Date.parse(message.sentAt ?? '') || now.getTime())).toISOString(),
    }).select('id').single();
    if (error) {
      // Another message started a run for this customer a moment ago; that one goes on.
      if (error.code === '23505') return;
      throw new Error(`Flow runs: ${error.message}`);
    }
    const token = await lease((data as { id: string }).id);
    if (token) await advanceRun((data as { id: string }).id, token, { type: 'none' }, now);
    return;
  }

  if (run?.status === 'waiting_reply') {
    const token = await lease(run.id);
    if (token) await advanceRun(run.id, token, { type: 'reply', text: message.text, choiceId: message.choiceId }, now);
  }
}

/** A person wrote in the conversation: the flow there stops, so the two never talk over each other. */
export async function stopFlowsForPerson(session: string, chatWid: string, userId: string | null): Promise<void> {
  if (!flowsOn()) return;
  const now = new Date().toISOString();
  const { error } = await db().from('app_whatsapp_flow_runs')
    .update({ status: 'stopped', last_error: 'person_replied', stopped_by: userId, ended_at: now, updated_at: now, wake_at: null })
    .eq('session_name', session).eq('chat_wid', chatWid).in('status', [...LIVE]);
  if (error) throw new Error(`Flow runs: ${error.message}`);
}

/** The timer's share: runs whose wait, timeout or retry is due. */
export async function runDueFlows(limit = 50, now: Date = new Date()): Promise<number> {
  if (!flowsOn()) return 0;
  const { data, error } = await db().rpc('app_whatsapp_flow_runs_due', { p_limit: limit });
  if (error) throw new Error(`Due flow runs: ${error.message}`);
  const due = (data ?? []) as Array<{ id: string; lease_token: string }>;
  for (const run of due) {
    try {
      const { data: row } = await db().from('app_whatsapp_flow_runs').select('status, held_input').eq('id', run.id).maybeSingle();
      const found = row as { status: string; held_input: FlowInput | null } | null;
      // A customer's answer kept while the line was paused comes first; the release that moves the run on spends it.
      await advanceRun(run.id, run.lease_token, found?.held_input ?? (found?.status === 'running' ? { type: 'none' } : { type: 'timer' }), now);
    } catch (err) {
      // One run's failure must not hold up the others; its lease lapses and it is tried again.
      console.error(`[whatsapp-flows] run ${run.id} failed on the timer:`, err instanceof Error ? err.message : String(err));
    }
  }
  return due.length;
}

/** Starts a flow by hand from the inbox; replaces any flow already running there. */
export async function startFlowByPerson(flowId: string, line: CloudLineRecord, chatWid: string, chatRecordId: string | null, now: Date = new Date()): Promise<string> {
  const flows = await activeFlows(line.session);
  const flow = flows.find((f) => f.id === flowId);
  if (!flow?.published_graph) throw new HaberchatError(409, 'This flow is not switched on for this line.');
  if (!(flow.published_triggers ?? []).some((t) => t.type === 'manual')) throw new HaberchatError(409, 'This flow is not set to be started by a person.');
  const run = await liveRun(line.session, chatWid);
  if (run) {
    const { error } = await db().from('app_whatsapp_flow_runs')
      .update({ status: 'replaced', last_error: `replaced_by:${flow.id}`, ended_at: now.toISOString(), updated_at: now.toISOString(), wake_at: null })
      .eq('id', run.id).in('status', [...LIVE]);
    if (error) throw new Error(`Flow runs: ${error.message}`);
  }
  const { data, error } = await db().from('app_whatsapp_flow_runs').insert({
    flow_id: flow.id, flow_version: flow.published_version ?? 0, session_name: line.session, chat_wid: chatWid, chat_record_id: chatRecordId,
    trigger: 'manual', status: 'running', state: newRunState(flow.published_graph),
  }).select('id').single();
  if (error) throw new Error(`Flow runs: ${error.message}`);
  const id = (data as { id: string }).id;
  const token = await lease(id);
  if (token) await advanceRun(id, token, { type: 'none' }, now);
  return id;
}
