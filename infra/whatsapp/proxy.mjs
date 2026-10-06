import { timingSafeEqual } from 'node:crypto';
const MAX_BODY = 25 * 1024 * 1024;
const ownSession = name => /^alkhoyool_[a-z0-9_]{1,48}$/.test(name ?? '');
const sameSecret = (a,b) => typeof a === 'string' && typeof b === 'string' && b.length >= 32 && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const fail = (status,error) => Response.json({error},{status});
/** Standalone proxy transport, without AI loops, queue runners, listeners or automatic startup. */
export async function proxyWaha(request, { gatewayOrigin, apiKey, proxySecret, internalGateway = false, fetchImpl = fetch }) {
  if (!sameSecret(request.headers.get('x-alkhoyool-proxy-secret'),proxySecret)) return fail(401,'Unauthorized');
  let origin;
  try { origin = new URL(gatewayOrigin); } catch { return fail(503,'Gateway is not configured'); }
  const privateDocker = internalGateway && origin.origin === 'http://gateway:3000';
  if ((!privateDocker && (origin.protocol !== 'https:' || origin.port)) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || !apiKey) return fail(503,'Gateway binding is invalid');
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/waha/api/')) return fail(404,'Unsupported gateway route');
  let path; try { path = decodeURIComponent(url.pathname.slice('/waha'.length)); } catch { return fail(400,'Invalid gateway path'); }
  // Never allow traversal (including encoded traversal), keys, dashboard, server or arbitrary hosts.
  if (/%2f|%5c/i.test(url.pathname) || /\.\.|\\/.test(path)) return fail(400,'Invalid gateway path');
  const session = path.match(/^\/api\/(?:sessions\/|files\/)?(alkhoyool_[a-z0-9_]+)(?:\/|$)/)?.[1];
  const sendRoute = /^\/api\/send(?:Text|Image|Video|Voice|File|Seen|LinkPreview)$/.test(path);
  const registry = path === '/api/sessions';
  const sessionRoute = session && ownSession(session) && (
    /^\/api\/sessions\/alkhoyool_[a-z0-9_]+(?:\/(?:start|restart|stop))?$/.test(path) ||
    /^\/api\/alkhoyool_[a-z0-9_]+\/(?:auth\/(?:qr|request-code)|chats|lids|contacts|groups)(?:\/[^?#]*)?$/.test(path) ||
    /^\/api\/files\/alkhoyool_[a-z0-9_]+\/[^/]+$/.test(path)
  );
  if (!(registry || sendRoute || sessionRoute)) return fail(403,'Gateway route is outside the Alkhoyool session scope');
  if (!['GET','POST','PUT','DELETE'].includes(request.method) || (request.method === 'DELETE' && !/^\/api\/alkhoyool_[a-z0-9_]+\/chats\//.test(path))) return fail(405,'Unsupported method');
  // Linking codes must stay in a body, never in a logged URL query.
  if (/\/auth\/request-code$/.test(path) && (request.method !== 'POST' || url.search)) return fail(405,'Unsupported pairing request');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return fail(413,'Body too large');
  const body = ['GET','HEAD'].includes(request.method) ? undefined : new Uint8Array(await request.arrayBuffer());
  if (body && body.length > MAX_BODY) return fail(413,'Body too large');
  if ((registry && request.method !== 'GET') || sendRoute) {
    let payload; try { payload=JSON.parse(new TextDecoder().decode(body)); } catch { return fail(400,'JSON body required'); }
    if (!ownSession(registry ? payload.name : payload.session)) return fail(403,'Only Alkhoyool sessions are allowed');
  }
  try {
    const response = await fetchImpl(origin.origin + url.pathname.slice('/waha'.length) + url.search,{ method:request.method, body, redirect:'error', signal:AbortSignal.timeout(25_000), headers:{'X-Api-Key':apiKey,...(request.headers.get('content-type') ? {'Content-Type':request.headers.get('content-type')} : {})} });
    return new Response(response.body,{status:response.status,headers:{'Content-Type':response.headers.get('content-type') ?? 'application/octet-stream','Cache-Control':'no-store'}});
  } catch { return fail(502,'Gateway request failed'); }
}
