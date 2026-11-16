/**
 * wd-control Edge Function `cloud-signup`: the official WhatsApp sign-up exchange (exchange.mjs).
 * Built to Meta's published spec, not observed live. Not deployed: deploying it, and entering its
 * secrets, is the owner's approval-day step (docs/whatsapp/official-platform.md, "Approval day").
 *
 * Deploy with JWT checking off (`--no-verify-jwt`): companies hold no wd-control session, and each
 * request carries its company's HMAC instead. Function secrets: CLOUD_SIGNUP_EXCHANGE_ENABLED,
 * META_APP_ID, META_APP_SECRET. Each company's signing key lives in wd-control's Vault as
 * `line_service/<slug>`, read through control_private.secret_get (service role only).
 */
import { createClient } from 'npm:@supabase/supabase-js@2.103.3';
import { handleCloudSignup, originOnly } from './exchange.mjs';

Deno.serve(async (request) => {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const db = createClient(url, serviceKey, {
    auth: { persistSession: false },
    global: { headers: { 'x-wassel-service': 'edge:cloud-signup' } },
  });
  try {
    return await handleCloudSignup(request, {
      env: (name: string) => Deno.env.get(name),
      now: () => Date.now(),
      fetch: (input: string, init: RequestInit) => fetch(input, init),
      resolveCompany: async (origin: string) => {
        // Reads only the registry; one row by its exact registered origin.
        const { data, error } = await db.from('fleet_companies').select('slug,status,origin').eq('origin', origin).limit(2);
        if (error) throw new Error('registry unavailable');
        const rows = (data ?? []).filter((row) => originOnly(row.origin) === origin);
        return rows.length === 1 ? rows[0] : null;
      },
      resolveSecret: async (name: string) => {
        const { data, error } = await db.schema('control_private').rpc('secret_get', { p_name: name });
        if (error) throw new Error('vault unavailable');
        return typeof data === 'string' && data ? data : null;
      },
      log: (message: string, detail: unknown) => console.log(message, JSON.stringify(detail)),
    });
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
});
