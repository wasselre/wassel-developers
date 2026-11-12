import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
export function authorized(req: IncomingMessage): boolean {
    const secret = process.env.APP_WHATSAPP_AGENT_SECRET;
    const supplied = req.headers['x-app-agent-secret'];
    if (!secret || Buffer.byteLength(secret) < 32 || typeof supplied !== 'string')
        return false;
    const a = Buffer.from(secret), b = Buffer.from(supplied);
    return a.length === b.length && timingSafeEqual(a, b);
}
/**
 * The database timer's bearer (app-wa-agent-tick, migration 20261112500004): the vault's
 * wa_agent_tick_secret, the same value as APP_WA_AGENT_TICK_SECRET. It may only ask for a tick.
 */
export function tickAuthorized(req: IncomingMessage, secret = process.env.APP_WA_AGENT_TICK_SECRET): boolean {
    const supplied = req.headers.authorization;
    if (!secret || Buffer.byteLength(secret) < 32 || typeof supplied !== 'string')
        return false;
    const a = Buffer.from(`Bearer ${secret}`), b = Buffer.from(supplied);
    return a.length === b.length && timingSafeEqual(a, b);
}
export async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
    const parsed = (req as IncomingMessage & {
        body?: unknown;
    }).body;
    let value: unknown = parsed;
    if (parsed === undefined) {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const part of req) {
            const c = Buffer.from(part);
            size += c.length;
            if (size > 4096)
                throw new Error('Too large');
            chunks.push(c);
        }
        value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    if (typeof value === 'string')
        value = JSON.parse(value);
    if (!value || typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 4096)
        throw new Error('Invalid request');
    return value as Record<string, unknown>;
}
export function respond(res: ServerResponse, status: number, value: unknown): void { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); }
export const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
