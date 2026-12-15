// When a template comes to ask for different values (its shape, templateShape), what was filled for the old shape
// stops sending it (15 Dec 2026), on that template's account only:
// - broadcasts (app_whatsapp_template_shape_changed, under the claim's lock): unfinished ones saved before shapes were
//   recorded take the old shape; scheduled and sending ones go back to drafts, keeping whoever was already sent so a
//   new schedule never sends to them twice (one sending on a wallet hold stops instead, so the hold settles);
// - flows: template steps saved before shapes were recorded take the old shape; a running flow with a step filled for
//   another shape is paused (its runs stop at their next step, as a person's pause does) until the step's values are
//   checked and the flow is switched on again, which refuses such a step.
import { getServiceSupabase } from '../supabaseServer.js';
import { cloudLines } from './lines.js';
import { waWalletHoldRelease, type WalletClient } from '../whatsappBilling.js';

export interface ShapeChangeResult { returned: number; stopped: number; flows: number; paused: number }

type Node = { type?: string; name?: string; language?: string; shape?: string };
type Graph = { nodes?: Node[] } & Record<string, unknown>;

const isStep = (n: Node | null | undefined, name: string, language: string) => n?.type === 'template' && n.name === name && n.language === language;

/** The graph with this template's unshaped steps given the old shape; null when none needed it. */
function stampSteps(graph: unknown, name: string, language: string, shape: string): Graph | null {
  const g = graph as Graph | null;
  if (!g || !Array.isArray(g.nodes)) return null;
  let changed = false;
  const nodes = g.nodes.map((n) => {
    if (!isStep(n, name, language) || typeof n.shape === 'string') return n;
    changed = true;
    return { ...n, shape };
  });
  return changed ? { ...g, nodes } : null;
}

/** A step of this template filled for another shape than the new one. */
const stale = (graph: unknown, name: string, language: string, shape: string) =>
  ((graph as Graph | null)?.nodes ?? []).some((n) => isStep(n, name, language) && typeof n.shape === 'string' && n.shape !== shape);

export async function templateShapeChanged(wabaId: string, name: string, language: string, oldShape: string, newShape: string): Promise<ShapeChangeResult> {
  const result: ShapeChangeResult = { returned: 0, stopped: 0, flows: 0, paused: 0 };
  if (oldShape === newShape) return result;
  const db = getServiceSupabase();
  const sessions = (await cloudLines()).filter((l) => l.wabaId === wabaId).map((l) => l.session);
  if (sessions.length === 0) return result;

  const { data, error } = await db.rpc('app_whatsapp_template_shape_changed', { p_sessions: sessions, p_name: name, p_language: language, p_old: oldShape, p_new: newShape });
  if (error) throw new Error(`Broadcasts: ${error.message}`);
  const casts = (data ?? {}) as { returned?: number; stopped?: number; holds?: string[] };
  result.returned = casts.returned ?? 0;
  result.stopped = casts.stopped ?? 0;
  for (const ref of casts.holds ?? []) {
    await waWalletHoldRelease(db as unknown as WalletClient, ref, 'broadcast_template_changed')
      .catch((err: unknown) => console.error('[whatsapp-cloud] broadcast hold not released:', ref, err instanceof Error ? err.message : String(err)));
  }

  // Flows on this account's lines (no lines named means every line).
  const { data: flows, error: flowError } = await db.from('app_whatsapp_flows').select('id, status, version, sessions, graph, published_graph').in('status', ['draft', 'active', 'paused']);
  if (flowError) throw new Error(`Flows: ${flowError.message}`);
  for (const f of (flows ?? []) as Array<{ id: string; status: string; version?: number; sessions: string[] | null; graph: unknown; published_graph: unknown }>) {
    if (f.sessions && f.sessions.length > 0 && !f.sessions.some((s) => sessions.includes(s))) continue;
    const graph = stampSteps(f.graph, name, language, oldShape) ?? f.graph;
    const published = stampSteps(f.published_graph, name, language, oldShape) ?? f.published_graph;
    const affected = stale(graph, name, language, newShape) || stale(published, name, language, newShape);
    if (!affected) continue;
    result.flows += 1;
    const pause = f.status === 'active' && stale(published, name, language, newShape);
    const { error } = await db.from('app_whatsapp_flows')
      // A new version: an editor opened before this change cannot save over the stamped steps.
      .update({ graph, published_graph: published, version: (f.version ?? 1) + 1, updated_at: new Date().toISOString(), ...(pause ? { status: 'paused' } : {}) }).eq('id', f.id);
    if (error) throw new Error(`Flows: ${error.message}`);
    if (pause) result.paused += 1;
  }
  return result;
}
