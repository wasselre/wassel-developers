import phone from '../../../config/whatsapp-cloud-phone.json';
import gateway from '../../../config/whatsapp.json';
import agent from '../../../config/whatsapp-agent.json';

export function whatsAppReadiness() {
  return {
    phone: phone.expectedPhone,
    primaryRegistered: phone.cloudPhone.status === 'primary_registered'
      && phone.cloudPhone.registeredPhone === phone.expectedPhone,
    gatewayConfigured: !!(gateway.gatewayOrigin || gateway.proxyOrigin),
    pairingEnabled: gateway.pairingEnabled,
    inboundEnabled: gateway.inboundEnabled,
    sendingEnabled: gateway.sendingEnabled,
    scheduledSendingEnabled: gateway.sendingEnabled && gateway.scheduledSendingEnabled,
    agentEnabled: agent.enabled && agent.providerEnabled && agent.workerEnabled
      && agent.sendingEnabled && gateway.aiRepliesEnabled && gateway.sendingEnabled,
  };
}

/** Approval flags describe readiness, never evidence that a gateway is online. */
export const whatsappReadiness = whatsAppReadiness();
