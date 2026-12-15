/**
 * Sends due broadcast messages, a batch at a time, within the timer's time budget. Each
 * recipient is claimed in the database first (app_whatsapp_broadcast_claim), so two timers
 * never send the same message, and Meta's id is kept so a receipt can find it.
 */

import { builtInVariables, interpolate } from '../../../src/lib/whatsappFlows/text.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { recordOutboundMessage } from '../whatsappSendAuth.js';
import { HaberchatError } from '../whatsappTypes.js';
import { broadcastsOn } from './automation.js';
import { cloudLineBySession, type CloudLineRecord } from './lines.js';
import { sendCloudTemplate } from './send.js';

interface Claimed {
  broadcast_id: string;
  chat_wid: string;
  name: string | null;
  session_name: string;
  template_name: string;
  template_language: string;
  params: string[];
}

export interface BroadcastTurn {
  sent: number;
  failed: number;
  retried: number;
}

export async function sendDueBroadcasts(budgetMs = 40_000, batch = 50): Promise<BroadcastTurn> {
  const turn: BroadcastTurn = { sent: 0, failed: 0, retried: 0 };
  if (!broadcastsOn()) return turn;
  const db = getServiceSupabase();
  const lines = new Map<string, CloudLineRecord | null>();
  const downLines = new Set<string>();
  // The template shape each broadcast's values were saved for (params_shape); null before shapes were recorded.
  const shapes = new Map<string, string | null>();
  const shapeFor = async (id: string) => {
    if (!shapes.has(id)) {
      const { data: b, error: readError } = await db.from('app_whatsapp_broadcasts').select('params_shape').eq('id', id).maybeSingle();
      if (readError) throw new Error(`Broadcast: ${readError.message}`);
      shapes.set(id, (b as { params_shape: string | null } | null)?.params_shape ?? null);
    }
    return shapes.get(id) ?? null;
  };

  const started = Date.now();

  while (Date.now() - started < budgetMs) {
    // Each batch reads its lines again, so a pause during a long turn holds the rest (review M3).
    lines.clear();
    const { data, error } = await db.rpc('app_whatsapp_broadcast_claim', { p_limit: batch });
    if (error) throw new Error(`Broadcast claim: ${error.message}`);
    const claimed = (data ?? []) as Claimed[];
    if (claimed.length === 0) break;

    for (const row of claimed) {
      const done = async (messageId: string | null, failure: Record<string, unknown> | null, retry: boolean) => {
        const { error: resultError } = await db.rpc('app_whatsapp_broadcast_sent', {
          p_broadcast: row.broadcast_id, p_chat_wid: row.chat_wid, p_message_id: messageId, p_error: failure, p_retry: retry,
        });
        if (resultError) throw new Error(`Broadcast result: ${resultError.message}`);
      };
      // Out of time or a line that refused: the rest go back to wait for the next round.
      if (downLines.has(row.session_name) || Date.now() - started >= budgetMs) {
        await done(null, null, true);
        turn.retried += 1;
        continue;
      }
      if (!lines.has(row.session_name)) lines.set(row.session_name, await cloudLineBySession(row.session_name));
      const line = lines.get(row.session_name);
      // A paused or unchecked line holds its recipients: they wait and go once it is active again (the claim then
      // skips them; this covers a pause between the claim and the send).
      if (line && !line.active) {
        await done(null, null, true);
        downLines.add(row.session_name);
        turn.retried += 1;
        continue;
      }
      if (!line?.active) {
        await done(null, { code: 'LINE_NOT_ACTIVE', message: 'The official line is not active.' }, false);
        turn.failed += 1;
        continue;
      }
      const phone = row.chat_wid.startsWith('bsuid:') ? row.chat_wid.slice('bsuid:'.length) : `+${row.chat_wid.split('@')[0] ?? ''}`;
      const scope = builtInVariables({ name: row.name, phone });
      const params = row.params.map((p) => interpolate(p, scope));
      const reference = `broadcast:${row.broadcast_id}:${row.chat_wid}`;
      try {
        const sent = await sendCloudTemplate(line, phone, { name: row.template_name, language: row.template_language, bodyParams: params, shape: await shapeFor(row.broadcast_id) }, reference);
        await done(sent.wid, null, false);
        await recordOutboundMessage({
          chatWid: row.chat_wid,
          deviceId: line.session,
          body: `[${row.template_name}] ${params.join(' · ')}`.trim(),
          reference,
          sendSource: 'broadcast',
          messageWid: sent.wid,
          outcome: 'accepted',
        });
        turn.sent += 1;
      } catch (err) {
        if (!(err instanceof HaberchatError)) throw err;
        const body = err.body as { code?: string; meta_code?: number | null; retryable?: boolean } | undefined;
        if (body?.code === 'LINE_REFUSED') downLines.add(row.session_name);
        // A template that changed under a claimed batch: the change returns the broadcast to drafts, so the customer
        // waits there and gets the corrected message once it is scheduled again (release review R6).
        const retry = body?.retryable === true || body?.code === 'LINE_REFUSED' || body?.code === 'TEMPLATE_VALUES_CHANGED';
        await done(null, { code: body?.code ?? null, meta_code: body?.meta_code ?? null, message: err.message.slice(0, 300) }, retry);
        if (retry) turn.retried += 1;
        else turn.failed += 1;
      }
    }
  }
  return turn;
}
