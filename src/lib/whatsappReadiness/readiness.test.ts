import { describe, it, expect } from 'vitest';
import { whatsappReadiness } from './index';
import { emptySalesDraft } from '../whatsappSetup/config';

describe('Registered primary phone is separate from CRM capability approval', () => {
  it('leaves the company phone to the company: nothing committed names a number', () => {
    expect(emptySalesDraft().expected_phone).toBeNull();
    expect(Object.keys(whatsappReadiness)).not.toContain('phone');
  });
  it('reflects reviewed receiving, immediate sending and the AI assistant (on since 7 Dec 2026), without scheduled sends', () => {
    expect(whatsappReadiness.pairingEnabled).toBe(true);
    expect(whatsappReadiness.inboundEnabled).toBe(true);
    expect(whatsappReadiness.sendingEnabled).toBe(true);
    expect(whatsappReadiness.scheduledSendingEnabled).toBe(false);
    expect(whatsappReadiness.agentEnabled).toBe(true);
  });
});
