import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootWalletDatabase, walletMigrationNames } from '../../scripts/lib/wallet-database.mjs';
import { WHATSAPP_LINE_ITEMS } from './whatsappBilling';

let db: PGlite;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await db.query<Record<string, T>>(sql, args)).rows[0] ?? { v: null })[0] as T;

beforeAll(async () => {
  expect(walletMigrationNames.map((name: string) => name.slice(0, 14))).toEqual([
    '20261112100000', '20261112100001', '20261112100002', '20261112100003',
    '20261112100004', '20261112100005', '20261112100006', '20261112100007',
  ]);
  db = await bootWalletDatabase('./');
  await db.exec(readFileSync('supabase/migrations/20261112700000_whatsapp_line_orders.sql', 'utf8'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('WhatsApp line prices on the real wallet migrations', () => {
  it('uses price_for for fixed line prices, including its discount rules', async () => {
    await db.query(`UPDATE public.app_price_list SET fixed_price_sar = CASE service_key
      WHEN 'whatsapp_line_unofficial' THEN 100 WHEN 'whatsapp_line_official' THEN 140 END
      WHERE service_key IN ('whatsapp_line_unofficial', 'whatsapp_line_official')`);
    await db.query(`UPDATE public.app_wallet SET discount_pct = 25 WHERE id`);
    expect(Number(await scalar('select app_private.price_for($1)', [WHATSAPP_LINE_ITEMS.wassel]))).toBe(75);
    expect(Number(await scalar('select app_private.wa_wallet_price($1)', [WHATSAPP_LINE_ITEMS.wassel]))).toBe(75);
    expect(Number(await scalar('select app_private.wa_wallet_price($1)', [WHATSAPP_LINE_ITEMS.official]))).toBe(105);
  });

  it('treats a missing price as zero for pre-flight, never as a charge', async () => {
    await db.query(`UPDATE public.app_price_list SET fixed_price_sar = NULL
      WHERE service_key IN ('whatsapp_line_unofficial', 'whatsapp_line_official')`);
    await db.query(`UPDATE public.app_wallet SET billing_mode='wallet', balance_sar=0, discount_pct=0, credit_limit_sar=0 WHERE id`);
    expect(await scalar('select app_private.wa_wallet_price($1)', [WHATSAPP_LINE_ITEMS.wassel])).toBeNull();
    expect(await scalar('select app_private.wa_wallet_can_spend($1)', [WHATSAPP_LINE_ITEMS.wassel])).toMatchObject({ ok: true, mode: 'wallet' });
    expect(await scalar('select coalesce(sum(amount_sar),0)::float8 from public.app_wallet_ledger')).toBe(0);
  });

  it('passes a real nonzero price to the wallet instead of bypassing its refusal', async () => {
    await db.query(`UPDATE public.app_price_list SET fixed_price_sar=75 WHERE service_key=$1`, [WHATSAPP_LINE_ITEMS.wassel]);
    expect(await scalar('select app_private.wa_wallet_can_spend($1)', [WHATSAPP_LINE_ITEMS.wassel])).toMatchObject({ ok: false, reason: 'insufficient_funds' });
  });

  it('stays optional when the wallet price function is absent', async () => {
    await db.exec('DROP FUNCTION app_private.price_for(text,date)');
    expect(await scalar('select app_private.wa_wallet_price($1)', [WHATSAPP_LINE_ITEMS.wassel])).toBeNull();
    expect(await scalar('select app_private.wa_wallet_can_spend($1)', [WHATSAPP_LINE_ITEMS.wassel])).toMatchObject({ ok: true });
  });
});
