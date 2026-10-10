import { describe, it, expect } from 'vitest';
import { whatsappReadiness } from './index';
import { emptySalesDraft } from '../whatsappSetup/config';

describe('Registered primary phone is separate from CRM capability approval', () => {
  it('uses the actual registered Alkhoyool phone for the Sales line draft', () => {
    expect(whatsappReadiness.primaryRegistered).toBe(true);
    expect(emptySalesDraft().expected_phone).toBe('+966539488231');
    expect(emptySalesDraft().expected_phone).toBe(whatsappReadiness.phone);
  });
  it('reflects reviewed receiving and immediate sending without scheduled sends or AI activation', () => {
    expect(whatsappReadiness.gatewayConfigured).toBe(true);
    expect(whatsappReadiness.pairingEnabled).toBe(true);
    expect(whatsappReadiness.inboundEnabled).toBe(true);
    expect(whatsappReadiness.sendingEnabled).toBe(true);
    expect(whatsappReadiness.scheduledSendingEnabled).toBe(false);
    expect(whatsappReadiness.agentEnabled).toBe(false);
  });
});
