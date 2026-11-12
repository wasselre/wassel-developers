import { randomUUID } from 'node:crypto';
import { assistedChecklist, ORDER_STATES, targetStateForStep } from './checklist.mjs';
import { assertObject, companyCallbackUrl, redact, signedJsonRequest, verifyWasselSignature } from '../lib/security.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(['create', 'code', 'pin', 'cancel']);
const TERMINAL = new Set(['live', 'cancelled', 'number_banned']);

function header(headers, name) {
  if (typeof headers?.get === 'function') return headers.get(name);
  return headers?.[name] ?? headers?.[name.toLowerCase()] ?? null;
}

function companySlug(company) {
  const slug = company?.slug ?? company?.company;
  if (typeof slug !== 'string' || !slug) throw new Error('A company is required');
  return slug;
}

function keyReference(company) {
  return company?.key_secret_name ?? company?.keySecretName ?? company?.line_service_key_secret_name;
}

async function signingKey(company, resolveSecret) {
  const reference = keyReference(company);
  if (!reference || typeof resolveSecret !== 'function') throw new Error('A Vault reference and secret resolver are required');
  const key = await resolveSecret(reference);
  if (typeof key !== 'string' || !key) throw new Error('The Vault signing key is unavailable');
  return key;
}

export function lineServicePath(orderId, action) {
  if (!UUID.test(orderId ?? '') || !ACTIONS.has(action)) throw new Error('Invalid line service path');
  return `/v1/line-orders/${orderId}/${action}`;
}

async function loadOrder(db, company, orderId) {
  const result = await db.query(
    'SELECT * FROM public.wa_line_service_orders WHERE company = $1 AND company_order_id = $2',
    [companySlug(company), orderId],
  );
  if (!result.rows[0]) throw new Error('Line order not found');
  return result.rows[0];
}

function markSecretArrival(order, action, at) {
  const stepName = action === 'code' ? 'wait_for_code' : 'type_pin';
  const field = action === 'code' ? 'code_received_at' : 'pin_received_at';
  return order.checklist.map(step => step.name === stepName ? { ...step, [field]: at } : step);
}

export async function receive({
  action,
  orderId,
  rawBody,
  headers,
  company,
  resolveSecret,
  db,
  phoneStep,
  advanceOrder,
  now = Date.now(),
} = {}) {
  if (!ACTIONS.has(action) || !UUID.test(orderId ?? '')) throw new Error('Invalid line service request');
  if (typeof rawBody !== 'string' || new TextEncoder().encode(rawBody).length > 16_384) throw new Error('Invalid line service body');
  const secret = await signingKey(company, resolveSecret);
  const valid = verifyWasselSignature({
    rawBody,
    timestamp: header(headers, 'x-wassel-timestamp'),
    signature: header(headers, 'x-wassel-signature'),
    secret,
    now,
  });
  if (!valid) {
    const error = new Error('Invalid line-service signature');
    error.status = 401;
    throw error;
  }
  let input;
  try { input = assertObject(JSON.parse(rawBody), 'Request'); } catch { throw new Error('Invalid JSON body'); }
  const at = new Date(now).toISOString();
  if (!db?.query) return { dryRun: true, action, orderId };

  if (action === 'create') {
    if (input.order_id !== orderId || !['wassel', 'official'].includes(input.kind) || !/^\+[1-9][0-9]{7,14}$/.test(input.phone_e164 ?? '')) {
      throw new Error('Invalid create order request');
    }
    const checklist = assistedChecklist();
    const automation = company.automation_enabled === true || company.automation === true;
    await db.query(
      `INSERT INTO public.wa_line_service_orders(
         company, company_order_id, kind, phone_e164, queue, checklist, callback_origin, callback_key_secret_name
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (company, company_order_id) DO NOTHING`,
      [companySlug(company), orderId, input.kind, input.phone_e164, automation ? 'automation' : 'assisted', JSON.stringify(checklist), company.callback_origin ?? null, keyReference(company)],
    );
    const order = await loadOrder(db, company, orderId);
    if (order.kind !== input.kind || order.phone_e164 !== input.phone_e164) throw new Error('The order id is already used for another request');
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'inbound', 'create', 'ordered', '{}'::jsonb) ON CONFLICT DO NOTHING`,
      [order.id, `inbound:create:${orderId}`],
    );
    return { ok: true, assisted: order.queue !== 'automation', order };
  }

  const order = await loadOrder(db, company, orderId);
  if (action === 'cancel') {
    await db.query(
      `UPDATE public.wa_line_service_orders SET state = 'cancelled', queue = 'closed', updated_at = now() WHERE id = $1`,
      [order.id],
    );
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'inbound', 'cancel', 'cancelled', '{}'::jsonb) ON CONFLICT DO NOTHING`,
      [order.id, `inbound:cancel:${randomUUID()}`],
    );
    return { ok: true, state: 'cancelled', releaseRequired: !!order.phone };
  }

  const value = input[action];
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) throw new Error(`A six-digit ${action} is required`);
  const expected = action === 'code' ? 'waiting_for_code' : 'pin_needed';
  if (order.state !== expected) throw new Error(`This order is not waiting for a ${action}`);
  if (typeof phoneStep !== 'function') throw new Error(`No phone step is available for this ${action}`);
  try {
    await phoneStep({ action, secret: value, order });
  } catch {
    throw new Error(`The ${action} could not be passed to the phone`);
  }
  const checklist = markSecretArrival(order, action, at);
  await db.query('UPDATE public.wa_line_service_orders SET checklist = $2::jsonb, updated_at = now() WHERE id = $1', [order.id, JSON.stringify(checklist)]);
  await db.query(
    `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
     VALUES ($1, $2, 'inbound', $3, $4, $5::jsonb)`,
    [order.id, `inbound:${action}:${randomUUID()}`, `${action}_received`, order.state, JSON.stringify({ received_at: at })],
  );
  const updated = { ...order, checklist };
  const callback = typeof advanceOrder === 'function' ? await advanceOrder(updated, 'code_checking', {}) : null;
  return {
    ok: true,
    order: updated,
    [`${action}ReceivedAt`]: at,
    ...(callback ? { callback } : { pendingCallback: { state: 'code_checking', detail: {} } }),
  };
}

export async function advance(order, state, detail = {}, options = {}) {
  if (!ORDER_STATES.includes(state)) throw new Error('Invalid company order state');
  const company = options.company ?? {
    slug: order.company,
    callback_origin: order.callback_origin,
    key_secret_name: order.callback_key_secret_name,
  };
  const secret = await signingKey(company, options.resolveSecret);
  const eventId = options.eventId ?? randomUUID();
  if (typeof eventId !== 'string' || !eventId || eventId.length > 200) throw new Error('Invalid event id');
  if (options.db?.query) {
    const replay = await options.db.query(
      'SELECT 1 FROM public.wa_line_service_events WHERE order_id = $1 AND event_id = $2',
      [order.id, eventId],
    );
    if (replay.rows.length > 0) return { ok: true, replay: true, eventId };
  }
  // Tell the company who takes the WhatsApp code: the app only when this order runs on automation.
  const codeEntry = order.queue === 'automation' ? 'app' : 'person';
  const body = { event_id: eventId, order_id: order.company_order_id, state, detail: { code_entry: codeEntry, ...redact(assertObject(detail, 'detail')) } };
  const request = signedJsonRequest({
    url: companyCallbackUrl(company.callback_origin, '/api/whatsapp/line-order-callback'),
    secret, body, now: options.now,
  });
  if (typeof options.fetchImpl !== 'function') return { dryRun: true, eventId, request };
  const response = await options.fetchImpl(request.url, {
    method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000),
  });
  if (response?.ok === false || Number(response?.status ?? 200) >= 400) throw new Error('The company refused the line-order callback');
  const failureReason = ['wrong_code', 'code_expired', 'number_banned', 'needs_help', 'cancelled'].includes(state)
    ? body.detail.reason ?? body.detail.failure_reason ?? state
    : null;
  const save = async db => {
    await db.query(
      `INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
       VALUES ($1, $2, 'outbound', 'advance', $3, $4::jsonb)`,
      [order.id, eventId, state, JSON.stringify(body.detail)],
    );
    await db.query(
      `UPDATE public.wa_line_service_orders
          SET state = $2, failure_reason = $3, queue = $4, updated_at = now()
        WHERE id = $1`,
      [order.id, state, failureReason, TERMINAL.has(state) ? 'closed' : order.queue],
    );
  };
  if (options.db?.transaction) await options.db.transaction(save);
  else if (options.db?.query) await save(options.db);
  return { ok: true, eventId };
}

export async function completeOperatorStep({ db, orderId, step, actor, advanceOrder, advanceOptions = {} }) {
  const nextState = targetStateForStep(step);
  if (!db?.query) return { dryRun: true, orderId, step, nextState };
  if (typeof advanceOrder !== 'function' && Object.keys(advanceOptions).length === 0) {
    throw new Error('Company callback wiring is required to complete an operator step');
  }
  const saveAndAdvance = async client => {
    const result = await client.query('SELECT public.wa_ops_order_step_done($1, $2, $3) AS value', [orderId, step, actor]);
    const order = result.rows[0]?.value;
    if (!order) throw new Error('The checklist update returned no order');
    const callback = typeof advanceOrder === 'function'
      ? await advanceOrder(order, nextState, {})
      : await advance(order, nextState, {}, { db: client, ...advanceOptions });
    return { order, nextState, callback };
  };
  if (typeof db.transaction === 'function') return db.transaction(saveAndAdvance);
  return saveAndAdvance(db);
}

export async function requestGatewayPairingCode(order, options = {}) {
  const company = options.company ?? {
    slug: order.company,
    callback_origin: order.callback_origin,
    key_secret_name: order.callback_key_secret_name,
  };
  const secret = await signingKey(company, options.resolveSecret);
  const eventId = options.eventId ?? randomUUID();
  const body = { event_id: eventId, order_id: order.company_order_id, action: 'request_pairing_code' };
  const request = signedJsonRequest({
    url: companyCallbackUrl(company.callback_origin, '/api/whatsapp/line-order-callback'),
    secret, body, now: options.now,
  });
  if (typeof options.fetchImpl !== 'function') return { dryRun: true, eventId, request };
  const response = await options.fetchImpl(request.url, {
    method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('The company could not provide a gateway pairing code');
  const result = await response.json();
  if (typeof result?.code !== 'string' || !result.code || result.code.length > 100) throw new Error('The company returned an invalid gateway pairing code');
  return { ok: true, eventId, code: result.code };
}
