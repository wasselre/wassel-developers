import { xAdsEnabled } from '../../../src/lib/isolation/xAds.js';
import { tiktokCampaignsEnabled, snapchatCampaignsEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { requirePermission, type Need } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { adsFeeNoticeCapability, adsFeeNoticeEnabled, type AdFeeRoute } from '../../../src/lib/isolation/adsFeeNotice.js';
import { requireModule } from '../modules.js';
import { linkedinCampaignsEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { moduleRefusalMessage } from '../connect/modules.js';

// Reading the fee is also open to spend-only roles, so /m/spend can name it; accepting is not (ACCEPT).
const VIEW: Need[] = [['marketing', 'campaigns.view'], ['marketing', 'ads.fee_notice_accept'], ['marketing', 'ads.spend_view']];
const ACCEPT: Need[] = [['marketing', 'ads.fee_notice_accept']];
const NO_STORE = { 'Cache-Control': 'no-store' };

export class FeeNoticeError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'FeeNoticeError';
  }
}

export interface FeeNoticeState {
  route: AdFeeRoute;
  version: string;
  fee_pct: number;
  terms_url: string;
  accepted: boolean;
  accepted_at: string | null;
  accepted_by_name: string | null;
}

export async function readFeeNotice(db: SupabaseClient, route: AdFeeRoute): Promise<FeeNoticeState> {
  const { data, error } = await db.rpc('app_ads_fee_notice_state', { p_route: route, p_version: adsFeeNoticeCapability.version }).maybeSingle();
  if (error || !data) throw new FeeNoticeError(503, 'fee_notice_unavailable');
  const state = data as Record<string, unknown>;
  return {
    route,
    version: adsFeeNoticeCapability.version,
    fee_pct: Number(state.fee_pct),
    terms_url: adsFeeNoticeCapability.termsUrl,
    accepted: state.accepted === true,
    accepted_at: typeof state.accepted_at === 'string' ? state.accepted_at : null,
    accepted_by_name: typeof state.accepted_by_name === 'string' ? state.accepted_by_name : null,
  };
}

const defaults = {
  enabled: adsFeeNoticeEnabled,
  verify: verifySupabaseJWT,
  authorize: (req: Request, needs: Need[]) => requirePermission(req, needs),
  module: () => requireModule('paid_ads'),
  database: getServiceSupabase,
  linkedin: () => linkedinCampaignsEnabled(),
  tiktok: () => tiktokCampaignsEnabled(),
  snapchat: () => snapchatCampaignsEnabled(),
  x:()=>xAdsEnabled(),
};

export async function feeNoticeHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
  if (!deps.enabled()) return reply({ error: 'fee_notice_disabled', code: 'fee_notice_disabled' }, 503);
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'method_not_allowed', code: 'method_not_allowed' }, 405);
  try {
    const url = new URL(req.url);
    const body = req.method === 'POST' ? await parseBody(req) : null;
    const route = req.method === 'GET' ? url.searchParams.get('route') : body?.route;
    // LinkedIn's notice is offered only while LinkedIn campaigns are on (B14 LinkedIn).
    if (route !== 'google_ads' && !(route === 'linkedin' && deps.linkedin()) && !(route === 'tiktok' && deps.tiktok()) && !(route === 'snapchat' && deps.snapchat()) && !(route === 'x' && deps.x())) throw new FeeNoticeError(400, 'invalid_route');
    if (req.method === 'GET' && ([...url.searchParams.keys()].some(key => key !== 'route') || url.searchParams.getAll('route').length !== 1)) {
      throw new FeeNoticeError(400, 'invalid_request');
    }
    if (req.method === 'POST' && url.search) throw new FeeNoticeError(400, 'invalid_request');
    const user = await deps.verify(req);
    await deps.authorize(req, req.method === 'POST' ? ACCEPT : VIEW);
    const gate = await deps.module();
    if (!gate.ok) return reply({ error: moduleRefusalMessage(gate), code: gate.code }, gate.status);
    const db = deps.database();
    const notice = await readFeeNotice(db, route);
    if (req.method === 'GET') return reply(notice);
    if (body!.version !== notice.version || body!.fee_pct !== notice.fee_pct) throw new FeeNoticeError(409, 'fee_changed');
    const { error } = await db.rpc('app_ads_fee_notice_accept', {
      p_route: route, p_version: notice.version, p_fee_pct: notice.fee_pct, p_user: user.userId,
    });
    if (error) {
      if (error.message.includes('fee_changed')) throw new FeeNoticeError(409, 'fee_changed');
      throw new FeeNoticeError(503, 'fee_notice_unavailable');
    }
    return reply(await readFeeNotice(db, route));
  } catch (error) {
    if (error instanceof FeeNoticeError) return reply({ error: error.code, code: error.code }, error.status);
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    return reply({ error: 'fee_notice_unavailable', code: 'fee_notice_unavailable' }, 503);
  }
}

async function parseBody(req: Request): Promise<{ route: unknown; version: unknown; fee_pct: unknown }> {
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new FeeNoticeError(400, 'invalid_request');
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > 8192) throw new FeeNoticeError(413, 'body_too_large');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new FeeNoticeError(400, 'invalid_json'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new FeeNoticeError(400, 'invalid_request');
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== 3 || Object.keys(body).some(key => !['route', 'version', 'fee_pct'].includes(key))
    || typeof body.version !== 'string' || typeof body.fee_pct !== 'number' || !Number.isFinite(body.fee_pct) || body.fee_pct < 0) {
    throw new FeeNoticeError(400, 'invalid_request');
  }
  return body as { route: unknown; version: unknown; fee_pct: unknown };
}
