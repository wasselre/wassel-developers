/**
 * Control-project Edge Function wiring for fleet monitoring; built to the published spec, not observed live.
 * FLEET_MONITOR_ENABLED gates every company monitor and Management API call.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.103.3';
import { runMonitor } from './run.mjs';
import { createResendSender, deliver } from './deliver.mjs';

const reply = (status: number, body: unknown) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' },
});

async function sameSecret(received: string, expected: string): Promise<boolean> {
  const [left, right] = await Promise.all([received, expected].map(async (value) => new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  )));
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

Deno.serve(async (request) => {
  if (Deno.env.get('FLEET_MONITOR_ENABLED') !== 'true') {
    return new Response('monitor off', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const path = new URL(request.url).pathname;
  if (request.method === 'GET' && path.endsWith('/health')) return reply(200, { ok: true });
  if (request.method !== 'POST') return reply(405, { error: 'method not allowed' });

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !serviceKey) throw new Error('control database is not configured');
    const db = createClient(url, serviceKey, {
      auth: { persistSession: false },
      global: { headers: { 'x-wassel-service': 'edge:fleet-monitor' } },
    });
    const control = db.schema('control_private');

    const { data: cronSecret, error: cronError } = await control.rpc('secret_get', { p_name: 'monitor_cron_secret' });
    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (cronError || typeof cronSecret !== 'string' || !bearer || !await sameSecret(bearer, cronSecret)) {
      return reply(401, { error: 'unauthorized' });
    }

    async function rpc(name: string, args: Record<string, unknown> = {}) {
      const { data, error } = await control.rpc(name, args);
      if (error) throw new Error(`control ${name} failed`);
      return data;
    }

    const { data: settingRows, error: settingsError } = await db.from('control_settings').select('key,value');
    if (settingsError) throw new Error('control settings failed');
    const settings = Object.fromEntries((settingRows ?? []).map((row) => [row.key, row.value]));

    const result = await runMonitor({
      registry: await rpc('registry'),
      tokens: async (slug) => {
        const value = await rpc('secret_get', { p_name: `monitor/${slug}` });
        if (typeof value !== 'string' || !value) throw new Error('monitor token unavailable');
        return value;
      },
      fetchMonitor: async (company, token) => {
        const monitorUrl = new URL('/api/fleet/monitor', company.origin);
        if (monitorUrl.protocol !== 'https:') throw new Error('company monitor origin is not HTTPS');
        const response = await fetch(monitorUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-store' },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error('company monitor unavailable');
        return await response.json();
      },
      projectStatus: async (company) => {
        const accessToken = Deno.env.get('SUPABASE_ACCESS_TOKEN');
        if (!accessToken) throw new Error('SUPABASE_ACCESS_TOKEN is not set');
        const response = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(company.ref)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error('project status unavailable');
        const project = await response.json();
        return project.status;
      },
      record: (slug, source, ok, reading) => rpc('health_record', {
        p_slug: slug, p_source: source, p_ok: ok, p_reading: reading,
      }),
      raise: async (slug, rule, level, detail) => await rpc('alert_raise', {
        p_slug: slug, p_rule: rule, p_level: level, p_detail: detail,
      }) === true,
      resolve: (slug, rule) => rpc('alert_resolve', { p_slug: slug, p_rule: rule }),
      deliver: (alert) => deliver(alert, {
        settings,
        sendEmail: createResendSender({ apiKey: Deno.env.get('RESEND_API_KEY') }),
        // The WhatsApp sender is injected by its owning integration; no line is selected here.
        sendWhatsApp: async () => {},
      }),
    });

    return reply(200, {
      ok: true,
      at: result.at,
      companies: result.readings.length,
      weekly: result.weekly.length,
      errors: result.errors,
    });
  } catch {
    return reply(503, { error: 'monitor failed' });
  }
});
