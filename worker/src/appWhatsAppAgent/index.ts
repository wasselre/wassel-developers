/**
 * RETIRED (AI-11, 2026-11-12): the database timer app-wa-agent-tick (migration 20261112500004)
 * drives /api/whatsapp/agent-turn instead, so the agent no longer needs this Fly polling worker,
 * `workerEnabled` or `workersEnabled`. Kept, unused, for reference and as a fallback the owner
 * could revive by a reviewed capability change.
 *
 * Prepared module; deliberately not imported by worker startup. No startup import or armed scheduler.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import agent from '../../../config/whatsapp-agent.json' with { type: 'json' };
import isolation from '../../../config/isolation.json' with { type: 'json' };
import { requireAppUrl } from '../lib/isolationPolicy.js';
export async function drainWhatsAppAgentOnce(svc: SupabaseClient, lane: 'model' | 'delivery' | 'both' = 'both'): Promise<{
    ran: boolean;
    reason?: string;
}> {
    if (!isolation.workersEnabled || !agent.enabled || !agent.workerEnabled)
        return { ran: false, reason: 'worker_inactive' };
    const secret = process.env.APP_WHATSAPP_AGENT_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32)
        throw new Error('Independent worker secret required');
    const invoke = async (body: Record<string, unknown>) => {
        const response = await fetch(requireAppUrl(process.env.APP_ORIGIN) + '/api/whatsapp/agent-turn', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-app-agent-secret': secret }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(100000) });
        if (!response.ok)
            throw new Error('Agent API failed');
        return response.json();
    };
    const { data: job, error } = lane === 'delivery' ? { data: null, error: null } : await svc.rpc('app_wa_agent_claim');
    if (error)
        throw new Error('Agent claim failed');
    if (job) {
        try {
            await invoke({ action: 'turn', job_id: job.id, token: job.token });
        }
        catch {
            await svc.rpc('app_wa_agent_fail', { p_job: job.id, p_token: job.token });
            throw new Error('Agent turn failed; review job before retry');
        }
    }
    if (lane !== 'model' && agent.sendingEnabled) {
        // Due follow-up rounds become delivery rows here; every delivery check still applies.
        const { error: tickError } = await svc.rpc('app_wa_agent_followup_tick');
        if (tickError)
            throw new Error('Agent follow-up tick failed');
        await invoke({ action: 'deliver' });
    }
    return { ran: !!job };
}
/** Explicit startup hook for the independently deployed agent process after capability review. */
export async function runWhatsAppAgentWorker(svc: SupabaseClient, signal: AbortSignal): Promise<void> {
    if (!isolation.workersEnabled || !agent.enabled || !agent.workerEnabled)
        return;
    const loop = async (lane: 'model' | 'delivery', ms: number) => {
        while (!signal.aborted) {
            try {
                await drainWhatsAppAgentOnce(svc, lane);
            }
            catch {
                console.error('Agent lane failed; inspect durable job/delivery exceptions.');
            }
            try {
                await delay(ms, undefined, { signal });
            }
            catch {
                break;
            }
        }
    };
    await Promise.all([loop('model', 2000), loop('delivery', 1000)]);
}
