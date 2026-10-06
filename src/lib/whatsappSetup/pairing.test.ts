import { describe, expect, it } from 'vitest';
import { pairingDecision, pairingPhone, safePairingCode } from './pairing';
describe('Cloud-phone linking', () => {
  it('links only the number recorded by the server', () => {
    expect(pairingPhone('+966539488231')).toBe('966539488231');
    expect(() => pairingPhone(null)).toThrow();
    expect(() => pairingPhone('966539488231')).toThrow();
  });
  it('keeps a successful link even when it completes at the deadline', () => {
    expect(pairingDecision('WORKING', 0, 120000)).toBe('connected');
    expect(pairingDecision('SCAN_QR_CODE', 0, 119999)).toBe('wait');
    expect(pairingDecision('SCAN_QR_CODE', 0, 120000)).toBe('expired');
  });
  it('ends refused links instead of restarting or requesting codes repeatedly', () => {
    expect(pairingDecision('FAILED', 0, 10000)).toBe('failed');
    expect(pairingDecision('STOPPED', 0, 10000)).toBe('failed');
  });
  it('accepts the documented code and rejects unexpected gateway content', () => {
    expect(safePairingCode('ABCDEFGH')).toBe('ABCD-EFGH');
    expect(safePairingCode('ABCD-EFGH')).toBe('ABCD-EFGH');
    expect(() => safePairingCode('<script>alert(1)</script>')).toThrow();
    expect(() => safePairingCode(null)).toThrow();
  });
});
