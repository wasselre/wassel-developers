import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/client-summary
 *
 * Writes a short, sales-ready Arabic "who is this client and where are we with
 * them" summary from facts the CALLER resolved under its own access. Since
 * 2026-10-18 the task page and the My Work popup read the saved summary
 * (app_client_summary, written by /api/client-summary-worker); this on-demand
 * route stays for callers that summarize facts they already hold.
 *
 * The model receives ONLY those facts, never queries the DB, and must never
 * invent one. Kimi K3 without thinking (someone is waiting), the one outbound
 * request the client summary capability allows (src/lib/isolation/clientSummary.ts).
 *
 * Body: { facts, language?: 'ar'|'en' }
 * Returns: { result: string }
 */

import { withAuth, jsonError, jsonOk } from './_lib/auth.js';
import { callerSupabase, requirePermission } from './_lib/workspaceAccess.js';
import { apiPathEnabled } from '../src/lib/isolation/policy.js';
import { walletBudgetText } from '../src/lib/aiUsage/wallet.js';
import { SYSTEM_PROMPT, kimiSummary, summaryUserContent } from './_lib/clientSummaryAi.js';
import { isAiBudgetRefusal } from './_lib/aiUsage.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

// The caller keeps the newest items under this cap.
const MAX_FACTS_CHARS = 60_000;

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    // Both: the facts are a client's (clients.view) and the summary is its own feature (client_summary.view).
    await requirePermission(req, [['sales', 'clients.view']]);
    await requirePermission(req, [['sales', 'client_summary.view']]);
    let body: { facts?: unknown; language?: 'ar' | 'en' };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    if (body.facts == null) return jsonError(400, 'facts is required');
    let size: number;
    try {
      size = JSON.stringify(body.facts).length;
    } catch {
      return jsonError(400, 'facts is not serializable');
    }
    if (size > MAX_FACTS_CHARS) return jsonError(400, `facts too large (${size} chars; max ${MAX_FACTS_CHARS})`);
    try {
      const result = await kimiSummary({ system: SYSTEM_PROMPT, user: summaryUserContent(body.language === 'en' ? 'en' : 'ar', body.facts),
        thinking: false, callSite: 'api/client-summary', timeoutMs: 55_000, userId: user.userId });
      return jsonOk({ result });
    } catch (err) {
      if (isAiBudgetRefusal(err)) {
        if (err.reason === 'feature_not_offered') {
          return jsonError(409, body.language === 'en'
            ? 'Client summaries are not in your plan. Ask Wassel.'
            : 'ملخصات العملاء ليست ضمن باقتك. تواصل مع وصل.');
        }
        if (err.reason === 'budget_reached') {
          let billingMode: string | null = null;
          try {
            const { data, error } = await callerSupabase(req).rpc('app_ai_billing_mode');
            if (!error && typeof data === 'string') billingMode = data;
          } catch {
            billingMode = null;
          }
          if (billingMode === 'wallet') {
            return jsonError(409, walletBudgetText(body.language !== 'en', apiPathEnabled('/api/billing/pay')));
          }
          if (billingMode === 'ai_postpaid') {
            return jsonError(409, 'AI is paused: the AI ceiling for this month is reached. An admin can raise it in Settings > AI use.');
          }
          return jsonError(409, body.language === 'en'
            ? 'AI summaries are paused for now. They resume by themselves; see Settings > AI use.'
            : 'ملخصات العملاء متوقفة مؤقتًا. تستأنف تلقائيًا؛ راجع استخدام الذكاء الاصطناعي.');
        }
        return jsonError(409, 'AI summaries are paused for now. They resume by themselves; see Settings > AI use.');
      }
      return jsonError(502, `client-summary failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

export default isolatedHandler(handler);
