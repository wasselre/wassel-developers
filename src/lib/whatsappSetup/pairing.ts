export const PAIRING_WINDOW_MS = 120_000;
export function pairingDecision(status: string, startedAt: number, now: number): 'connected' | 'expired' | 'failed' | 'wait' {
  if (status === 'WORKING') return 'connected';
  if (status === 'FAILED' || status === 'STOPPED') return 'failed';
  return now - startedAt >= PAIRING_WINDOW_MS ? 'expired' : 'wait';
}
/** Phone comes from the privileged connection registry, never the request body. */
export function pairingPhone(expected: string | null): string {
  if (!expected || !/^\+[1-9][0-9]{7,14}$/.test(expected)) throw new Error('Record the company phone before linking.');
  return expected.slice(1);
}
export function safePairingCode(code: unknown): string {
  if (typeof code !== 'string' || !/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(code)) throw new Error('The gateway returned an invalid pairing code.');
  return code.replace('-', '').replace(/^(.{4})(.{4})$/, '$1-$2');
}
