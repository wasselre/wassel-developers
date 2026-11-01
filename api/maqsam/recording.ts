import type { IncomingMessage, ServerResponse } from 'node:http';
import { maqsam as binding } from '../../config/runtimeBindings.js';
import { isolatedHandler } from '../_lib/isolation.js';
import { maqsamHttp } from '../_lib/maqsamHttp.js';
import { maqsamCaller } from '../_lib/maqsamAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { getCall, MaqsamError } from '../_lib/maqsam.js';
import { ingestMaqsamCall } from '../_lib/maqsamIngest.js';

export const maxDuration = 60;
export async function recordingAction(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id || !/^[a-f0-9-]{36}$/i.test(id)) throw new MaqsamError(400, 'Choose a call.');
  const { client } = await maqsamCaller(req, [['sales', 'calls.recordings'], ['sales', 'calls.recordings_all']]);
  const { data: call, error: accessError } = await client.from('call_logs').select('id,raw_event').eq('id', id).eq('provider','maqsam').maybeSingle();
  if (accessError) throw new MaqsamError(500, 'Call access could not be verified.');
  if (!call) throw new MaqsamError(404, 'Call unavailable.');
  if (req.method === 'POST') await ingestMaqsamCall(await getCall({ id: call.raw_event.maqsamId }));
  const service = getServiceSupabase();
  const { data: asset, error } = await service.from('app_maqsam_assets').select('state,path,next_retry_at,error_code').eq('call_id', id).maybeSingle();
  if (error) throw new MaqsamError(500, 'Recording status could not be loaded.');
  if (asset?.state !== 'ready') return { state: asset?.state ?? 'pending', nextRetryAt: asset?.next_retry_at ?? null, errorCode: asset?.error_code ?? null };
  if (asset.path !== `${id}.mp3`) throw new MaqsamError(500, 'Recording path is invalid.');
  const { data: signed, error: signingError } = await service.storage.from(binding.recordingBucket).createSignedUrl(asset.path, binding.signedUrlSeconds);
  if (signingError || !signed?.signedUrl) throw new MaqsamError(500, 'Recording playback could not be prepared.');
  return { state: 'ready', url: signed.signedUrl, expiresIn: binding.signedUrlSeconds };
}
async function handler(req: IncomingMessage, res: ServerResponse) { await maqsamHttp(req, res, ['GET','POST'], recordingAction); }
export default isolatedHandler(handler);
