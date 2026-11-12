import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ order: vi.fn(), registered: vi.fn(), code: vi.fn() }));
vi.mock('../serviceClient', () => ({
  makeServiceClient: () => ({
    from: (table: string) => {
      expect(table).toBe('app_whatsapp_line_orders');
      return { select: () => ({ eq: () => ({ maybeSingle: f.order }) }) };
    },
  }),
}));
vi.mock('../whatsappConnection', () => ({
  WhatsAppSetupError: class extends Error {
    constructor(public status: number, public code: string, message: string) { super(message); }
  },
  requireRegisteredSession: f.registered,
}));
vi.mock('../whatsappGateway', () => ({ requestPairingCode: f.code }));

import { lineOrderPairingCode } from '../whatsappLineOrderPairing';

const id = '123e4567-e89b-42d3-a456-426614174000';

beforeEach(() => {
  vi.clearAllMocks();
  f.order.mockResolvedValue({ data: { state: 'linking', connection_session: 'app_mine_line_123' }, error: null });
  f.registered.mockResolvedValue({ expected_phone: '+966551234567' });
  f.code.mockResolvedValue({ code: 'ABCD-EFGH' });
});

describe('line-order gateway pairing code', () => {
  it('uses the registered session and expected phone through the existing pairing implementation', async () => {
    await expect(lineOrderPairingCode(id)).resolves.toEqual({ code: 'ABCD-EFGH' });
    expect(f.registered).toHaveBeenCalledWith('app_mine_line_123', true);
    expect(f.code).toHaveBeenCalledWith('app_mine_line_123', '+966551234567');
  });

  it('refuses an order that is not at linking or has no connection', async () => {
    for (const data of [
      { state: 'registered', connection_session: 'app_mine_line_123' },
      { state: 'linking', connection_session: null },
    ]) {
      f.order.mockResolvedValueOnce({ data, error: null });
      await expect(lineOrderPairingCode(id)).rejects.toMatchObject({ status: 409, code: 'PAIRING_NOT_READY' });
    }
    expect(f.code).not.toHaveBeenCalled();
  });

  it('does not request a code for a missing order', async () => {
    f.order.mockResolvedValue({ data: null, error: null });
    await expect(lineOrderPairingCode(id)).rejects.toMatchObject({ status: 404, code: 'ORDER_NOT_FOUND' });
    expect(f.code).not.toHaveBeenCalled();
  });
});
