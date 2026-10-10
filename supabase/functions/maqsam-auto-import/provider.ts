export type ProviderCall = Record<string, unknown> & { id: number | string; timestamp: number; type: string; state: string };
export function parseCall(raw: unknown): ProviderCall {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid provider call');
  const call = raw as ProviderCall;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(call.id ?? '')) || !Number.isFinite(call.timestamp)
    || call.timestamp < 0 || !['inbound','outbound','campaign','internal'].includes(call.type)
    || typeof call.state !== 'string') throw new Error('Invalid provider call');
  return call;
}
const str = (v: unknown) => typeof v === 'string' ? v : '';
const seconds = (v: unknown) => v === null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
const formatted = (v: unknown) => v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
/** Exact raw timings and intelligence; client IDs are resolved by the trusted database stage. */
export function callData(call: ProviderCall): Record<string, unknown> {
  const summaries = call.summary && typeof call.summary === 'object' ? call.summary as Record<string, unknown> : {};
  const segments = Array.isArray(call.segments) ? call.segments : [];
  const transcription = str(call.transcription) || (call.transcription && typeof call.transcription === 'object' ? str((call.transcription as Record<string, unknown>).text) : '')
    || segments.map((s: Record<string, unknown>) => `${str(s.speaker)}: ${str(s.content)}`).join('\n');
  const data: Record<string, unknown> = {
    provider:'maqsam', maqsam_call_id:String(call.id), maqsam_reference_id:call.referenceId ?? null,
    direction:call.type, maqsam_type:call.type, maqsam_state:call.state,
    status: ['serviced','completed'].includes(call.state) ? 'completed' : ['initiated','ringing'].includes(call.state) ? 'ringing' : call.state === 'in_progress' ? 'active' : 'no_answer',
    call_time:new Date(call.timestamp * 1000).toISOString(),
    customer_phone:call.type === 'inbound' ? call.callerNumber ?? null : call.calleeNumber ?? null,
    maqsam_caller:call.callerNumber ?? null, maqsam_callee:call.calleeNumber ?? null,
    maqsam_agents:Array.isArray(call.agents) ? call.agents.map((a: Record<string,unknown>) => [str(a.name),str(a.email)].filter(Boolean).join(' · ')).join('\n') : '',
    maqsam_payload:call,
  };
  for (const [source,target] of Object.entries({duration:'duration_seconds',ringingTime:'maqsam_ringing_seconds',waitingTime:'maqsam_waiting_seconds',holdTime:'maqsam_hold_seconds',handlingTime:'maqsam_handling_seconds'})) {
    const value = seconds(call[source]); if (value !== undefined) data[target] = value;
  }
  // Empty enrichment responses must not erase intelligence already received.
  for (const [target,value] of Object.entries({ai_summary:str(call.summary) || str(summaries.ar) || str(summaries.en),maqsam_summary_ar:str(summaries.ar),maqsam_summary_en:str(summaries.en),transcription_text:transcription,maqsam_segments:segments.length ? JSON.stringify(segments) : '',sentiment:str(call.sentiment),maqsam_tags:formatted(call.tags),maqsam_auto_tags:formatted(call.autoTags),maqsam_flags:formatted(call.flags)})) if (value) data[target]=value;
  return data;
}
export function createProvider(origin: string, key: string, secret: string, transport: typeof fetch = fetch) {
  if (origin !== 'https://api.mq.maqsam.com' || !key || !secret) throw new Error('Invalid account binding');
  async function request(path: string) {
    if (!/^\/v3\/(calls(?:\/(?:id|reference_id)\/[A-Za-z0-9_-]+)?|recording\/id\/[A-Za-z0-9_-]+)(\?|$)/.test(path)) throw new Error('Unreviewed provider path');
    const res=await transport(origin+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(12_000),headers:{authorization:`Basic ${btoa(`${key}:${secret}`)}`}});
    if (!res.ok && res.status!==404) throw new Error(`Provider HTTP ${res.status}`);
    return res;
  }
  return {
    async list(start: number,end: number,page: number) {
      const res=await request(`/v3/calls?${new URLSearchParams({start_time:String(start),end_time:String(end),page:String(page)})}`);
      if(!res.ok) throw new Error('Provider list unavailable');
      const raw=await res.json(); if(raw.error || !Array.isArray(raw.message) || raw.message.length>100) throw new Error('Invalid provider page');
      return raw.message.map(parseCall) as ProviderCall[];
    },
    async get(id: string) { if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid call ID');const res=await request(`/v3/calls/id/${id}`);if(!res.ok)throw new Error('Call unavailable');return parseCall((await res.json()).message); },
    async recording(id: string,limit: number) {
      if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw new Error('Invalid call ID');
      const res=await request(`/v3/recording/id/${id}`);if(res.status===404)return null;
      if(!(res.headers.get('content-type')??'').toLowerCase().startsWith('audio/mpeg') || Number(res.headers.get('content-length'))>limit)throw new Error('Invalid recording');
      const reader=res.body?.getReader();if(!reader)throw new Error('Empty audio');
      const chunks:Uint8Array[]=[];let size=0;
      try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw new Error('Audio too large');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
      if(!size)throw new Error('Empty audio');const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
    },
  };
}
