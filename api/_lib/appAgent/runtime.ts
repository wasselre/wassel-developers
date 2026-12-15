import { loadCompanyProfile } from '../companyProfile.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AgentContext, AgentPlan } from '../../../src/lib/whatsappAgent/types.js';
import { readStoredProfiles } from '../clientPrefs/profileTarget.js';
import { chatLanguage, planAgentTurn, type Generate } from './brain.js';
import { readableMessages } from './spokenCodes.js';
import { createAgentGenerator, modelActive, type TextGenerate } from './provider.js';
import { historyFor, MEMORY_WINDOW, readMemory } from './memory.js';
import { logMemory, updateChatMemory } from './memoryRun.js';
import { readAssistantSettings } from '../../../src/lib/whatsappAgent/settings.js';
import { fixedLine, readAssistantRules } from '../../../src/lib/whatsappAgent/rules.js';
import { whatsappAgent as config, whatsapp } from '../../../config/runtimeBindings.js';
import { requireRegisteredSession, verifyPairedIdentity } from '../whatsappConnection.js';
import { readLine, sendOnLine, uploadFile, WhatsAppLineDownError } from '../whatsappGateway.js';
import { readDownLine } from '../whatsappLine.js';
import { confirmStop } from '../whatsappStop.js';
import { cloudLineForSend } from '../whatsappCloud/lines.js';
import { upsertChatMessage, bumpConversationRecord, uuidV5FromWidSync } from '../chatIngest.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { routeInquiry } from '../units/inquiryRoute.js';
export async function rpc<T>(svc: SupabaseClient, name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await svc.rpc(name, args);
    if (error)
        throw new Error(`WhatsApp agent database operation failed: ${name}`);
    return data as T;
}
export function contextFromSnapshot(raw: AgentContext & {
    client_preferences?: Record<string, unknown>;
}): AgentContext {
    const d = raw.client_preferences ?? {};
    const { profiles, activeId } = readStoredProfiles(d);
    const fields = ['preferred_unit_type', 'budget', 'preferred_area', 'preferred_bedrooms', 'purchase_objective', 'preferred_readiness', 'preferred_amenities'];
    // A unit code read aloud in a voice note is written as a code (12 Dec): «يو صفر 2 1 4» → U-0214.
    const messages = readableMessages(raw.messages);
    return { ...raw, messages, language: chatLanguage(messages), profiles: profiles.map(p => ({ id: p.id, name: p.name, preferences: Object.fromEntries(fields.map(key => [key, (p.id === activeId ? d : p.data)[key] ?? null])) })) };
}
/** The memory update of one saved turn, with the time it may take. It never throws. */
export type MemoryWork = (budgetMs?: number) => Promise<unknown>;
/** `later` takes the memory update instead of this function waiting for it: the tick sends the reply first. */
export async function runClaimedAgent(svc: SupabaseClient, job: {
    id: string;
    token: string;
}, generate?: Generate, memoryGenerate?: TextGenerate, later?: (work: MemoryWork) => void): Promise<{
    committed: boolean;
    reason?: string;
    stopped?: boolean;
}> {
    // Every model call of this reply is metered against its job, so ai_usage gives the reply's exact cost (12 Dec).
    const entity = { kind: 'wa_agent_job', id: job.id };
    generate ??= createAgentGenerator('whatsapp_agent_turn', entity);
    const snapshot = await rpc<AgentContext & {
        client_preferences?: Record<string, unknown>;
    }>(svc, 'app_wa_agent_context', { p_job: job.id, p_token: job.token });
    const policy = await rpc<{ settings: unknown; rules?: unknown; inside_team_hours: boolean; resumed_at: string | null }>(svc, 'app_wa_agent_turn_policy', { p_job: job.id, p_token: job.token });
    // An older database sends no rules: readAssistantRules gives today's defaults.
    const context: AgentContext = { ...contextFromSnapshot(snapshot), company: await loadCompanyProfile(svc), settings: readAssistantSettings(policy.settings), rules: readAssistantRules(policy.rules), inside_team_hours: policy.inside_team_hours, resumed_at: policy.resumed_at, renting: await companyRents(svc) };
    // Uncovered messages this turn could not show the model: never silent, and folded after the turn.
    const { cut, gap } = historyFor(context.messages, readMemory(context.memory), config.maxHistory);
    if (cut || gap)
        logMemory('history_cut', { job: job.id, cut, older_hidden: gap });
    const plan = await planAgentTurn(context, generate);
    // A renter goes to Property Management before the turn is saved, so the hand-over knows who owns them (review F3).
    await routeRentInquiry(svc, context, plan);
    // The customer message this turn answered: a stop in the plan is dated by it, also when the turn itself is refused.
    const asked = [...context.messages].reverse().find(m => m.role === 'customer')?.id;
    const result = await rpc<{ committed: boolean; reason?: string; stopped?: boolean }>(svc, 'app_wa_agent_commit', { p_job: job.id, p_token: job.token, p_plan: asked ? { ...plan, answered_message_id: asked } : plan });
    // CONFIRM-STOP (api/_lib/whatsappStop.ts, the WhatsApp gateway's work): the one place the assistant's own stop is
    // confirmed to the customer, also when the turn was refused and only its stop was saved. `stopped` is false when
    // the customer had already come back after that message.
    // It never fails the saved turn: confirmStop catches its own failures and takes fifteen seconds at most.
    if (result?.stopped && asked)
        await confirmStop(context.session, context.chat_wid, asked);
    if (result?.committed && context.messages.length > MEMORY_WINDOW) {
        const work: MemoryWork = budgetMs => updateChatMemory(svc, job, context, memoryGenerate, entity, budgetMs);
        if (later)
            later(work);
        else
            await work();
    }
    return result;
}
const ROUTE_LIMIT_MS = 5_000;
/** Whether this company also rents out homes: it has a Property Management workspace (app_private.pm_ws). */
export async function companyRents(svc: SupabaseClient): Promise<boolean> {
    try {
        const { data, error } = await svc.from('app_workspaces').select('id').eq('kind', 'property').limit(1);
        if (error)
            throw new Error(error.message);
        return (data?.length ?? 0) > 0;
    }
    catch (error) {
        // Unknown means no: the assistant then never promises a renting team (review F2).
        console.warn('[appAgent] could not tell whether the company rents:', error instanceof Error ? error.message : String(error));
        return false;
    }
}
/**
 * Someone looking for a home to rent (the turn hands the chat over as not_buying with intent rent, only in a company
 * that rents) gets a renting enquiry in Property Management «التأجير والعقود», on the same person: the chat's Sales
 * client, else its phone (shared unit, docs/shared-unit.md Inquiries). It runs before the turn is saved:
 *   - opened: Property Management owns the renter, so the hand-over stops being a Sales task (one owner, review F3);
 *   - refused or failed: the Sales task stays, its note saying why, so a person still answers.
 * A repeat is harmless: the database reuses an open enquiry. It never fails the turn.
 */
export async function routeRentInquiry(svc: SupabaseClient, context: Pick<AgentContext, 'client_id' | 'chat_wid'>, plan: Pick<AgentPlan, 'actions'>, route = routeInquiry): Promise<void> {
    const handoff = plan.actions.find(a => a.kind === 'handoff' && a.reason === 'not_buying' && a.intent === 'rent');
    if (!handoff || handoff.kind !== 'handoff')
        return;
    // A phone only from a phone chat id (`…@c.us`, `…@s.whatsapp.net`); a hidden-number id (`@lid`) gives none.
    const phone = /^(\d{6,15})@(?:c\.us|s\.whatsapp\.net)$/.exec(context.chat_wid)?.[1] ?? null;
    const words = handoff.customer_words?.trim();
    try {
        // A short limit: the reply waits for this call (review RV F2).
        await Promise.race([
            route(svc, { intent: 'rent', person: { clientId: context.client_id || null, phone }, source: 'whatsapp', note: words ? `«${words}»` : handoff.note || null }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout: routing took too long')), ROUTE_LIMIT_MS)),
        ]);
        handoff.task = false;
        handoff.note = `${handoff.note} (renting enquiry opened in Property Management)`.trim();
    }
    catch (error) {
        const code = (error instanceof Error ? error.message : String(error)).split(':')[0]!.slice(0, 60);
        console.warn('[appAgent] renting inquiry not routed:', code);
        handoff.note = `${handoff.note} (renting enquiry not opened: ${code})`.trim();
    }
}
export function assertAgentActivated(): void {
    if (!config.enabled || !config.providerEnabled || !whatsapp.aiRepliesEnabled)
        throw new Error('WhatsApp agent is prepared but inactive');
}
type Delivery = {
    id: string;
    token: string;
    session: string;
    chat_wid: string;
    payload: {
        kind: 'text' | 'project' | 'media';
        text?: string;
        project_id?: string;
        unit_ids?: string[];
        file_id?: string;
        language?: 'ar' | 'en';
        handoff_ack?: boolean;
        /** A fixed line delivery writes: the company's handover line, for the reply limit's handover. */
        fixed?: 'handover';
    };
};
export function renderProjectPackage(ctx: AgentContext, payload: Delivery['payload']): string {
    const p = ctx.projects.find(p => p.id === payload.project_id);
    if (!p)
        throw new Error('Project no longer approved');
    const units = ctx.units.filter(u => payload.unit_ids?.includes(u.id));
    if (units.length !== (payload.unit_ids?.length ?? 0))
        throw new Error('Available units changed');
    // v2: the project's approved customer message (Projects → Project message) replaces the generated
    // name/district header when the manager wrote one; its files go out as media rows from the commit.
    const approved = payload.language === 'en' ? (p.approved_message?.body_en || p.approved_message?.body_ar) : (p.approved_message?.body_ar || p.approved_message?.body_en);
    const header = approved?.trim() ? [approved.trim()] : [p.name, p.district];
    return [...header, ...units.slice(0, 3).map(u => [u.code, u.type, u.bedrooms === null ? null : `${u.bedrooms} ${payload.language === 'en' ? 'bedrooms' : 'غرف'}`, u.area === null ? null : `${u.area} ${payload.language === 'en' ? 'm²' : 'م²'}`, u.price === null ? (payload.language === 'en' ? 'Price requires confirmation' : 'السعر يحتاج تأكيد') : `${u.price.toLocaleString('en-US')} ${payload.language === 'en' ? 'SAR' : 'ريال'}`].filter(Boolean).join(' · '))].filter(Boolean).join('\n');
}
/**
 * Reasons app_private.wa_agent_block gives that mean "not now", never "not this message": the row
 * goes back to waiting with nothing recorded (AGENTS.md, a line down). `line_down` is this
 * branch's; the billing pause and the new-contact cap come from the WhatsApp session's work
 * (migration 20261112700500, not on this branch yet). Any other reason still fails the delivery.
 */
export const DELIVERY_WAIT_REASONS: ReadonlySet<string> = new Set(['line_down', 'line_paused_billing', 'new_contact_cap']);
/** The public block check arrives with that migration; without it there is no reason to read. */
async function deliveryBlockReason(svc: SupabaseClient, o: { session: string; chat_wid: string; payload?: { handoff_ack?: boolean } }): Promise<string | null> {
    try {
        // Asked as delivery asks it: a handover's own acknowledgement may still go while a person has the chat.
        const { data, error } = await svc.rpc('app_wa_agent_block', { p_session: o.session, p_chat: o.chat_wid, p_delivery: true, p_handoff: o.payload?.handoff_ack === true });
        return error || typeof data !== 'string' ? null : data;
    }
    catch {
        return null;
    }
}
/** A send the gateway parked (sendOnLine on main returns this for a line it will not use now). */
type SendReceipt = { wid?: string | null } | { status: 'waiting'; reason?: string | null };
const parked = (r: SendReceipt): r is { status: 'waiting'; reason?: string | null } => (r as { status?: unknown }).status === 'waiting';
/** Delivery is fenced separately. A timeout after dispatch becomes uncertain, never an automatic resend. */
export async function deliverAgentOnce(svc: SupabaseClient): Promise<{
    sent: boolean;
    reason?: string;
}> {
    assertAgentActivated();
    if (!config.sendingEnabled || !whatsapp.sendingEnabled)
        return { sent: false, reason: 'sending_inactive' };
    const o = await rpc<Delivery | null>(svc, 'app_wa_agent_delivery_claim');
    if (!o)
        return { sent: false, reason: 'no_delivery' };
    let dispatched = false;
    let providerId: string | null = null;
    let receiptSaved = false;
    // A dead line is not a failed message: the row goes back to waiting, recorded as nothing.
    const waitForLine = async (reason = 'line_down') => {
        await rpc(svc, 'app_wa_agent_delivery_release', { p_id: o.id, p_token: o.token });
        return { sent: false, reason };
    };
    try {
        const registered = await requireRegisteredSession(o.session, true, true);
        // An official (Meta) line has no WAHA session, so the WAHA server would always call it down.
        // Its state is its registry row; sendOnLine makes the same choice, so the reply stays on this line.
        const official = await cloudLineForSend(o.session);
        if (official) {
            if (!official.open || !official.active)
                return await waitForLine();
        }
        else {
            const actual = await readLine(o.session, 'delivery', 2);
            if (actual.status !== 'WORKING')
                return await waitForLine();
            verifyPairedIdentity(registered.expected_phone, actual);
        }
        let body = o.payload.text;
        let mediaFileId: string | undefined;
        if (o.payload.fixed === 'handover') {
            // Written as a turn writes it: the company's own line or the default, with its names.
            const policy = await rpc<{ settings: unknown; rules?: unknown }>(svc, 'app_wa_agent_delivery_policy', { p_id: o.id, p_token: o.token });
            body = fixedLine(readAssistantRules(policy.rules), 'handover', o.payload.language === 'en' ? 'en' : 'ar', await loadCompanyProfile(svc), readAssistantSettings(policy.settings));
        }
        if (o.payload.kind === 'project') {
            const catalog = await rpc<Pick<AgentContext, 'projects' | 'units'>>(svc, 'app_wa_agent_catalog');
            body = renderProjectPackage(catalog as AgentContext, o.payload);
        }
        if (o.payload.kind === 'media') {
            const { data: f, error } = await svc.from('files').select('storage_bucket,storage_path,original_name,mime_type,status,record_id,size_bytes').eq('id', o.payload.file_id).maybeSingle();
            if (error || !f || f.status !== 'active' || f.storage_bucket !== 'wassel-files' || f.size_bytes > 15000000 || !(f.mime_type === 'application/pdf' || f.mime_type.startsWith('image/')))
                throw new Error('Approved customer file unavailable');
            const { data: signed, error: signError } = await svc.storage.from(f.storage_bucket).createSignedUrl(f.storage_path, 60);
            if (signError || !signed?.signedUrl)
                throw new Error('Private customer file unavailable');
            assertProjectUrl(signed.signedUrl);
            const result = await fetch(signed.signedUrl, { redirect: 'error', signal: AbortSignal.timeout(20000) });
            if (!result.ok)
                throw new Error('Customer file read failed');
            const bytes = await result.arrayBuffer();
            if (bytes.byteLength > 15000000)
                throw new Error('Customer file too large');
            const form = new FormData();
            form.set('file', new Blob([bytes], { type: f.mime_type }), f.original_name);
            mediaFileId = (await uploadFile(form)).fileId;
        }
        // Gate was checked at claim. Recheck the conversation version immediately before dispatch.
        const approved = await rpc<boolean>(svc, 'app_wa_agent_delivery_ready', { p_id: o.id, p_token: o.token });
        if (!approved) {
            if (await readDownLine(svc, o.session))
                return await waitForLine();
            const why = await deliveryBlockReason(svc, o);
            if (why && DELIVERY_WAIT_REASONS.has(why))
                return await waitForLine(why);
            // The chat moved on (a new customer message): the reply is stale, not broken. Cancelled
            // with the rest of its package; the newer turn answers. Anything else still fails.
            if (await rpc<boolean>(svc, 'app_wa_agent_delivery_supersede', { p_id: o.id, p_token: o.token }))
                return { sent: false, reason: 'superseded' };
            throw new Error('Delivery paused before dispatch');
        }
        dispatched = true;
        const receipt = await sendOnLine({ deviceId: o.session, phone: o.chat_wid, body, mediaFileId, reference: `ai:${o.id}`, delivery: true, handoff: o.payload.handoff_ack === true }) as SendReceipt;
        // The gateway kept it: it never left, so it is neither uncertain nor failed.
        if (parked(receipt))
            return await waitForLine(receipt.reason || 'line_down');
        if (!receipt.wid)
            throw new Error('Provider receipt missing');
        providerId = receipt.wid;
        // Persist provider receipt before ancillary chat/Sales writes. Recovery can inspect it without resending.
        await rpc(svc, 'app_wa_agent_delivery_finish', { p_id: o.id, p_token: o.token, p_provider: receipt.wid, p_uncertain: false });
        receiptSaved = true;
        const at = new Date().toISOString();
        await upsertChatMessage({ id: receipt.wid, chat_wid: o.chat_wid, conversation_record_id: uuidV5FromWidSync(o.chat_wid), device_id: o.session, flow: 'out', kind: mediaFileId ? 'document' : 'text', body: body ?? null, date: at, subtype: null, from_phone: null, to_phone: null, ack: 'sent', media_file_id: mediaFileId ?? null, media_mime: null, media_size: null, media_caption: null, quoted: null, reference: `ai:${o.id}` });
        const { error: mirrorError } = await svc.from('chat_messages').update({ send_source: 'ai' }).eq('id', receipt.wid);
        if (mirrorError)
            throw new Error('Agent chat marker needs review');
        await bumpConversationRecord({ chatWid: o.chat_wid, deviceId: o.session, messageId: receipt.wid, lastBody: body ?? '', lastAt: at, lastFlow: 'out', incrementUnread: false });
        return { sent: true };
    }
    catch (error) {
        // The gateway refused it before sending, so it never left.
        if (error instanceof WhatsAppLineDownError && !providerId)
            return await waitForLine();
        // The error's message only: never the customer's text.
        console.error('[appAgent] delivery failed:', o.id, dispatched ? 'after dispatch' : 'before dispatch', (error instanceof Error ? error.message : String(error)).slice(0, 200));
        // Receipt may already be durable; finish refuses a second transition in that case.
        await rpc(svc, 'app_wa_agent_delivery_finish', { p_id: o.id, p_token: o.token, p_provider: providerId, p_uncertain: dispatched }).catch(() => { });
        if (receiptSaved)
            await rpc(svc, 'app_wa_agent_reconcile_error', { p_id: o.id }).catch(() => { });
        return { sent: false, reason: dispatched ? 'delivery_uncertain_or_post_send_reconcile_failed' : 'pre_send_failed' };
    }
}

/**
 * The tick's clock (agent-turn's maxDuration is 120 s). Everything is measured from the request's
 * start: a turn is claimed only while a whole turn (config deadlineMs) plus a margin still fits
 * before TICK_DEADLINE_MS, and a delivery is started only with DELIVERY_MIN_MS left, so the tick
 * never starts work the function would be cut off in.
 */
export const TICK_DEADLINE_MS = 100_000;
export const TURN_MARGIN_MS = 5_000;
export const DELIVERY_MIN_MS = 30_000;
/** While sending is switched off, the timer is told not to post for deliveries or follow-ups this long. */
export const SENDING_REST_SECONDS = 300;
/** How many sales tasks that could not be made one tick tries again. */
const TASK_RETRIES_A_TICK = 10;
/** A retry may wait three seconds for the sales lock: none starts with less than this left of the round. */
export const TASK_RETRY_MIN_MS = 10_000;

/**
 * One round of the database timer (app-wa-agent-tick, migration 20261112500004), which replaces the
 * retired Fly polling worker (worker/src/appWhatsAppAgent). With sending on, due follow-up rounds
 * become deliveries and the replies already waiting go out first; then one turn at a time, each
 * followed at once by a delivery round, so a reply is sent as soon as its turn commits and never
 * waits behind other chats' turns. A delivery round sends until none is ready or one has to wait.
 * With sending off, turns still run and the database is told to rest the delivery and follow-up
 * part of app_wa_agent_due() (app_wa_agent_tick_rest), so the timer does not post every 5 seconds
 * for work this deployment will not do. Whatever is left waits for the next tick.
 *
 * The chats' memory updates come last, when no turn and no delivery is left for this tick: a slow or failed
 * one cannot hold back a reply, and they end inside the tick's deadline. They are awaited, so the request
 * stays open until they are done; the timer's other ticks keep answering meanwhile.
 */
export async function runAgentTick(svc: SupabaseClient, options: { startedAt?: number; deadlineMs?: number; turnMs?: number; now?: () => number; runTurn?: typeof runClaimedAgent; deliver?: typeof deliverAgentOnce } = {}): Promise<{
    turns: number;
    failed: number;
    delivered: number;
    stopped?: string;
}> {
    assertAgentActivated();
    const now = options.now ?? Date.now;
    const runTurn = options.runTurn ?? runClaimedAgent;
    const deliver = options.deliver ?? deliverAgentOnce;
    const endsAt = (options.startedAt ?? now()) + (options.deadlineMs ?? TICK_DEADLINE_MS);
    const turnNeeds = (options.turnMs ?? config.deadlineMs) + TURN_MARGIN_MS;
    const left = () => endsAt - now();
    const sending = config.sendingEnabled && whatsapp.sendingEnabled;
    let turns = 0, failed = 0, delivered = 0;
    let stopped: string | undefined;
    const memories: MemoryWork[] = [];
    const updateMemories = async () => {
        for (const work of memories)
            await work(left()).catch(() => { });
    };
    const deliveries = async (): Promise<string> => {
        for (;;) {
            if (left() < DELIVERY_MIN_MS)
                return 'time_budget';
            const result = await deliver(svc);
            if (!result.sent)
                return result.reason ?? 'no_delivery';
            delivered += 1;
        }
    };
    if (sending) {
        await rpc(svc, 'app_wa_agent_followup_tick');
        stopped = await deliveries();
    }
    for (;;) {
        if (left() < turnNeeds) {
            stopped = stopped === undefined || stopped === 'no_delivery' ? 'time_budget' : stopped;
            break;
        }
        const job = await rpc<{ id: string; token: string } | null>(svc, 'app_wa_agent_claim');
        if (!job)
            break;
        try {
            await runTurn(svc, job, undefined, undefined, work => memories.push(work));
            turns += 1;
        }
        catch (error) {
            // As agent-turn does for one turn: the job becomes a visible exception, never a silent retry.
            failed += 1;
            console.error('[appAgent] tick turn failed:', error instanceof Error ? error.message : String(error));
            await rpc(svc, 'app_wa_agent_fail', { p_job: job.id, p_token: job.token }).catch(() => { });
        }
        if (sending)
            stopped = await deliveries();
    }
    // Sales tasks that could not be made, one transaction each, after the replies: each may wait for the sales lock, so
    // they never hold a delivery or a turn back, and stop when the round is nearly over. An older database has none.
    for (let i = 0; i < TASK_RETRIES_A_TICK && left() >= TASK_RETRY_MIN_MS && await rpc<boolean>(svc, 'app_wa_agent_task_retry').catch(() => false); i++) { /* the next one */ }
    if (!sending) {
        // Older databases lack the rest: then the timer keeps posting, as before, and nothing else changes.
        await rpc(svc, 'app_wa_agent_tick_rest', { p_seconds: SENDING_REST_SECONDS }).catch(() => { });
        await updateMemories();
        return { turns, failed, delivered, stopped: 'sending_inactive' };
    }
    await updateMemories();
    return { turns, failed, delivered, stopped };
}

/** What the Try it panel shows. Nothing here is a message: no row of this reaches a chat. */
export interface AssistantTryResult {
    opening: string | null;
    reply: string | null;
    actions: AgentPlan['actions'];
    guard_problems: string[];
    fallback: boolean;
    model_used: boolean;
    /** The turn needed the model and this deployment has none yet. */
    model_off: boolean;
    mode: string;
    reply_hours_open: boolean;
}
type TryClaim = Pick<AgentContext, 'projects' | 'units' | 'unavailable_units'> & {
    id: string;
    token: string;
    messages: Array<{ role: 'customer' | 'agent'; text: string }>;
    now: string;
    settings: unknown;
    rules?: unknown;
    inside_team_hours: boolean;
    reply_hours_open: boolean;
    mode: string;
};
/**
 * The manager types as a customer and sees what the assistant would say. The same brain
 * and checks as a real turn, but with a stand-in conversation: no commit, no outbox and
 * nothing from the connection module, so it cannot reach WhatsApp. Runs after the request
 * has answered; the page reads the row. A failure is recorded on the row.
 */
export async function runAssistantTry(svc: SupabaseClient, id: string, generate?: Generate): Promise<void> {
    const claim = await rpc<TryClaim | null>(svc, 'app_wa_agent_try_claim', { p_id: id });
    if (!claim)
        return;
    try {
        const context: AgentContext = {
            session: 'try', chat_wid: 'try', client_id: 'try', now: claim.now, language: chatLanguage(claim.messages),
            messages: claim.messages.map((m, i) => ({ id: `try-${i}`, role: m.role, text: m.text, at: claim.now })),
            calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [],
            projects: claim.projects, units: claim.units, unavailable_units: claim.unavailable_units ?? [], company: await loadCompanyProfile(svc), settings: readAssistantSettings(claim.settings), rules: readAssistantRules(claim.rules), inside_team_hours: claim.inside_team_hours,
            // Try shows the renting line where the company rents; it never routes anything (review RV-O1).
            renting: await companyRents(svc),
        };
        const live = generate ?? (modelActive() ? createAgentGenerator('assistant_try', { kind: 'assistant_try', id }) : null);
        let modelOff = false;
        const plan = await planAgentTurn(context, live ?? (async () => { modelOff = true; throw new Error('Model not connected'); }));
        const result: AssistantTryResult = {
            opening: modelOff ? null : plan.opening ?? null, reply: modelOff ? null : plan.reply, actions: modelOff ? [] : plan.actions,
            guard_problems: modelOff ? [] : plan.guard_problems, fallback: plan.fallback, model_used: plan.model_used === true && !modelOff, model_off: modelOff,
            mode: claim.mode, reply_hours_open: claim.reply_hours_open,
        };
        await rpc(svc, 'app_wa_agent_try_finish', { p_id: id, p_token: claim.token, p_result: result, p_error: null });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('[appAgent] try failed:', message);
        await rpc(svc, 'app_wa_agent_try_finish', { p_id: id, p_token: claim.token, p_result: null, p_error: message });
    }
}
export type { AgentPlan };
