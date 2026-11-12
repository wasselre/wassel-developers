import { makeServiceClient } from './serviceClient.js';
import { requireRegisteredSession, WhatsAppSetupError } from './whatsappConnection.js';
import { requestPairingCode } from './whatsappGateway.js';

export async function lineOrderPairingCode(orderId: string): Promise<{ code: string }> {
  const service = makeServiceClient('api:whatsapp-line-order-pairing');
  if (!service) throw new WhatsAppSetupError(503, 'DATABASE_NOT_CONFIGURED', 'Server database settings are missing.');
  const { data: order, error } = await service.from('app_whatsapp_line_orders')
    .select('state,connection_session').eq('id', orderId).maybeSingle();
  if (error) throw new WhatsAppSetupError(503, 'ORDER_UNAVAILABLE', 'The line order could not be read.');
  if (!order) throw new WhatsAppSetupError(404, 'ORDER_NOT_FOUND', 'Line order not found.');
  if (order.state !== 'linking' || typeof order.connection_session !== 'string' || !order.connection_session) {
    throw new WhatsAppSetupError(409, 'PAIRING_NOT_READY', 'Open Linked devices before requesting a gateway pairing code.');
  }
  const registered = await requireRegisteredSession(order.connection_session, true);
  return requestPairingCode(order.connection_session, registered.expected_phone);
}
