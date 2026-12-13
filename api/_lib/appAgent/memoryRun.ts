import type { SupabaseClient } from '@supabase/supabase-js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { isAiBudgetRefusal } from '../aiUsage.js';
import { createMemoryGenerator, type TextGenerate } from './provider.js';
import { readableMessages } from './spokenCodes.js';
import {
    coveredBy, hiddenBacklog, KEEP_UNFOLDED, MEMORY_SYSTEM, memoryInput, MemoryFailure, messagesToFold, nextPiece, parseMemory, readMemory, sameCoverage,
    type ChatMemory,
} from './memory.js';

type Message = AgentContext['messages'][number];

/** Work per turn: at most this many saved pieces and model calls, inside this time. What is left waits for the chat's next turn. */
export const MEMORY_PIECES = 2;
export const MEMORY_CALLS = 3;
export const MEMORY_RUN_MS = 25_000;
/** No model call starts with less time than this left. */
export const MEMORY_CALL_MIN_MS = 6_000;

/** One line per event, for the logs: codes, counts and the job id only. Never a customer's words, name or number. */
export function logMemory(event: string, fields: Record<string, string | number | boolean | null>): void {
    console.warn('[appAgent] chat memory:', JSON.stringify({ event, ...fields }));
}

function reasonOf(error: unknown): string {
    if (error instanceof MemoryFailure) return error.reason;
    if (isAiBudgetRefusal(error)) return 'ai_budget';
    const e = error as { name?: unknown; status?: unknown } | null;
    if (typeof e?.status === 'number') return `provider_${e.status}`;
    return /abort|timeout/i.test(error instanceof Error ? `${error.name} ${error.constructor.name}` : '') ? 'timeout' : 'error';
}

/** The message kinds app_private.wa_agent_context leaves out. */
const SKIPPED_KINDS = '(reaction,revoked,notification,call_log,protocol)';
const left = (text: string, n: number) => (text.length <= n ? text : Array.from(text).slice(0, n).join(''));

/**
 * The chat's messages straight from the table, oldest first. The turn's context (app_private.wa_agent_context) holds
 * only the newest 40, so a larger backlog is read here: same chat and line, same kinds, order and text as that function
 * (memoryDatabase.test.ts compares the two on the same rows; change them together).
 */
export async function readChatMessages(svc: SupabaseClient, chat: { session: string; chat_wid: string }, from: string | null, limit: number): Promise<Message[]> {
    let query = svc.from('chat_messages').select('id,flow,kind,body,transcript,media_caption,send_source,date')
        .eq('chat_wid', chat.chat_wid).eq('device_id', chat.session).not('kind', 'in', SKIPPED_KINDS);
    if (from) query = query.gte('date', from);
    const { data, error } = await query.order('date').order('created_at').order('id').limit(limit);
    if (error || !data) throw new MemoryFailure('read_failed');
    return readableMessages((data as Array<{ id: string; flow: string; kind: string; body: string | null; transcript: string | null; media_caption: string | null; send_source: string | null; date: string }>).map(s => ({
        id: s.id,
        role: s.flow === 'in' ? 'customer' : s.send_source === 'ai' || s.send_source === 'opt_out' ? 'agent' : 'human',
        text: left((s.kind === 'audio' ? s.transcript : s.body || s.transcript || s.media_caption) || '[MEDIA_UNTRANSCRIBED]', 4000),
        at: s.date,
        media: s.flow === 'in' && (s.kind === 'image' || s.kind === 'document' || s.kind === 'video') ? s.kind : null,
        voice: s.flow === 'in' && s.kind === 'audio' && s.transcript ? true : null,
    })));
}

/** The summary as it is stored now: another turn of the same chat may have moved it on. */
async function savedMemory(svc: SupabaseClient, chat: { session: string; chat_wid: string }): Promise<ChatMemory | null> {
    const { data, error } = await svc.from('app_wa_agent_conversations').select('memory').eq('session', chat.session).eq('chat_wid', chat.chat_wid).maybeSingle();
    if (error || !data) throw new MemoryFailure('read_failed');
    return readMemory((data as { memory: Record<string, unknown> | null }).memory?.summary);
}

const READ_LIMIT = 100;
/** What the summary does not hold yet, oldest first. `more`: the read was full, so there may be further messages. */
async function backlog(svc: SupabaseClient, context: AgentContext, memory: ChatMemory | null): Promise<{ queue: Message[]; more: boolean }> {
    if (!hiddenBacklog(context.messages, memory)) return { queue: messagesToFold(context.messages, memory), more: false };
    const rows = await readChatMessages(svc, context, memory?.covered_from ?? null, READ_LIMIT);
    const recent = context.messages.slice(-KEEP_UNFOLDED);
    const keep = new Set(recent.map(m => m.id));
    const firstKept = Date.parse(recent[0]!.at);
    const end = rows.findIndex(m => keep.has(m.id) || Date.parse(m.at) > firstKept);
    const covered = coveredBy(memory);
    return { queue: (end < 0 ? rows : rows.slice(0, end)).filter(m => !covered(m)), more: end < 0 && rows.length === READ_LIMIT };
}

/**
 * Folds messages older than the window into the chat's summary, after the turn is saved. Best effort: it never throws,
 * and whatever it does not do stays visible to the next turn, whose history includes every message the summary does
 * not hold (historyFor), and is folded then.
 *
 * Two turns of one chat can overlap. The summary, its facts and its marker are always saved together, and nothing is
 * saved over a summary that changed since this run read it. The check and the save are two calls, so a save may still
 * land in between; the older summary then carries its older marker, and its missing messages are read and folded again.
 */
export async function updateChatMemory(svc: SupabaseClient, job: { id: string; token: string }, context: AgentContext, generate?: TextGenerate, entity?: { kind: string; id: string }, budgetMs = MEMORY_RUN_MS): Promise<boolean> {
    const endsAt = Date.now() + Math.min(budgetMs, MEMORY_RUN_MS);
    const counts = { job: job.id, waiting: context.messages.length, piece: 0, calls: 0, saved: 0 };
    try {
        let base = await savedMemory(svc, context);
        const { queue, more } = await backlog(svc, context, base);
        counts.waiting = queue.length;
        let size: number | undefined;
        while (queue.length && counts.saved < MEMORY_PIECES && counts.calls < MEMORY_CALLS) {
            const timeLeft = endsAt - Date.now();
            if (timeLeft < MEMORY_CALL_MIN_MS) throw new MemoryFailure('no_time');
            const piece = nextPiece(queue, size);
            counts.piece = piece.length;
            counts.calls += 1;
            let next: ReturnType<typeof parseMemory>;
            try {
                generate ??= createMemoryGenerator(entity);
                next = parseMemory(await generate(MEMORY_SYSTEM, memoryInput(base, piece), AbortSignal.timeout(timeLeft)), piece, base);
            }
            catch (error) {
                // A cut-off or unreadable answer: once more with half as much to write about.
                if (!(error instanceof MemoryFailure) || piece.length < 2 || counts.calls >= MEMORY_CALLS) throw error;
                logMemory('retry', { ...counts, reason: error.reason });
                size = Math.ceil(piece.length / 2);
                continue;
            }
            if (!sameCoverage(base, await savedMemory(svc, context))) {
                logMemory('newer_summary_kept', counts);
                return counts.saved > 0;
            }
            const { data, error } = await svc.rpc('app_wa_agent_memory_save', { p_job: job.id, p_token: job.token, p_memory: next.memory });
            if (error) throw new MemoryFailure('save_failed');
            if (data !== true) throw new MemoryFailure('save_refused');
            base = next.memory;
            queue.splice(0, piece.length);
            counts.saved += 1;
            counts.waiting = queue.length;
            if (next.trimmed) logMemory('facts_trimmed', { job: job.id, entries: next.trimmed });
        }
        if (queue.length) logMemory('backlog_left', { ...counts, more });
        return counts.saved > 0;
    }
    catch (error) {
        logMemory('failed', { ...counts, reason: reasonOf(error) });
        return false;
    }
}
