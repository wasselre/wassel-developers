import { describe, expect, it, vi } from 'vitest';
import { GRAPH_VERSION, whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { billableFromPricingType, meterCloudStatus } from './usage';
import type { CloudStatus } from './webhook';

const status: CloudStatus = {
  kind: 'status', wabaId: '1444133197851144', phoneNumberId: '1417581324770534',
  messageId: 'wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQUFERjg0NDEzNDdFODU3MUMxMAA=',
  status: 'sent', at: '2025-06-15T23:27:53.000Z', recipient: '16505551234', recipientUserId: 'US.13491208655302741918',
  conversationId: '72b14d6bd5407799e66f64d1b338e567', billable: true, pricingCategory: 'marketing', pricingModel: 'PMP', pricingType: 'regular', errors: [],
};

function backend(event: Record<string, unknown> = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === 'app_whatsapp_cloud_usage_prepare') return { data: {
        recorded: true, message_id: status.messageId, status: status.status, meter: 'whatsapp_official_marketing',
        billable: true, send_source: 'agent', hold_ref: null, wallet_completed: false, charged_sar: null, ...event,
      }, error: null };
      if (name === 'app_meter_record') return { data: { ok: true, mode: 'shadow', charged_sar: 0 }, error: null };
      if (name === 'app_whatsapp_cloud_usage_wallet_done') return { data: null, error: null };
      if (name === 'app_whatsapp_cloud_settle_deferred') return { data: 0, error: null };
      throw new Error(`unexpected ${name}`);
    }),
  };
}

describe('Meta pricing metering', () => {
  it('uses Graph v27.0 and derives billable from type, not the deprecated flag', () => {
    expect(GRAPH_VERSION).toBe('v27.0');
    expect(billableFromPricingType('regular')).toBe(true);
    expect(billableFromPricingType('free_customer_service')).toBe(false);
    expect(billableFromPricingType('free_entry_point')).toBe(false);
    expect(billableFromPricingType('free_group_customer_service')).toBe(false);
    expect(billableFromPricingType('unknown')).toBeNull();
    expect(billableFromPricingType(null)).toBeNull();
  });

  it('records locally without any wallet call by default', async () => {
    const db = backend();
    const result = await meterCloudStatus(status, { lineSession: 'app_official', database: db });
    expect(result).toMatchObject({ recorded: true, send_source: 'agent', billable: true });
    expect(db.calls.map((call) => call.name)).toEqual(['app_whatsapp_cloud_usage_prepare']);
    expect(whatsappCloudCapability.walletMetaBillingEnabled).toBe(false);
  });

  it('uses one wallet reference on a retry after local recording', async () => {
    const db = backend({ recorded: false });
    await meterCloudStatus(status, { lineSession: 'app_official', database: db, binding: { ...whatsappCloudCapability, walletMetaBillingEnabled: true } });
    expect(db.calls.map((call) => call.name)).toEqual(['app_whatsapp_cloud_usage_prepare', 'app_meter_record', 'app_whatsapp_cloud_usage_wallet_done', 'app_whatsapp_cloud_settle_deferred']);
    expect(db.calls[1]?.args).toMatchObject({ p_service: 'whatsapp_official_marketing', p_quantity: 1, p_ref: status.messageId });
    expect(db.calls[2]?.args).toMatchObject({ p_message_id: status.messageId, p_charged: 0 });
  });

  it('makes no wallet call for free types or a completed retry', async () => {
    for (const event of [{ billable: false, meter: 'whatsapp_official_service' }, { wallet_completed: true }]) {
      const db = backend(event);
      await meterCloudStatus(status, { lineSession: 'app_official', database: db, binding: { ...whatsappCloudCapability, walletMetaBillingEnabled: true } });
      expect(db.calls.some((call) => call.name === 'app_meter_record')).toBe(false);
    }
  });

  it('records a message priced after its broadcast hold closed as plain usage under its own ref', async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const db = { rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === 'app_whatsapp_cloud_usage_prepare') return { data: {
        recorded: true, message_id: status.messageId, status: status.status, meter: 'whatsapp_official_marketing',
        billable: true, send_source: 'broadcast', hold_ref: 'wa_bcast:b1', wallet_completed: false, charged_sar: null,
      }, error: null };
      if (name === 'app_meter_record') return { data: args.p_hold_ref
        ? { ok: false, mode: 'wallet', charged_sar: 0, reason: 'hold_closed' }
        : { ok: true, mode: 'wallet', charged_sar: 0.2 }, error: null };
      if (name === 'app_whatsapp_cloud_usage_unhold' || name === 'app_whatsapp_cloud_usage_wallet_done' || name === 'app_whatsapp_cloud_settle_deferred') return { data: true, error: null };
      throw new Error(`unexpected ${name}`);
    }) };
    const result = await meterCloudStatus(status, { lineSession: 'app_official', database: db, binding: { ...whatsappCloudCapability, walletMetaBillingEnabled: true } });
    expect(calls.map((call) => call.name)).toEqual(['app_whatsapp_cloud_usage_prepare', 'app_meter_record', 'app_whatsapp_cloud_usage_unhold', 'app_meter_record', 'app_whatsapp_cloud_usage_wallet_done', 'app_whatsapp_cloud_settle_deferred']);
    expect(calls[3]?.args).toMatchObject({ p_ref: `${status.messageId}:late`, p_hold_ref: null });
    expect(calls[4]?.args).toMatchObject({ p_charged: 0.2 });
    expect(result).toMatchObject({ wallet_completed: true, charged_sar: 0.2 });
  });

  it('finishes a late message on a retry and on a later status, against a wallet that remembers each ref', async () => {
    // A fake of app_meter_record's (service, ref) dedupe: a repeated ref gets its first answer back.
    const meter = new Map<string, Record<string, unknown>>();
    const events = new Map<string, { hold_ref: string | null; wallet_completed: boolean }>();
    let failUnholdOnce = true;
    const calls: string[] = [];
    const db = { rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push(name);
      const key = `${String(args.p_message_id)}|${String(args.p_status)}`;
      if (name === 'app_whatsapp_cloud_usage_prepare') {
        const existing = events.get(`${String(args.p_message_id)}|${String(args.p_status)}`);
        const event = existing ?? { hold_ref: 'wa_bcast:b1', wallet_completed: false };
        events.set(`${String(args.p_message_id)}|${String(args.p_status)}`, event);
        return { data: { recorded: !existing, message_id: args.p_message_id, status: args.p_status, meter: 'whatsapp_official_marketing',
          billable: true, send_source: 'broadcast', hold_ref: event.hold_ref, wallet_completed: event.wallet_completed, charged_sar: null }, error: null };
      }
      if (name === 'app_meter_record') {
        const ref = String(args.p_ref);
        const stored = meter.get(ref);
        if (stored) return { data: { ...stored, already: true }, error: null };
        const answer = args.p_hold_ref ? { ok: false, mode: 'wallet', charged_sar: 0, reason: 'hold_closed' } : { ok: true, mode: 'wallet', charged_sar: 0.2 };
        meter.set(ref, answer);
        return { data: answer, error: null };
      }
      if (name === 'app_whatsapp_cloud_usage_unhold') {
        if (failUnholdOnce) { failUnholdOnce = false; return { data: null, error: { message: 'timeout' } }; }
        for (const [k, e] of events) if (k.startsWith(`${String(args.p_message_id)}|`) && !e.wallet_completed) e.hold_ref = null;
        return { data: true, error: null };
      }
      if (name === 'app_whatsapp_cloud_usage_wallet_done') { events.get(key)!.wallet_completed = true; return { data: null, error: null }; }
      if (name === 'app_whatsapp_cloud_settle_deferred') return { data: 0, error: null };
      throw new Error(`unexpected ${name}`);
    }) };
    const options = { lineSession: 'app_official', database: db, binding: { ...whatsappCloudCapability, walletMetaBillingEnabled: true } };
    await expect(meterCloudStatus({ ...status, status: 'sent' }, options)).rejects.toThrow(/detach failed/);
    expect(await meterCloudStatus({ ...status, status: 'sent' }, options)).toMatchObject({ wallet_completed: true, charged_sar: 0.2 });
    expect(await meterCloudStatus({ ...status, status: 'delivered' }, options)).toMatchObject({ wallet_completed: true, charged_sar: 0.2 });
    // One plain charge for the message, under its own ref; the refused hold attempt is never repeated as a charge.
    expect([...meter.keys()].sort()).toEqual([status.messageId, `${status.messageId}:late`]);
  });

  it('still refuses any other wallet refusal', async () => {
    const db = { rpc: vi.fn(async (name: string) => {
      if (name === 'app_whatsapp_cloud_usage_prepare') return { data: {
        recorded: true, message_id: status.messageId, status: status.status, meter: 'whatsapp_official_marketing',
        billable: true, send_source: 'broadcast', hold_ref: 'wa_bcast:b1', wallet_completed: false, charged_sar: null,
      }, error: null };
      return { data: { ok: false, mode: 'wallet', reason: 'insufficient_balance' }, error: null };
    }) };
    await expect(meterCloudStatus(status, { lineSession: 'app_official', database: db, binding: { ...whatsappCloudCapability, walletMetaBillingEnabled: true } }))
      .rejects.toThrow(/refused/);
  });

  it('does not silently meter a disabled capability', async () => {
    const db = backend();
    expect(await meterCloudStatus(status, { lineSession: 'app_official', database: db, binding: { ...whatsappCloudCapability, usageMeteringEnabled: false } })).toBeNull();
    expect(db.calls).toEqual([]);
  });
});
