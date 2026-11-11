export type ProviderCall = Record<string, unknown> & { id: number | string; timestamp: number; type: string; state: string };

export function parseCall(raw: unknown): ProviderCall {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid provider call');
  const call = raw as ProviderCall;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(call.id ?? '')) || !Number.isFinite(call.timestamp)
    || call.timestamp < 0 || !['inbound', 'outbound', 'campaign', 'internal'].includes(call.type)
    || typeof call.state !== 'string') throw new Error('Invalid provider call');
  return call;
}

export function mapMaqsamStatus(state: string | null | undefined): string {
  switch ((state ?? '').toLowerCase()) {
    case 'serviced': case 'completed': return 'completed';
    case 'ringing': case 'initiated': return 'ringing';
    case 'in_progress': return 'active';
    case 'abandoned': case 'out_of_hours': return 'missed';
    case 'dropped': case 'no_answer': case 'timedout': case 'busy': return 'no_answer';
    case 'canceled': case 'cancelled': return 'cancelled';
    case 'rejected': return 'rejected_by_callee';
    case 'failed': return 'failed';
    default: return 'unknown';
  }
}

const str = (value: unknown) => typeof value === 'string' ? value : '';
const seconds = (value: unknown) => value === null ? null : typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const formatted = (value: unknown) => value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);

/** Raw provider timings and intelligence; trusted SQL resolves client and user IDs. */
export function callData(call: ProviderCall): Record<string, unknown> {
  const summaries = call.summary && typeof call.summary === 'object' ? call.summary as Record<string, unknown> : {};
  const segments = Array.isArray(call.segments) ? call.segments : [];
  const transcription = str(call.transcription) || (call.transcription && typeof call.transcription === 'object' ? str((call.transcription as Record<string, unknown>).text) : '')
    || segments.map((segment: Record<string, unknown>) => `${str(segment.speaker)}: ${str(segment.content)}`).join('\n');
  const agents = Array.isArray(call.agents) ? call.agents as Record<string, unknown>[] : [];
  const primaryAgent = agents[0] ?? {};
  const agentId = primaryAgent.identifier ?? primaryAgent.id;
  const data: Record<string, unknown> = {
    provider: 'maqsam', provider_call_id: String(call.id), maqsam_call_id: String(call.id), maqsam_reference_id: call.referenceId ?? null,
    direction: call.type, maqsam_type: call.type, maqsam_state: call.state, status: mapMaqsamStatus(call.state),
    call_time: new Date(call.timestamp * 1000).toISOString(),
    customer_phone: call.type === 'inbound' ? call.callerNumber ?? null : call.calleeNumber ?? null,
    caller_number: call.callerNumber ?? null, callee_number: call.calleeNumber ?? null,
    maqsam_caller: call.callerNumber ?? null, maqsam_callee: call.calleeNumber ?? null,
    maqsam_agents: agents.map(agent => [str(agent.name), str(agent.email)].filter(Boolean).join(' · ')).join('\n'),
    maqsam_payload: call,
    raw_event: { maqsamId: String(call.id), referenceId: call.referenceId ?? null, state: call.state, type: call.type },
  };
  if (typeof agentId === 'string' || typeof agentId === 'number') data.agent_provider_id = String(agentId);
  if (str(primaryAgent.name)) data.agent_name = str(primaryAgent.name);
  for (const [source, target] of Object.entries({ duration: 'duration_seconds', ringingTime: 'maqsam_ringing_seconds', waitingTime: 'maqsam_waiting_seconds', holdTime: 'maqsam_hold_seconds', handlingTime: 'maqsam_handling_seconds' })) {
    const value = seconds(call[source]); if (value !== undefined) data[target] = value;
  }
  // Empty enrichment responses must not erase intelligence already received.
  for (const [target, value] of Object.entries({ ai_summary: str(call.summary) || str(summaries.ar) || str(summaries.en), maqsam_summary_ar: str(summaries.ar), maqsam_summary_en: str(summaries.en), transcription_text: transcription, maqsam_segments: segments.length ? JSON.stringify(segments) : '', sentiment: str(call.sentiment), maqsam_tags: formatted(call.tags), maqsam_auto_tags: formatted(call.autoTags), maqsam_flags: formatted(call.flags) })) if (value) data[target] = value;
  return data;
}
