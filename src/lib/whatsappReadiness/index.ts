import gateway from '../../../config/whatsapp.json';
import agent from '../../../config/whatsapp-agent.json';

export function whatsAppReadiness() {
  return {
    pairingEnabled: gateway.pairingEnabled,
    inboundEnabled: gateway.inboundEnabled,
    sendingEnabled: gateway.sendingEnabled,
    scheduledSendingEnabled: gateway.sendingEnabled && gateway.scheduledSendingEnabled,
    // The database timer (app-wa-agent-tick) drives the agent; the retired worker's switch no longer counts.
    agentEnabled: agent.enabled && agent.providerEnabled
      && agent.sendingEnabled && gateway.aiRepliesEnabled && gateway.sendingEnabled,
  };
}

/** Approval flags describe readiness, never evidence that a gateway is online. */
export const whatsappReadiness = whatsAppReadiness();
