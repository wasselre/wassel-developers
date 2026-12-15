// When a template comes to ask for different values (its shape, templateShape), the broadcasts and flow steps whose
// values were filled for the old shape stop sending them (15 Dec 2026):
// - broadcasts and flow steps saved before shapes were recorded first take the old shape, so the change counts for them;
// - a scheduled broadcast goes back to drafts (its recipients are drawn again when it is scheduled);
// - a broadcast already sending stops for the rest, as a stop by a person does; what was sent stays sent;
// - a flow step keeps its old shape: its send is refused and the flow cannot be switched on again until the step's
//   values are filled for the new shape.
import { getServiceSupabase } from '../supabaseServer.js';
import { cloudLines } from './lines.js';
import { waWalletHoldRelease, type WalletClient } from '../whatsappBilling.js';

export interface ShapeChangeResult { returned: number; stopped: number; flows: number }

type Node = { type?: string; name?: string; language?: string; shape?: string };
type Graph = { nodes?: Node[] } & Record<string, unknown>;

/** Gives the template steps of a graph that carry no shape the old one; null when nothing changed. */
function stampSteps(graph: unknown, name: string, language: string, shape: string): Graph | null {
  const g = graph as Graph | null;
  if (!g || !Array.isArray(g.nodes)) return null;
  let changed = false;
  const nodes = g.nodes.map((n) => {
    if (n?.type !== 'template' || n.name !== name || n.language !== language || typeof n.shape === 'string') return n;
    changed = true;
    return { ...n, shape };
  });
  return changed ? { ...g, nodes } : null;
}

export async function templateShapeChanged(wabaId: string, name: string, language: string, oldShape: string, newShape: string): Promise<ShapeChangeResult> {
  const result: ShapeChangeResult = { returned: 0, stopped: 0, flows: 0 };
  if (oldShape === newShape) return result;
  const db = getServiceSupabase();
  const sessions = (await cloudLines()).filter((l) => l.wabaId === wabaId).map((l) => l.session);
  const now = new Date().toISOString();

  if (sessions.length > 0) {
    const { error: stampError } = await db.from('app_whatsapp_broadcasts').update({ params_shape: oldShape })
      .eq('template_name', name).eq('template_language', language).in('session_name', sessions)
      .in('status', ['draft', 'scheduled', 'sending']).is('params_shape', null);
    if (stampError) throw new Error(`Broadcasts: ${stampError.message}`);

    const { data: casts, error: castError } = await db.from('app_whatsapp_broadcasts').select('id, status, version, params_shape, wallet_hold_ref')
      .eq('template_name', name).eq('template_language', language).in('session_name', sessions).in('status', ['scheduled', 'sending']);
    if (castError) throw new Error(`Broadcasts: ${castError.message}`);
    for (const b of (casts ?? []) as Array<{ id: string; status: string; version: number; params_shape: string | null; wallet_hold_ref?: string | null }>) {
      if (b.params_shape === newShape) continue;
      if (b.status === 'scheduled') {
        // Back to drafts, as if never scheduled: its recipients are drawn again, and its wallet hold (wallet-paid Meta
        // only) opened again, when it is scheduled once more.
        if (b.wallet_hold_ref) await waWalletHoldRelease(db as unknown as WalletClient, b.wallet_hold_ref, 'broadcast_template_changed');
        const { error: dropError } = await db.from('app_whatsapp_broadcast_recipients').delete().eq('broadcast_id', b.id).eq('status', 'pending');
        if (dropError) throw new Error(`Broadcasts: ${dropError.message}`);
        const { data: moved, error: moveError } = await db.from('app_whatsapp_broadcasts')
          .update({ status: 'draft', scheduled_at: null, total: 0, version: b.version + 1, updated_at: now, last_error: 'template_values_changed', wallet_hold_ref: null, wallet_hold_amount: null })
          .eq('id', b.id).eq('status', 'scheduled').select('id');
        if (moveError) throw new Error(`Broadcasts: ${moveError.message}`);
        result.returned += (moved ?? []).length;
      } else {
        const { error: skipError } = await db.from('app_whatsapp_broadcast_recipients')
          .update({ status: 'skipped', error: { reason: 'template_changed' }, updated_at: now }).eq('broadcast_id', b.id).eq('status', 'pending');
        if (skipError) throw new Error(`Broadcasts: ${skipError.message}`);
        const { data: stopped, error: stopError } = await db.from('app_whatsapp_broadcasts')
          .update({ status: 'cancelled', finished_at: now, version: b.version + 1, updated_at: now, last_error: 'template_values_changed' }).eq('id', b.id).eq('status', 'sending').select('id');
        if (stopError) throw new Error(`Broadcasts: ${stopError.message}`);
        result.stopped += (stopped ?? []).length;
      }
    }
  }

  const { data: flows, error: flowError } = await db.from('app_whatsapp_flows').select('id, graph, published_graph').in('status', ['draft', 'active', 'paused']);
  if (flowError) throw new Error(`Flows: ${flowError.message}`);
  for (const f of (flows ?? []) as Array<{ id: string; graph: unknown; published_graph: unknown }>) {
    const graph = stampSteps(f.graph, name, language, oldShape);
    const published = stampSteps(f.published_graph, name, language, oldShape);
    if (!graph && !published) continue;
    const { error } = await db.from('app_whatsapp_flows').update({ ...(graph ? { graph } : {}), ...(published ? { published_graph: published } : {}) }).eq('id', f.id);
    if (error) throw new Error(`Flows: ${error.message}`);
    result.flows += 1;
  }
  return result;
}
