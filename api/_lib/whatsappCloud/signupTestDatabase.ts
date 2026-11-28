import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { PEOPLE } from '../../../scripts/lib/assistant-database.mjs';

export const OFFICIAL_LINE_ID_A = '00000000-0000-4000-8000-000000000601';
export const OFFICIAL_LINE_ID_B = '00000000-0000-4000-8000-000000000602';
export const SIGNUP_WABA = '1444133197851144';

export async function prepareSignupDatabase(db: PGlite, withFixtureLines = true): Promise<void> {
  await db.exec(`CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, phone text NOT NULL, friendly_name_ar text, friendly_name_en text,
    is_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    provider text NOT NULL DEFAULT 'haberchat', session_name text, is_operations boolean NOT NULL DEFAULT false,
    CONSTRAINT whatsapp_numbers_provider_check CHECK (provider = ANY (ARRAY['haberchat'::text, 'waha'::text])));
    CREATE SCHEMA IF NOT EXISTS vault;
    -- Like Supabase Vault: one secret per name (its unique index secrets_name_idx), so a second
    -- create_secret under an existing name fails; update_secret replaces a value by id.
    CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, secret text NOT NULL, description text);
    CREATE UNIQUE INDEX secrets_name_idx ON vault.secrets(name) WHERE name IS NOT NULL;
    CREATE FUNCTION vault.create_secret(new_secret text, new_name text DEFAULT NULL, new_description text DEFAULT '', new_key_id uuid DEFAULT NULL) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, vault AS $vault$
      INSERT INTO vault.secrets(name, secret, description) VALUES (new_name, new_secret, new_description) RETURNING id
    $vault$;
    CREATE FUNCTION vault.update_secret(secret_id uuid, new_secret text DEFAULT NULL, new_name text DEFAULT NULL, new_description text DEFAULT NULL, new_key_id uuid DEFAULT NULL) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, vault AS $vault$
      UPDATE vault.secrets SET secret = coalesce(new_secret, secret), name = coalesce(new_name, name), description = coalesce(new_description, description) WHERE id = secret_id
    $vault$;
    CREATE OR REPLACE VIEW vault.decrypted_secrets AS SELECT id, name, description, secret AS decrypted_secret FROM vault.secrets;`);
  for (const file of ['20261101120000_whatsapp_lines_from_settings.sql', '20261103210000_whatsapp_official_lines.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
      VALUES ('lines.assign', 'sales', false, false, 'Assign lines', 'إسناد الخطوط', 45) ON CONFLICT (key) DO NOTHING;
    INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT r.id, 'lines.assign', 'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id = r.workspace_id WHERE w.kind = 'sales' AND r.key = 'manager'
      ON CONFLICT DO NOTHING;`);
  for (const file of [
    '20261103210100_whatsapp_official_inbox.sql',
    '20261103210200_whatsapp_broadcasts_flows.sql',
    '20261112700000_whatsapp_line_orders.sql',
    '20261112700100_whatsapp_usage.sql',
    '20261112700600_whatsapp_cloud_signup.sql',
    '20261112700700_whatsapp_cloud_bsuid_threads.sql',
    '20261128150000_whatsapp_cloud_secret_retry.sql',
  ]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  await db.exec(`CREATE TABLE public.test_wallet_calls(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      action text NOT NULL, item text, amount numeric, ref text, meta jsonb, created_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION public.app_subscription_activate(p_item text, p_quantity integer, p_ref text, p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,item,amount,ref,meta) VALUES('activate',p_item,p_quantity,p_ref,p_meta);
      RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
    END $wallet$;
    CREATE FUNCTION public.app_subscription_end(p_ref text, p_immediate boolean) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,ref) VALUES('end',p_ref);
      RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
    END $wallet$;
    CREATE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric, p_final boolean, p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,amount,ref,meta) VALUES('settle',p_settled_total_sar,p_ref,p_meta);
      RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
    END $wallet$;
    CREATE OR REPLACE FUNCTION app_private.wa_wallet_price(p_item text) RETURNS numeric LANGUAGE sql AS $$ SELECT 0.25::numeric $$;`);
  if (!withFixtureLines) return;
  const workspace = Object.values((await db.query<Record<string, string>>("select id from app_workspaces where kind='technical'")).rows[0]!)[0];
  const role = Object.values((await db.query<Record<string, string>>('select id from app_workspace_roles where workspace_id=$1 and key=$2', [workspace, 'admin'])).rows[0]!)[0];
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${PEOPLE.owner}',false);`);
  try {
    await db.query('select public.app_access_save($1,$2,$3)', [workspace, 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [role] })]);
  } finally {
    await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
  }
  await db.query(`INSERT INTO public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider)
    VALUES ('app_cloud_a','+15551945085','sales','أ','A',false,false,'meta_cloud'),('app_cloud_b','+15551945086','sales','ب','B',false,false,'meta_cloud')`);
  await db.query(`INSERT INTO public.app_whatsapp_cloud_lines(id,session_name,phone_number_id,waba_id)
    VALUES ($1,'app_cloud_a','1417581324770534',$3),($2,'app_cloud_b','1417581324770535',$3)`, [OFFICIAL_LINE_ID_A, OFFICIAL_LINE_ID_B, SIGNUP_WABA]);
}
