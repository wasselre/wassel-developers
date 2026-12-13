import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ database: null as unknown }));
vi.mock('./client', () => ({ cloudDatabase: () => f.database }));

import { loadStopEntry, startAutomaticMessages } from './stopList';

const WID = '12025550101@c.us';
const reads = (answer: unknown) => {
  const limit = vi.fn(async () => answer);
  const eq = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ select: () => ({ eq }) }));
  return { from, eq };
};
beforeEach(() => { f.database = null; });

describe('the stop list', () => {
  it("reads this chat's row only", async () => {
    const row = { chat_wid: WID, source: 'person', opted_out_at: '2026-11-16T13:30:00.000Z' };
    const db = reads({ data: [row], error: null });
    f.database = db;
    expect(await loadStopEntry(WID)).toEqual(row);
    expect(db.from).toHaveBeenCalledWith('app_whatsapp_opt_outs');
    expect(db.eq).toHaveBeenCalledWith('chat_wid', WID);
  });

  it('finds nothing without a row or a database, and passes a refusal on', async () => {
    expect(await loadStopEntry(WID)).toBeNull();
    f.database = reads({ data: [], error: null });
    expect(await loadStopEntry(WID)).toBeNull();
    f.database = reads({ data: null, error: { message: 'refused' } });
    await expect(loadStopEntry(WID)).rejects.toThrow('refused');
  });

  it('starts automatic messages through the database function', async () => {
    const rpc = vi.fn(async () => ({ data: { back: true, chat_count: 1 }, error: null as unknown }));
    f.database = { rpc };
    expect(await startAutomaticMessages(WID)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('app_wa_opt_back_staff', { p_chat_wid: WID });
    rpc.mockResolvedValue({ data: { back: false, chat_count: 0 }, error: null });
    expect(await startAutomaticMessages(WID)).toBe(false);
    rpc.mockResolvedValue({ data: { back: false, chat_count: 0 }, error: { message: 'refused' } });
    await expect(startAutomaticMessages(WID)).rejects.toThrow('refused');
  });
});
