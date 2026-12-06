import { describe, expect, it, vi } from 'vitest';
import { databaseRefusal, NationalAddressRefusal, runVerify, type NationalAddressRouteDb, type RouteContext } from './route';
import type { SplOutcome } from './spl';
import type { VerifiedAddress } from '../../../src/lib/nationalAddress/numbers';

const ID = '00000000-0000-4000-8000-000000000001';
const body = (extra: Record<string, unknown> = {}) => ({ action: 'verify', target: 'client', id: ID, building_number: '٨٢٢٨', postal_code: '12643', additional_number: '2121', ...extra });
const address: VerifiedAddress = { building_number: '8228', postal_code: '12643', additional_number: '2121', street: 'شارع', district: 'حي', city: 'الرياض', region: null, latitude: null, longitude: null };

function context(over: { begin?: Awaited<ReturnType<NationalAddressRouteDb['begin']>>; answer?: SplOutcome; configured?: boolean; record?: NationalAddressRouteDb['record']; mayVerify?: NationalAddressRouteDb['mayVerify'] } = {}) {
  const records: Parameters<NationalAddressRouteDb['record']>[0][] = [];
  const lookup = vi.fn(async () => over.answer ?? ({ status: 'verified', address } as SplOutcome));
  const ctx: RouteContext = {
    configured: over.configured ?? true,
    lookup,
    db: {
      mayVerify: over.mayVerify ?? (async () => undefined),
      begin: async () => over.begin ?? {},
      record: over.record ?? (async (r) => { records.push(r); return { checked_at: '2026-12-06T10:00:00Z' }; }),
    },
  };
  return { ctx, records, lookup };
}

describe('/api/national-address verify', () => {
  it('checks Latin-digit numbers with Saudi Post and records the verified address', async () => {
    const { ctx, records, lookup } = context();
    const out = await runVerify(body(), ctx);
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ result: { status: 'verified', address, checked_at: '2026-12-06T10:00:00Z', reused: false } });
    expect(lookup).toHaveBeenCalledWith({ building_number: '8228', postal_code: '12643', additional_number: '2121' });
    expect(records).toMatchObject([{ target: 'client', id: ID, outcome: 'verified', reused: false, reason: null }]);
  });

  it('refuses a missing target, a bad id or wrong formats before anything else', async () => {
    const { ctx, lookup } = context();
    expect((await runVerify(body({ target: 'unit' }), ctx)).status).toBe(400);
    expect((await runVerify(body({ id: 'x' }), ctx)).status).toBe(400);
    const wrong = await runVerify(body({ postal_code: '1264' }), ctx);
    expect(wrong.status).toBe(400);
    expect((wrong.body as { problems: Record<string, string> }).problems.postal_code).toContain('5 أرقام');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('answers 503 in plain words while the deployment has no switch or key', async () => {
    const mayVerify = vi.fn(async () => undefined);
    const { ctx, lookup } = context({ configured: false, mayVerify });
    const out = await runVerify(body({ language: 'en' }), ctx);
    expect(out.status).toBe(503);
    expect(out.body).toMatchObject({ retryable: false });
    expect((out.body as { error: string }).error).toMatch(/stopped for now.*carry on/);
    expect((out.body as { error: string }).error).not.toMatch(/server|key/i);
    expect(mayVerify).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("stops at the database's refusal of a buyer the person cannot reach", async () => {
    const { ctx, lookup } = context({ mayVerify: async () => { throw new NationalAddressRefusal(404, 'not found'); } });
    await expect(runVerify(body(), ctx)).rejects.toMatchObject({ status: 404 });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('reuses a recent answer for the same numbers without asking Saudi Post', async () => {
    const { ctx, records, lookup } = context({ begin: { reuse: { outcome: 'not_found', address: null, checked_at: '2026-12-06T09:00:00Z' } } });
    const out = await runVerify(body(), ctx);
    expect(out.body).toEqual({ result: { status: 'not_found', checked_at: '2026-12-06T10:00:00Z', reused: true } });
    expect(records).toMatchObject([{ outcome: 'not_found', reused: true }]);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('holds a person past their hourly calls and a company past its monthly share, with no retry and no record', async () => {
    for (const begin of [{ limited: true }, { company_limited: true }]) {
      const { ctx, lookup, records } = context({ begin });
      const out = await runVerify(body({ language: 'en' }), ctx);
      expect(out.status).toBe(429);
      expect(out.body).toMatchObject({ retryable: false });
      expect(lookup).not.toHaveBeenCalled();
      expect(records).toEqual([]);
    }
    const month = await runVerify(body({ language: 'en' }), context({ begin: { company_limited: true } }).ctx);
    expect((month.body as { error: string }).error).toMatch(/this month.*carry on.*start of next month/);
  });

  it('makes no call while Saudi Post recently refused the allowance or the key', async () => {
    for (const paused of ['limit_reached', 'key_refused'] as const) {
      const { ctx, lookup, records } = context({ begin: { paused } });
      const out = await runVerify(body(), ctx);
      expect(out.status).toBe(503);
      expect(out.body).toMatchObject({ retryable: false });
      expect(lookup).not.toHaveBeenCalled();
      expect(records).toEqual([]);
    }
  });

  it('records not found, and records a failure with a plain message and no address', async () => {
    const nf = context({ answer: { status: 'not_found' } });
    expect((await runVerify(body(), nf.ctx)).body).toMatchObject({ result: { status: 'not_found' } });
    const busy = context({ answer: { status: 'failed', reason: 'busy' }, begin: { limited: false, call: 'call-1' } });
    const out = await runVerify(body(), busy.ctx);
    expect(out.status).toBe(429);
    expect((out.body as { error: string }).error).toContain('لم يتغير شيء');
    // The reserved call goes with the record, so the database can give it back.
    expect(busy.records).toMatchObject([{ outcome: 'failed', reason: 'busy', address: null, call: 'call-1' }]);
    expect(out.body).toMatchObject({ retryable: true });
    const answers = async (reason: 'limit_reached' | 'key_refused' | 'unreadable' | 'unavailable') => {
      const r = await runVerify(body(), context({ answer: { status: 'failed', reason } }).ctx);
      return [r.status, (r.body as { retryable: boolean }).retryable];
    };
    expect(await answers('limit_reached')).toEqual([503, false]);
    expect(await answers('key_refused')).toEqual([503, false]);
    expect(await answers('unreadable')).toEqual([502, false]);
    expect(await answers('unavailable')).toEqual([502, true]);
    const words = (await runVerify(body(), context({ answer: { status: 'failed', reason: 'key_refused' } }).ctx)).body as { error: string };
    expect(words.error).not.toMatch(/مفتاح|الخادم/);
  });

  it('says so when Saudi Post answered but the record failed', async () => {
    const { ctx } = context({ record: async () => { throw new Error('db down'); } });
    const out = await runVerify(body(), ctx);
    expect(out.status).toBe(500);
    expect(out.body).toMatchObject({ retryable: true });
  });

  it('maps database refusals to statuses, naming the buyer or the building, and retries only an unreachable database', () => {
    expect(databaseRefusal({ code: 'WS403' }, true, 'client')).toMatchObject({ status: 403, retryable: false });
    expect(databaseRefusal({ code: '42501' }, false, 'building')).toMatchObject({ status: 403, retryable: false });
    expect(databaseRefusal({ code: 'WS404' }, true, 'client').message).toContain('هذا المشتري');
    expect(databaseRefusal({ code: 'WS404' }, true, 'client').message).not.toContain('المبنى');
    expect(databaseRefusal({ code: 'WS404' }, false, 'building').message).toContain('this building');
    expect(databaseRefusal({ code: 'XX000' }, true)).toMatchObject({ status: 500, retryable: true });
  });
});
