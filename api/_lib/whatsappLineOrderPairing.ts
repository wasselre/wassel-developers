import { makeServiceClient } from './serviceClient.js';
import { approvedWebhookUrl, assertPairingEnabled, requireRegisteredSession, WhatsAppSetupError } from './whatsappConnection.js';
import { createSession, getSessionStatus, requestPairingCode, restartSession, startSession, WahaError } from './whatsappGateway.js';

const READY_POLLS = 4;
const READY_POLL_MS = 1_500;

type GatewayCalls = {
  getSessionStatus: typeof getSessionStatus;
  createSession: typeof createSession;
  startSession: typeof startSession;
  restartSession: typeof restartSession;
  sleep: (ms: number) => Promise<void>;
};
const gateway: GatewayCalls = {
  getSessionStatus, createSession, startSession, restartSession,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Make sure a Wassel line's gateway session exists and is starting, with no person in Settings. Until now only the
 * "Link phone" button in test.app Settings created it (`/api/whatsapp/session` action create), so the robot's
 * pairing-code request failed with 404 "Session not found" until someone clicked. This does what that click does:
 * the same webhook (this deployment's own /api/webhook/waha, HMAC-signed with WAHA_WEBHOOK_SECRET), the same tenant
 * name check, for a session the line order already registered (app_whatsapp_connections, pairing enabled, phone set).
 * Answers the gateway's status after the call (e.g. STARTING or SCAN_QR_CODE).
 */
export async function ensureLineSession(session: string, calls: GatewayCalls = gateway): Promise<string> {
  assertPairingEnabled();
  await requireRegisteredSession(session, true);
  let status: string;
  try {
    status = (await calls.getSessionStatus(session)).status;
  } catch (error) {
    if (!(error instanceof WahaError) || error.status !== 404) throw error;
    const hmac = process.env.WAHA_WEBHOOK_SECRET;
    if (!hmac) throw new WhatsAppSetupError(503, 'PAIRING_NOT_CONFIGURED', 'The gateway webhook secret is missing for this company.');
    await calls.createSession(session, approvedWebhookUrl(process.env.APP_ORIGIN), hmac);
    return (await calls.getSessionStatus(session)).status;
  }
  if (status === 'STOPPED') {
    await calls.startSession(session);
    status = (await calls.getSessionStatus(session)).status;
  } else if (status === 'FAILED') {
    // A FAILED session (its QR timed out after a logout, say) is still running in the gateway, so start is not
    // enough: restart it. A gateway that refuses the restart (4xx) gets the plain start instead.
    try {
      await calls.restartSession(session);
    } catch (error) {
      if (!(error instanceof WahaError) || error.status < 400 || error.status >= 500) throw error;
      await calls.startSession(session);
    }
    status = (await calls.getSessionStatus(session)).status;
  }
  return status;
}

/** Wait a few seconds for a session that is starting to reach the linking screen (SCAN_QR_CODE). */
export async function waitForLinkingScreen(session: string, calls: GatewayCalls = gateway, status?: string): Promise<string> {
  let current = status ?? (await calls.getSessionStatus(session)).status;
  for (let poll = 1; poll <= READY_POLLS && current !== 'SCAN_QR_CODE' && current !== 'WORKING'; poll += 1) {
    await calls.sleep(READY_POLL_MS);
    current = (await calls.getSessionStatus(session)).status;
  }
  return current;
}

/** The line order's state and gateway session, read with the service role. */
async function readOrder(orderId: string): Promise<{ state: string; connection_session: string | null }> {
  const service = makeServiceClient('api:whatsapp-line-order-pairing');
  if (!service) throw new WhatsAppSetupError(503, 'DATABASE_NOT_CONFIGURED', 'Server database settings are missing.');
  const { data: order, error } = await service.from('app_whatsapp_line_orders')
    .select('state,connection_session').eq('id', orderId).maybeSingle();
  if (error) throw new WhatsAppSetupError(503, 'ORDER_UNAVAILABLE', 'The line order could not be read.');
  if (!order) throw new WhatsAppSetupError(404, 'ORDER_NOT_FOUND', 'Line order not found.');
  return order as { state: string; connection_session: string | null };
}

/** The line service's question "what state is this order in?" (signed `order_state` callback). */
export async function lineOrderState(orderId: string): Promise<{ state: string }> {
  return { state: (await readOrder(orderId)).state };
}

export async function lineOrderPairingCode(orderId: string, calls: GatewayCalls = gateway): Promise<{ code: string }> {
  const order = await readOrder(orderId);
  if (order.state !== 'linking' || typeof order.connection_session !== 'string' || !order.connection_session) {
    throw new WhatsAppSetupError(409, 'PAIRING_NOT_READY', 'Open Linked devices before requesting a gateway pairing code.');
  }
  const registered = await requireRegisteredSession(order.connection_session, true);
  // The session is normally created when the order reached `linking`; create or start it here if that failed.
  const status = await waitForLinkingScreen(order.connection_session, calls, await ensureLineSession(order.connection_session, calls));
  if (status === 'WORKING') throw new WhatsAppSetupError(409, 'LINE_ALREADY_LINKED', 'The gateway session is already linked.');
  if (status !== 'SCAN_QR_CODE') {
    throw new WhatsAppSetupError(409, 'GATEWAY_STARTING', 'The gateway session is still starting; ask again in a few seconds.');
  }
  return requestPairingCode(order.connection_session, registered.expected_phone);
}
