// What uses a template (15 Dec 2026): the broadcasts not finished yet and the flows whose steps send it, so the person
// editing or deleting it sees, before Meta is asked, what must be filled again or will fail. Read by the server for a
// holder of Sales `templates.manage`, who may not see broadcasts or flows themselves: names, states and times only.
import { getServiceSupabase } from '../supabaseServer.js';
import { HaberchatError } from '../whatsappTypes.js';
import { cloudLines } from './lines.js';

/** A name is null for someone who manages templates without the permission that opens broadcasts (or flows). */
export interface TemplateUses {
  broadcasts: Array<{ id: string; name: string | null; status: string; scheduled_at: string | null }>;
  flows: Array<{ id: string; name_ar: string | null; name_en: string | null; status: string; steps: number; live: boolean }>;
}

type Node = { type?: string; name?: string; language?: string };
const stepsUsing = (graph: unknown, name: string, language: string) =>
  ((graph as { nodes?: Node[] } | null)?.nodes ?? []).filter((n) => n?.type === 'template' && n.name === name && n.language === language).length;

export async function templateUses(templateId: string, see: { broadcastNames: boolean; flowNames: boolean } = { broadcastNames: true, flowNames: true }): Promise<TemplateUses> {
  const db = getServiceSupabase();
  const { data, error } = await db.from('app_whatsapp_templates').select('waba_id, name, language').eq('template_id', templateId).maybeSingle();
  if (error) throw new Error(`Templates: ${error.message}`);
  const tpl = data as { waba_id: string; name: string; language: string } | null;
  if (!tpl) throw new HaberchatError(404, 'This template is not in the list; refresh from Meta.');
  // A template belongs to its account: the broadcasts and flows on that account's lines are the ones that send it.
  const sessions = (await cloudLines()).filter((l) => l.wabaId === tpl.waba_id).map((l) => l.session);

  const [{ data: casts, error: castError }, { data: flows, error: flowError }] = await Promise.all([
    sessions.length === 0 ? Promise.resolve({ data: [], error: null })
      : db.from('app_whatsapp_broadcasts').select('id, name, status, scheduled_at')
        .eq('template_name', tpl.name).eq('template_language', tpl.language).in('session_name', sessions)
        .in('status', ['draft', 'scheduled', 'sending']).order('created_at', { ascending: false }).limit(50),
    db.from('app_whatsapp_flows').select('id, name_ar, name_en, status, sessions, graph, published_graph').in('status', ['draft', 'active', 'paused']).order('updated_at', { ascending: false }).limit(1000),
  ]);
  if (castError) throw new Error(`Broadcasts: ${castError.message}`);
  if (flowError) throw new Error(`Flows: ${flowError.message}`);
  const usesFlows = ((flows ?? []) as Array<{ id: string; name_ar: string; name_en: string; status: string; sessions: string[]; graph: unknown; published_graph: unknown }>)
    // A flow with no lines named runs on every line, this account's included.
    .filter((f) => f.sessions.length === 0 || f.sessions.some((s) => sessions.includes(s)))
    .map((f) => {
      const live = stepsUsing(f.published_graph, tpl.name, tpl.language);
      return { id: f.id, name_ar: see.flowNames ? f.name_ar : null, name_en: see.flowNames ? f.name_en : null, status: f.status, steps: Math.max(live, stepsUsing(f.graph, tpl.name, tpl.language)), live: live > 0 };
    })
    .filter((f) => f.steps > 0)
    .slice(0, 50);
  return { broadcasts: ((casts ?? []) as TemplateUses['broadcasts']).map((b) => (see.broadcastNames ? b : { ...b, name: null })), flows: usesFlows };
}
