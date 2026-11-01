import { loadCompanyProfile } from '../companyProfile.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AgentContext, AgentPlan } from '../../../src/lib/whatsappAgent/types.js';
import { readStoredProfiles } from '../clientPrefs/profileTarget.js';
import { languageOf, planAgentTurn, type Generate } from './brain.js';
import { createAgentGenerator } from './provider.js';
import config from '../../../config/whatsapp-agent.json';
import whatsapp from '../../../config/whatsapp.json';
import { requireRegisteredSession, verifyPairedIdentity } from '../whatsappConnection.js';
import { getSessionStatus, sendMessage, uploadFile } from '../waha.js';
import { upsertChatMessage, bumpConversationRecord, uuidV5FromWidSync } from '../chatIngest.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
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
    const latest = [...raw.messages].reverse().find(m => m.role === 'customer');
    return { ...raw, language: languageOf(latest?.text ?? ''), profiles: profiles.map(p => ({ id: p.id, name: p.name, preferences: Object.fromEntries(fields.map(key => [key, (p.id === activeId ? d : p.data)[key] ?? null])) })) };
}
export async function runClaimedAgent(svc: SupabaseClient, job: {
    id: string;
    token: string;
}, generate: Generate = createAgentGenerator()): Promise<{
    committed: boolean;
    reason?: string;
}> {
    const snapshot = await rpc<AgentContext & {
        client_preferences?: Record<string, unknown>;
    }>(svc, 'app_wa_agent_context', { p_job: job.id, p_token: job.token });
    const context = { ...contextFromSnapshot(snapshot), company: await loadCompanyProfile(svc) };
    const plan = await planAgentTurn(context, generate);
    return rpc(svc, 'app_wa_agent_commit', { p_job: job.id, p_token: job.token, p_plan: plan });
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
    };
};
export function renderProjectPackage(ctx: AgentContext, payload: Delivery['payload']): string {
    const p = ctx.projects.find(p => p.id === payload.project_id);
    if (!p)
        throw new Error('Project no longer approved');
    const units = ctx.units.filter(u => payload.unit_ids?.includes(u.id));
    if (units.length !== (payload.unit_ids?.length ?? 0))
        throw new Error('Available units changed');
    return [p.name, p.district, ...units.slice(0, 3).map(u => [u.code, u.type, u.bedrooms === null ? null : `${u.bedrooms} ${payload.language === 'en' ? 'bedrooms' : 'غرف'}`, u.area === null ? null : `${u.area} ${payload.language === 'en' ? 'm²' : 'م²'}`, u.price === null ? (payload.language === 'en' ? 'Price requires confirmation' : 'السعر يحتاج تأكيد') : `${u.price.toLocaleString('en-US')} ${payload.language === 'en' ? 'SAR' : 'ريال'}`].filter(Boolean).join(' · '))].filter(Boolean).join('\n');
}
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
    try {
        const registered = await requireRegisteredSession(o.session, true, true);
        const actual = await getSessionStatus(o.session);
        if (actual.status !== 'WORKING')
            throw new Error('WhatsApp session is not ready');
        verifyPairedIdentity(registered.expected_phone, actual);
        let body = o.payload.text;
        let mediaFileId: string | undefined;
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
        if (!approved)
            throw new Error('Delivery paused before dispatch');
        dispatched = true;
        const receipt = await sendMessage({ deviceId: o.session, phone: o.chat_wid, body, mediaFileId, reference: `ai:alk:${o.id}` });
        if (!receipt.wid)
            throw new Error('Provider receipt missing');
        providerId = receipt.wid;
        // Persist provider receipt before ancillary chat/Sales writes. Recovery can inspect it without resending.
        await rpc(svc, 'app_wa_agent_delivery_finish', { p_id: o.id, p_token: o.token, p_provider: receipt.wid, p_uncertain: false });
        receiptSaved = true;
        const at = new Date().toISOString();
        await upsertChatMessage({ id: receipt.wid, chat_wid: o.chat_wid, conversation_record_id: uuidV5FromWidSync(o.chat_wid), device_id: o.session, flow: 'out', kind: mediaFileId ? 'document' : 'text', body: body ?? null, date: at, subtype: null, from_phone: null, to_phone: null, ack: 'sent', media_file_id: mediaFileId ?? null, media_mime: null, media_size: null, media_caption: null, quoted: null, reference: `ai:alk:${o.id}` });
        const { error: mirrorError } = await svc.from('chat_messages').update({ send_source: 'ai' }).eq('id', receipt.wid);
        if (mirrorError)
            throw new Error('Agent chat marker needs review');
        await bumpConversationRecord({ chatWid: o.chat_wid, deviceId: o.session, messageId: receipt.wid, lastBody: body ?? '', lastAt: at, lastFlow: 'out', incrementUnread: false });
        return { sent: true };
    }
    catch {
        // Receipt may already be durable; finish refuses a second transition in that case.
        await rpc(svc, 'app_wa_agent_delivery_finish', { p_id: o.id, p_token: o.token, p_provider: providerId, p_uncertain: dispatched }).catch(() => { });
        if (receiptSaved)
            await rpc(svc, 'app_wa_agent_reconcile_error', { p_id: o.id }).catch(() => { });
        return { sent: false, reason: dispatched ? 'delivery_uncertain_or_post_send_reconcile_failed' : 'pre_send_failed' };
    }
}
export type { AgentPlan };
