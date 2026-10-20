import { describe, expect, it, vi } from 'vitest';
import { guardedFetch } from './isolation/network';
import {
  loadBalancerOrigin, makeReadRoutingFetch, permitsLoadBalancerReads, READ_YOUR_WRITES_MS, readRpcQuery,
} from './supabaseReadRouting';

const REF = 'bcarvwvdwybriatohjoz';
const PRIMARY = `https://${REF}.supabase.co`;
const BALANCER = `https://${REF}-all.supabase.co`;

type Call = { url: string; method: string; headers: Headers; body: unknown };

function recorder(respond: (url: string, method: string) => Response | Promise<Response> = () => new Response('[]', { status: 200 })) {
  const calls: { url: string; method: string }[] = [];
  const detail: Call[] = [];
  const base = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    calls.push({ url, method });
    detail.push({ url, method, headers: new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)), body: init?.body });
    return respond(url, method);
  });
  return { calls, detail, base: base as unknown as typeof fetch };
}

describe('loadBalancerOrigin', () => {
  it('accepts only the bound project load balancer', () => {
    expect(loadBalancerOrigin(BALANCER, REF)).toBe(BALANCER);
    expect(loadBalancerOrigin(`${BALANCER}/`, REF)).toBe(BALANCER);
  });

  it('rejects anything else, so a wrong setting leaves every request on the primary', () => {
    for (const value of [
      undefined,
      '',
      'not a url',
      PRIMARY,
      `http://${REF}-all.supabase.co`,
      'https://otherproject-all.supabase.co',
      `https://${REF}-all.supabase.co.evil.example`,
      `${BALANCER}:8443`,
      `${BALANCER}/rest/v1`,
      `${BALANCER}/?x=1`,
      `https://user:pass@${REF}-all.supabase.co`,
    ]) {
      expect(loadBalancerOrigin(value, REF)).toBeNull();
    }
    expect(loadBalancerOrigin(BALANCER, null)).toBeNull();
  });
});

describe('makeReadRoutingFetch', () => {
  it('sends table and RPC reads to the load balancer', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(`${PRIMARY}/rest/v1/clients?select=id&limit=1`, { method: 'GET' });
    await routed(`${PRIMARY}/rest/v1/clients?select=id`, { method: 'HEAD' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_access_me`);
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/clients?select=id&limit=1`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'HEAD' },
      { url: `${BALANCER}/rest/v1/rpc/alk_access_me`, method: 'GET' },
    ]);
  });

  it('keeps writes, Auth, Storage and Functions on the primary', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_sales_record_save`, { method: 'POST', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/clients?id=eq.1`, { method: 'PATCH', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/clients`, { method: 'post', body: '{}' });
    await routed(`${PRIMARY}/auth/v1/user`);
    await routed(`${PRIMARY}/storage/v1/object/public/images/a.png`);
    await routed(`${PRIMARY}/functions/v1/maqsam-incoming-alerts`, { method: 'GET' });
    expect(calls.map((c) => c.url.startsWith(PRIMARY))).toEqual([true, true, true, true, true, true]);
  });

  it('routes a Request object and keeps its method and headers', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(new Request(`${PRIMARY}/rest/v1/clients?select=id`, { headers: { Authorization: 'Bearer t' } }));
    expect(calls).toEqual([{ url: `${BALANCER}/rest/v1/clients?select=id`, method: 'GET' }]);
    const [input] = (base as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect((input as Request).headers.get('Authorization')).toBe('Bearer t');
  });

  it('is the plain fetch when no load balancer is configured', () => {
    const { base } = recorder();
    expect(makeReadRoutingFetch(PRIMARY, null, base)).toBe(base);
  });
});

describe('readRpcQuery', () => {
  const query = (name: string, body?: BodyInit | null) => readRpcQuery(name, body)?.toString() ?? null;

  it('turns a read-only call into GET arguments', () => {
    expect(query('alk_access_me', '{}')).toBe('');
    expect(query('alk_access_me', undefined)).toBe('');
    expect(query('alk_response_board', '{"p_all":false}')).toBe('p_all=false');
    expect(query('alkhoyool_manychat_inbox_list', '{"p_offset":20,"p_search":"أحمد +966","p_state":"all","p_kind":"all"}'))
      .toBe(new URLSearchParams({ p_offset: '20', p_search: 'أحمد +966', p_state: 'all', p_kind: 'all' }).toString());
    expect(query('alk_coverage_windows', JSON.stringify({ p_kind: 'sales', p_coverages: ['whatsapp_replies', 'calls'], p_from: '2026-10-18T00:00:00.000Z', p_to: '2026-10-19T00:00:00.000Z' })))
      .toBe('p_kind=sales&p_coverages=%7Bwhatsapp_replies%2Ccalls%7D&p_from=2026-10-18T00%3A00%3A00.000Z&p_to=2026-10-19T00%3A00%3A00.000Z');
  });

  it('leaves out null only where the database default is null', () => {
    expect(query('alk_my_duty', '{"p_at":null}')).toBe('');
    expect(query('alkhoyool_manychat_notifications', '{"p_cursor":null,"p_offset":0}')).toBe('p_offset=0');
    expect(query('alkhoyool_manychat_inbox_list', '{"p_offset":0,"p_search":null}')).toBeNull();
    expect(query('alk_project_send_context', '{"p_client":null}')).toBeNull();
  });

  it('keeps writing, unknown and awkward calls as POST', () => {
    expect(query('alk_sales_record_save', '{}')).toBeNull();
    expect(query('alk_broadcasts_list', '{}')).toBeNull();
    // Temporary tables: answered by the primary (PRIMARY_READ_RPCS), never a GET.
    expect(query('alk_dashboard_card', '{"p_spec":{"measure":"clients"},"p_key":null}')).toBeNull();
    expect(query('constructor', '{}')).toBeNull();
    expect(query('alk_access_me', 'not json')).toBeNull();
    expect(query('alk_access_me', '[]')).toBeNull();
    expect(query('alk_access_me', new Blob(['{}']))).toBeNull();
    expect(query('alk_access_workspace', '{"select":"x"}')).toBeNull();
    expect(query('alk_client_timeline', '{"p_client":{"id":"x"}}')).toBeNull();
    expect(query('file_enrichment_peek', '{"p_file_ids":["a,b"]}')).toBeNull();
    expect(query('file_enrichment_peek', '{"p_file_ids":[null]}')).toBeNull();
  });
});

describe('read-only RPCs over the load balancer', () => {
  it('re-sends a read-only RPC POST as a GET with its arguments', async () => {
    const { detail, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(`${PRIMARY}/rest/v1/rpc/alkhoyool_manychat_notifications`, {
      method: 'POST', body: '{"p_cursor":"c-1","p_offset":0}',
      headers: { 'Content-Type': 'application/json', 'Content-Profile': 'public', Authorization: 'Bearer t' },
    });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_my_duty?select=on_duty`, { method: 'POST', body: '{}' });
    expect(detail.map(({ url, method, body }) => ({ url, method, body }))).toEqual([
      { url: `${BALANCER}/rest/v1/rpc/alkhoyool_manychat_notifications?p_cursor=c-1&p_offset=0`, method: 'GET', body: undefined },
      { url: `${BALANCER}/rest/v1/rpc/alk_my_duty?select=on_duty`, method: 'GET', body: undefined },
    ]);
    expect(detail[0].headers.get('Content-Type')).toBeNull();
    expect(detail[0].headers.get('Content-Profile')).toBeNull();
    expect(detail[0].headers.get('Accept-Profile')).toBe('public');
    expect(detail[0].headers.get('Authorization')).toBe('Bearer t');
  });

  it('serves the home page from the replica without holding the login reads on the primary', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_home_now`, { method: 'POST', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_home_period`, { method: 'POST', body: '{"p_range":"week"}' });
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*&limit=1000`, { method: 'GET' });
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/rpc/alk_home_now`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/rpc/alk_home_period?p_range=week`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/records_boot?select=*&limit=1000`, method: 'GET' },
    ]);
  });

  it('keeps a call too long for a URL as a POST to the primary, without holding the next reads there', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_callback_lookup`, { method: 'POST', body: JSON.stringify({ p_phone: '9'.repeat(5000) }) });
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*`);
    expect(calls).toEqual([
      { url: `${PRIMARY}/rest/v1/rpc/alk_callback_lookup`, method: 'POST' },
      { url: `${BALANCER}/rest/v1/records_boot?select=*`, method: 'GET' },
    ]);
  });

  it('keeps a read-only call with an argument a GET cannot carry as a POST, without holding the next reads there', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_project_send_context`, { method: 'POST', body: '{"p_client":null}' });
    await routed(new Request(`${PRIMARY}/rest/v1/rpc/alk_access_me`, { method: 'POST', body: '{}' }));
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*`);
    expect(calls).toEqual([
      { url: `${PRIMARY}/rest/v1/rpc/alk_project_send_context`, method: 'POST' },
      { url: `${PRIMARY}/rest/v1/rpc/alk_access_me`, method: 'POST' },
      { url: `${BALANCER}/rest/v1/records_boot?select=*`, method: 'GET' },
    ]);
  });
});

// 2026-10-20: the dashboards moved to the home page. alk_dashboard_card (every
// card) and alk_dashboard_pins_list counted as writes, so a first open read
// 53 of its 65 records ranges from Sydney and became usable after 8.6 s.
describe('home page dashboards', () => {
  it('count cards on the primary and read their lists from the replica, while the login reads stay on the replica', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_dashboard_pins_list`, { method: 'POST', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_dashboard_card`, {
      method: 'POST',
      body: JSON.stringify({ p_spec: { group: { kind: 'all' }, period: { from: 'a', to: 'b' }, measure: 'clients', breakdown: 'none' }, p_key: null }),
    });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_marketing_ads`, { method: 'POST', body: '{"p_from":"2026-10-01","p_to":"2026-10-20"}' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_key_numbers`, { method: 'POST', body: '{"p_from":"2026-10-01","p_to":"2026-10-20","p_seed":3}' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_interested_clients`, { method: 'POST', body: '{"p_offset":0,"p_limit":10}' });
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*&limit=1000`, { method: 'GET' });
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/rpc/alk_dashboard_pins_list`, method: 'GET' },
      { url: `${PRIMARY}/rest/v1/rpc/alk_dashboard_card`, method: 'POST' },
      { url: `${BALANCER}/rest/v1/rpc/alk_marketing_ads?p_from=2026-10-01&p_to=2026-10-20`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/rpc/alk_key_numbers?p_from=2026-10-01&p_to=2026-10-20&p_seed=3`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/rpc/alk_interested_clients?p_offset=0&p_limit=10`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/records_boot?select=*&limit=1000`, method: 'GET' },
    ]);
  });

  it('still hold the next reads on the primary after a dashboard is saved', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_dashboard_save`, { method: 'POST', body: '{"p_id":"x","p_name":"n","p_shared":false,"p_cards":[]}' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_dashboards_list`, { method: 'POST', body: '{}' });
    expect(calls).toEqual([
      { url: `${PRIMARY}/rest/v1/rpc/alk_dashboard_save`, method: 'POST' },
      { url: `${PRIMARY}/rest/v1/rpc/alk_dashboards_list`, method: 'POST' },
    ]);
  });
});

describe('reads right after this tab writes', () => {
  it('stay on the primary while a write runs and for a moment after', async () => {
    let clock = 0;
    let finishWrite: (r: Response) => void = () => {};
    const { calls, base } = recorder((url, method) => method === 'PATCH'
      ? new Promise<Response>((resolve) => { finishWrite = resolve; })
      : new Response('[]', { status: 200 }));
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => clock);
    const write = routed(`${PRIMARY}/rest/v1/clients?id=eq.1`, { method: 'PATCH', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/clients?select=id`);
    finishWrite(new Response(null, { status: 204 }));
    await write;
    clock = READ_YOUR_WRITES_MS - 1;
    await routed(`${PRIMARY}/rest/v1/rpc/alk_response_board`, { method: 'POST', body: '{"p_all":false}' });
    clock = READ_YOUR_WRITES_MS + 1;
    await routed(`${PRIMARY}/rest/v1/clients?select=id`);
    expect(calls).toEqual([
      { url: `${PRIMARY}/rest/v1/clients?id=eq.1`, method: 'PATCH' },
      { url: `${PRIMARY}/rest/v1/clients?select=id`, method: 'GET' },
      { url: `${PRIMARY}/rest/v1/rpc/alk_response_board`, method: 'POST' },
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'GET' },
    ]);
  });
});

describe('activity log writes', () => {
  it('do not keep the login reads on the primary, while a record save still does', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    await routed(`${PRIMARY}/rest/v1/activity_log?on_conflict=id`, { method: 'POST', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*`);
    await routed(`${PRIMARY}/rest/v1/rpc/record_save`, { method: 'POST', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*`);
    expect(calls).toEqual([
      { url: `${PRIMARY}/rest/v1/activity_log?on_conflict=id`, method: 'POST' },
      { url: `${BALANCER}/rest/v1/records_boot?select=*`, method: 'GET' },
      { url: `${PRIMARY}/rest/v1/rpc/record_save`, method: 'POST' },
      { url: `${PRIMARY}/rest/v1/records_boot?select=*`, method: 'GET' },
    ]);
  });
});

describe('device record cache calls', () => {
  it('are answered by the primary and do not keep the next reads there', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base, () => 0);
    for (const fn of ['record_cache_clock', 'record_cache_delta', 'record_cache_digest', 'record_cache_ids', 'record_cache_rows']) {
      await routed(`${PRIMARY}/rest/v1/rpc/${fn}`, { method: 'POST', body: '{"p_model_ids":["a"]}' });
    }
    await routed(`${PRIMARY}/rest/v1/records_boot?select=*`);
    expect(calls).toEqual([
      ...['record_cache_clock', 'record_cache_delta', 'record_cache_digest', 'record_cache_ids', 'record_cache_rows']
        .map((fn) => ({ url: `${PRIMARY}/rest/v1/rpc/${fn}`, method: 'POST' })),
      { url: `${BALANCER}/rest/v1/records_boot?select=*`, method: 'GET' },
    ]);
  });
});

describe('when the replica cannot answer', () => {
  const failing = (balancer: () => Response | Promise<Response>) => recorder((url) => (url.startsWith(BALANCER) ? balancer() : new Response('[]', { status: 200 })));

  it.each([
    ['is unavailable', () => new Response('upstream', { status: 503 })],
    ['has no replica', () => new Response('Load balancer does not seem to be configured properly.', { status: 400 })],
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['has not loaded a new table yet', () => Response.json({ code: 'PGRST205', message: "Could not find the table 'public.clients' in the schema cache" }, { status: 404 })],
    ['has not loaded a new function yet', () => Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 })],
  ])('repeats a table read on the primary when the load balancer %s', async (_label, balancer) => {
    const { calls, base } = failing(balancer);
    const response = await makeReadRoutingFetch(PRIMARY, BALANCER, base)(`${PRIMARY}/rest/v1/clients?select=id`);
    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'GET' },
      { url: `${PRIMARY}/rest/v1/clients?select=id`, method: 'GET' },
    ]);
  });

  it('repeats an RPC as the original POST when the replica refuses to run it', async () => {
    const { detail, base } = failing(() => Response.json({ code: '25006', message: 'cannot execute INSERT in a read-only transaction' }, { status: 405 }));
    const response = await makeReadRoutingFetch(PRIMARY, BALANCER, base)(`${PRIMARY}/rest/v1/rpc/alk_my_duty`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(200);
    expect(detail.map(({ url, method, body }) => ({ url, method, body }))).toEqual([
      { url: `${BALANCER}/rest/v1/rpc/alk_my_duty`, method: 'GET', body: undefined },
      { url: `${PRIMARY}/rest/v1/rpc/alk_my_duty`, method: 'POST', body: '{}' },
    ]);
  });

  it('returns ordinary errors as they are and never retries an aborted read', async () => {
    const denied = failing(() => Response.json({ code: '42501', message: 'permission denied' }, { status: 401 }));
    expect((await makeReadRoutingFetch(PRIMARY, BALANCER, denied.base)(`${PRIMARY}/rest/v1/clients`)).status).toBe(401);
    expect(denied.calls).toHaveLength(1);
    const aborted = failing(() => Promise.reject(new DOMException('aborted', 'AbortError')));
    await expect(makeReadRoutingFetch(PRIMARY, BALANCER, aborted.base)(`${PRIMARY}/rest/v1/clients`)).rejects.toThrow('aborted');
    expect(aborted.calls).toHaveLength(1);
  });
});

// The browser installs the network guard as the global fetch (isolation/browser.ts),
// so every routed read passes through it. 2026-10-16: without the guard admitting
// the load balancer, every table read in production failed until rolled back.
describe('routed reads through the browser network guard', () => {
  const OWN = 'https://alkhoyool.wassel.re';

  it('lets routed table and RPC reads reach the load balancer', async () => {
    const { calls, base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(BALANCER));
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, guarded);
    await routed(`${PRIMARY}/rest/v1/clients?select=id`, { method: 'GET' });
    await routed(`${PRIMARY}/rest/v1/clients?select=id`, { method: 'HEAD' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_access_me`, { method: 'GET' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_my_duty`, { method: 'POST', body: '{}' });
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'HEAD' },
      { url: `${BALANCER}/rest/v1/rpc/alk_access_me`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/rpc/alk_my_duty`, method: 'GET' },
    ]);
  });

  it('keeps writes on the primary and refuses anything but reads at the load balancer', async () => {
    const { calls, base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(BALANCER));
    await makeReadRoutingFetch(PRIMARY, BALANCER, guarded)(`${PRIMARY}/rest/v1/clients`, { method: 'POST', body: '{}' });
    expect(calls).toEqual([{ url: `${PRIMARY}/rest/v1/clients`, method: 'POST' }]);
    const refused = 'External network actions are disabled';
    await expect(guarded(`${BALANCER}/rest/v1/clients`, { method: 'POST', body: '{}' })).rejects.toThrow(refused);
    await expect(guarded(`${BALANCER}/auth/v1/user`)).rejects.toThrow(refused);
    await expect(guarded('https://otherproject-all.supabase.co/rest/v1/clients')).rejects.toThrow(refused);
  });

  it('lets the login records read (records_boot ranges) reach the load balancer', async () => {
    const { calls, base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(BALANCER));
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, guarded);
    const query = '?select=*&order=id.asc&limit=1000&id=lte.08000000-0000-0000-0000-000000000000&model_id=not.in.%28a%2Cb%29';
    await routed(`${PRIMARY}/rest/v1/records_boot${query}`, { method: 'GET' });
    expect(calls).toEqual([{ url: `${BALANCER}/rest/v1/records_boot${query}`, method: 'GET' }]);
  });

  it('admits nothing extra when no load balancer is configured', async () => {
    const { base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(null));
    await expect(guarded(`${BALANCER}/rest/v1/clients`)).rejects.toThrow('External network actions are disabled');
  });
});
