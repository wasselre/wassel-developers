/**
 * Local preview of the Level Zero board (phase 5): the real Sales, workspace
 * and Level Zero migrations run in an in-browser PGlite database with
 * synthetic people, calls and WhatsApp messages from yesterday, so the board,
 * the drill-ins, the quality review form, readiness and the switches talk to
 * the actual RPCs. Nothing leaves the browser; nothing is sent.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { PGlite } from '@electric-sql/pglite';
import { useAppStore } from '@/stores/appStore';
import { installLevelZeroPreviewRpc } from '@/lib/levelZero/report';
import { zonedDate } from '@/lib/levelZero/report';
import LevelZeroBoard from '@/pages/Sales/LevelZeroBoard';
import QualityCorrections from '@/pages/Sales/components/QualityCorrections';
import migration from '../../supabase/migrations/20261008120000_alkhoyool_workspaces_access.sql?raw';
import coverageMigration from '../../supabase/migrations/20261010005256_alkhoyool_level_zero_coverage.sql?raw';
import salesModel from '../../supabase/migrations/20261005211355_alkhoyool_sales_operating_model.sql?raw';
import salesStages from '../../supabase/migrations/20261007101311_alkhoyool_sales_process_stages.sql?raw';
import waStructure from '../../supabase/migrations/20261006084359_alkhoyool_whatsapp_connection_structure.sql?raw';
import mcMirror from '../../supabase/migrations/20261007145622_alkhoyool_manychat_read_mirror.sql?raw';
import mcLinks from '../../supabase/migrations/20261007154008_alkhoyool_manychat_client_links.sql?raw';
import mcReplies from '../../supabase/migrations/20261007160012_alkhoyool_manychat_replies.sql?raw';
import mcInbox from '../../supabase/migrations/20261007165234_alkhoyool_manychat_inbox.sql?raw';
import mcAutoLinks from '../../supabase/migrations/20261007172251_alkhoyool_manychat_automatic_links.sql?raw';
import mcPreviews from '../../supabase/migrations/20261008064741_alkhoyool_manychat_inbox_previews.sql?raw';
import mcCollector from '../../supabase/migrations/20261008101611_alkhoyool_manychat_cloud_collector.sql?raw';
import mcNotifications from '../../supabase/migrations/20261008120148_alkhoyool_manychat_notifications.sql?raw';
import salesAccess from '../../supabase/migrations/20261008150000_alkhoyool_sales_inventory_access.sql?raw';
import retireLegacy from '../../supabase/migrations/20261008160000_alkhoyool_retire_legacy_access.sql?raw';
import responseMigration from '../../supabase/migrations/20261010011140_alkhoyool_level_zero_response.sql?raw';
import nextActionMigration from '../../supabase/migrations/20261010014300_alkhoyool_level_zero_next_action.sql?raw';
import journeyMigration from '../../supabase/migrations/20261010023419_alkhoyool_level_zero_journey.sql?raw';
import monitoringMigration from '../../supabase/migrations/20261010033907_alkhoyool_level_zero_monitoring.sql?raw';
import cleanupMigration from '../../supabase/migrations/20261010200000_alkhoyool_sales_remove_offers_and_payment_followup.sql?raw';
import rulesMigration from '../../supabase/migrations/20261010200100_alkhoyool_sales_schedules_service_rules.sql?raw';
import dutyMigration from '../../supabase/migrations/20261010200200_alkhoyool_sales_duty_roster.sql?raw';
import wasmUrl from '../../node_modules/@electric-sql/pglite/dist/pglite.wasm?url';
import dataUrl from '../../node_modules/@electric-sql/pglite/dist/pglite.data?url';
import '@/index.css';
import '@/lib/i18n';
import '@/pages/Sales/sales.css';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEOPLE: Array<[number, string, string, boolean]> = [
  [1, 'Owner · sample', 'المالك · نموذج', true], [2, 'Mona (manager) · sample', 'منى (مديرة) · نموذج', false], [3, 'Fahad · sample', 'فهد · نموذج', false],
  [5, 'Saad (customer service) · sample', 'سعد (خدمة العملاء) · نموذج', false], [6, 'Hind · sample', 'هند · نموذج', false],
];
const TZ = 'Asia/Riyadh';
// Yesterday and today in Riyadh (UTC+3, no daylight saving).
const today = zonedDate(new Date(), TZ);
const day = (offset: number) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400_000).toISOString().slice(0, 10);
const at = (offset: number, hhmm: string) => new Date(`${day(offset)}T${hhmm}:00+03:00`).toISOString();

let db: PGlite;
async function boot() {
  const [wasmModule, fsBundle] = await Promise.all([WebAssembly.compileStreaming(fetch(wasmUrl)), fetch(dataUrl).then((r) => r.blob())]);
  db = new PGlite({ wasmModule, fsBundle });
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
    GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
    CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
      auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles, preferred_language text);
    CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
    CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, schema jsonb NOT NULL DEFAULT '{"sections":[]}', is_hardcoded boolean DEFAULT false);
    CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by_user_id uuid, version int DEFAULT 1);
    ALTER TABLE records ENABLE ROW LEVEL SECURITY; ALTER TABLE models ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON records, models, users, profiles TO authenticated;
    CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
      SELECT CASE WHEN d = '' THEN NULL WHEN d ~ '^966' THEN d WHEN d ~ '^0' THEN '966' || substring(d from 2) WHEN length(d) = 9 THEN '966' || d ELSE d END
      FROM (SELECT regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') AS d) y $$;
    CREATE TABLE public.workflows(trigger_model_id uuid, is_active boolean); CREATE TABLE public.workflow_capture_models(model_id uuid, enabled boolean);
    CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, workspace text NOT NULL DEFAULT 'marketing',
      kind text NOT NULL, title_ar text NOT NULL, title_en text, body_ar text, body_en text, url text, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), dedupe_key text);
    CREATE UNIQUE INDEX notifications_dedupe_idx ON public.notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TABLE public.system_alerts(id bigserial PRIMARY KEY, kind text NOT NULL, severity text NOT NULL DEFAULT 'warning', detail jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz);
    CREATE TABLE public.call_logs(id uuid PRIMARY KEY, workspace_id uuid, channel_id uuid NOT NULL, direction text NOT NULL, status text NOT NULL, caller_number text,
      callee_number text, contact_phone text, contact_id uuid, agent_user_id uuid, agent_name text, ai_agent_id uuid, pickup_time timestamptz, hangup_time timestamptz,
      duration_seconds integer, recording_url text, summary text, sentiment text, transcription jsonb, evaluation_criteria_result jsonb, raw_event jsonb NOT NULL DEFAULT '{}',
      creation_time timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), dtmf_digit text, dtmf_label text,
      provider text NOT NULL DEFAULT 'hatif');
    CREATE TABLE public.push_outbox(id bigserial PRIMARY KEY, user_id uuid, kind text, title text, body text, url text, tag text, dedupe_key text);
    CREATE TABLE public.push_builtin_settings(id int PRIMARY KEY CHECK (id = 1), whatsapp_inbound_enabled boolean DEFAULT false);
    INSERT INTO profiles VALUES ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', true), ('${id(100)}', false);`);
  for (const [n, en, ar, owner] of PEOPLE) {
    await db.query('insert into users values($1,$2,$3,$4,$1,true,$5)', [id(n), ar, en, `person${n}@example.invalid`, owner ? 'ed8349bc-e083-46cb-9bcb-34727fb7fb78' : id(100)]);
  }
  await db.exec(salesModel);
  await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('financing'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects'),('units');
    INSERT INTO models(name, schema) VALUES ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
      ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[]},{"id":"type","name":"followup_type","options":[]}]}]}')`);
  for (const sql of [waStructure, salesStages, mcMirror, mcLinks, mcReplies, mcInbox, mcAutoLinks, mcPreviews, mcCollector, migration, mcNotifications, salesAccess, retireLegacy,
    coverageMigration, responseMigration, nextActionMigration, journeyMigration]) await db.exec(sql);
  // The inventory/reservation functions phase 5 widens (Projects & Inventory is not part of this preview).
  await db.exec(`CREATE FUNCTION alkhoyool_private.reservation_document(p_request uuid,p_unit uuid,p_payload jsonb,p_template jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$ BEGIN IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage')) THEN RETURN NULL; END IF; RETURN NULL; END $f$;
    CREATE FUNCTION alkhoyool_private.inventory_attach_document(p_document uuid,p_file uuid) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage')) THEN RETURN; END IF; END $f$;
    CREATE TABLE IF NOT EXISTS public.alkhoyool_inventory_documents(id uuid PRIMARY KEY, snapshot jsonb, transaction_id uuid);
    CREATE TABLE IF NOT EXISTS public.alkhoyool_inventory_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid, transaction_id uuid, action text, before_status text, after_status text, actor_id uuid, details jsonb);`);
  await db.exec(monitoringMigration);
  await db.exec(cleanupMigration);
  await db.exec(rulesMigration);
  await db.exec(dutyMigration);
  // Rule 4 measures ad leads and broadcast replies: a ManyChat tag marks ad leads here.
  await db.exec(`UPDATE alk_service_rules SET lead_markers = jsonb_set(lead_markers, '{ad}', '[{"kind":"tag","value":"Ad lead","event_type":"tag_added","field":""}]') WHERE what = 'new_lead_first_call'`);

  const call = async (sql: string, args: unknown[] = []) => Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0];
  const as = (n: number) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${id(n)}',false);`);
  const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
  const sl = await call(`select id from alk_workspaces where kind='sales'`) as string;
  const sRole = async (key: string) => call(`select id from alk_workspace_roles where workspace_id=$1 and key=$2`, [sl, key]);
  await as(1);
  for (const [n, key] of [[5, 'customer_service'], [6, 'agent'], [3, 'agent'], [2, 'manager']] as const) {
    await call('select public.alk_access_save($1,$2,$3)', [sl, 'member_save', JSON.stringify({ user_id: id(n), role_ids: [await sRole(key)] })]);
  }
  const cov = await call('select public.alk_coverage_workspace($1)', [sl]) as { settings: Record<string, unknown> };
  // Working schedules: the roles' default weeks staff customer service (5) and
  // the evenings (6 and 3); 3 is off, the manager backs up both.
  const always = { days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00' };
  await call('select public.alk_coverage_save($1,$2,$3)', [sl, 'member_schedule_save', JSON.stringify({ user_id: id(3), mode: 'off', ...always })]);
  await call('select public.alk_coverage_save($1,$2,$3)', [sl, 'member_schedule_save', JSON.stringify({ user_id: id(2), role_id: await sRole('customer_service'), level: 'backup', days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00' })]);
  await call('select public.alk_coverage_save($1,$2,$3)', [sl, 'member_schedule_save', JSON.stringify({ user_id: id(2), role_id: await sRole('agent'), level: 'backup', ...always, start_time: '16:00', end_time: '22:00' })]);
  // Reviews are generated today in the preview (the default day is Thursday).
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  await call('select public.alk_coverage_save($1,$2,$3)', [sl, 'ops_settings_save', JSON.stringify({ ...cov.settings, quality: { enabled: true, calls_per_week: 3, conversations_per_week: 3, roles: ['customer_service', 'agent'], weekday } })]);
  await reset();
  await db.query(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', $2::text)) where id=$1`, [sl, at(-3, '00:00')]);

  // Synthetic contacts yesterday: calls, WhatsApp threads and new leads.
  const clientsModel = await call(`select id from models where name='clients'`) as string;
  const client = async (phone: string, name: string) => call(`insert into records(model_id,data,created_at) values($1,$2,now() - interval '60 days') returning id`,
    [clientsModel, JSON.stringify({ client_name: name, phone_number: phone, initial_action: 'none', client_owner: id(6) })]);
  for (const [phone, name] of [['0501100002', 'Rakan · sample'], ['0501100003', 'Sultan · sample'], ['0501100004', 'Lina · sample'], ['0501200001', 'Ruba · sample'],
    ['0501200002', 'Majed · sample'], ['0501200003', 'Dana · sample'], ['0501200004', 'Turki · sample']] as Array<[string, string]>) await client(phone, name);
  let seq = 0;
  const callLog = async (phone: string, status: string, hhmm: string, agent: number | null, direction = 'inbound') => db.query(`insert into call_logs(id,channel_id,direction,status,caller_number,callee_number,contact_phone,agent_user_id,agent_name,pickup_time,creation_time,provider,duration_seconds,summary)
    values(gen_random_uuid(),$1,$2,$3,$4,$5,$12,$6,$7,$8,$9,'maqsam',$10,$11)`, [id(900), direction, status, direction === 'outbound' ? '0110000000' : phone, direction === 'outbound' ? phone : '0110000000',
    agent ? id(agent) : null, agent ? PEOPLE.find((p) => p[0] === agent)![1] : null, agent ? at(-1, hhmm) : null, at(-1, hhmm), agent ? 180 : null,
    agent ? 'Synthetic call: the customer asked about prices and the next visit.' : null, phone]);
  await callLog('0501100001', 'completed', '09:00', 5);
  await callLog('0501100002', 'completed', '09:30', null);
  await callLog('0501100003', 'no_answer', '10:00', null);
  await callLog('0501100003', 'completed', '10:10', 5, 'outbound');
  await callLog('0501100004', 'abandoned', '11:00', null);
  await callLog('0501100005', 'completed', '23:30', 6);
  const mc = async (contact: string, phone: string) => db.query(`insert into alkhoyool_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id,profile) values('1569714',$1,'Synthetic',$2,$3,$4) on conflict do nothing`,
    [contact, phone, phone.replace(/^0/, '966'), JSON.stringify(contact === '903' ? { tags: [{ name: 'Ad lead' }] } : {})]);
  const item = async (contact: string, direction: 'in' | 'out', hhmm: string, text: string) => { seq += 1; await db.query(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,$4,$5,$6,$7,$8)`, [contact, 'k' + seq, 'e' + seq, direction, seq, at(-1, hhmm), text,
    JSON.stringify(direction === 'out' ? { kind: 'text', text, bot: false, senderSource: { user_id: '77' }, authorLabel: 'Saad' } : { kind: 'text', text })]); };
  for (const [c, p] of [['900', '0501200001'], ['901', '0501200002'], ['902', '0501200003'], ['903', '0501300001'], ['904', '0501300003'], ['905', '0501200004']] as Array<[string, string]>) await mc(c, p);
  await item('900', 'in', '10:00', 'Is the three-bedroom flat still available?'); await item('900', 'in', '10:02', 'And the price?'); await item('900', 'out', '10:06', 'Yes, it is available. The price is 1.2 million.');
  await item('901', 'in', '11:00', 'Can I visit tomorrow?'); await item('901', 'out', '11:03', 'Of course, 5 pm works.');
  await item('902', 'in', '12:00', 'Please call me back.');
  await item('903', 'in', '13:00', 'I saw your advert.'); await item('903', 'out', '13:04', 'Welcome! Which project interests you?');
  await item('904', 'in', '14:00', 'Hello');
  await item('905', 'in', '06:00', 'Good morning'); await item('905', 'out', '08:03', 'Good morning, how can we help?');
  // Capture history: on three days ago, off for a while two days ago, on again since yesterday.
  await db.query(`delete from alk_capture_log where workspace_id=$1`, [sl]);
  await db.query(`insert into alk_capture_log(workspace_id,enabled,at) values ($1,true,$2),($1,false,$3),($1,true,$4)`, [sl, at(-3, '00:00'), at(-2, '00:00'), at(-1, '00:00')]);
  await db.query(`insert into alk_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,dedupe_key,created_at) values($1,'outside_hours_ack','whatsapp','manychat:1569714','966501200004','outside_hours_ack','preview:held',$2)`, [sl, at(-1, '06:00')]);
  // The tick (service role): escalations are logged (log_only), reviews generated for today.
  await db.exec('SET ROLE service_role');
  await call('select public.alk_ops_tick($1)', [at(-1, '12:06')]);
  // After today's first opening, so the weekly quality sample is generated.
  await call('select public.alk_ops_tick($1)', [new Date(Math.max(Date.now(), Date.parse(at(0, '08:30')))).toISOString()]);
  await reset();

  installLevelZeroPreviewRpc(async (name, args) => {
    const fns: Record<string, () => Promise<unknown>> = {
      alk_level_zero_report: () => call('select public.alk_level_zero_report($1,$2)', [args.p_from, args.p_to]),
      alk_level_zero_readiness: () => call('select public.alk_level_zero_readiness()'),
      alk_level_zero_switches_save: () => call('select public.alk_level_zero_switches_save($1)', [JSON.stringify(args.p_switches)]),
      alk_quality_queue: () => call('select public.alk_quality_queue($1)', [args.p_task ?? null]),
      alk_quality_review_save: () => call('select public.alk_quality_review_save($1,$2,$3,$4)', [args.p_assignment, JSON.stringify(args.p_scores), args.p_corrections, null]),
      alk_quality_my_reviews: () => call('select public.alk_quality_my_reviews()'),
      alk_quality_review_acknowledge: () => call('select public.alk_quality_review_acknowledge($1)', [args.p_review]),
    };
    if (!fns[name]) throw new Error('Synthetic preview: ' + name + ' is not available');
    return fns[name]!();
  });
  await as(2);
}

function Preview() {
  const language = useAppStore((s) => s.language);
  const isAr = language === 'ar';
  const [viewer, setViewer] = React.useState(2);
  const [key, setKey] = React.useState(0);
  React.useEffect(() => { document.documentElement.dir = isAr ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [language, isAr]);
  const switchTo = async (n: number) => { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${id(n)}',false);`); setViewer(n); setKey((k) => k + 1); };
  return (
    <>
      <div style={{ padding: '8px 16px', background: '#4c3c70', color: 'white', fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
        <span>LOCAL PREVIEW · SYNTHETIC DATA · IN-BROWSER DATABASE · NOTHING IS SENT</span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {[[2, 'Manager', 'المديرة'], [5, 'Customer service', 'خدمة العملاء'], [6, 'Agent', 'مندوبة']].map(([n, en, ar]) => (
            <button key={n} onClick={() => void switchTo(n as number)} style={{ textDecoration: viewer === n ? 'underline' : 'none' }}>{isAr ? ar : en}</button>
          ))}
          <button onClick={() => useAppStore.setState((s) => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button>
        </span>
      </div>
      <HashRouter>
        <div className="alk-sales" dir={isAr ? 'rtl' : 'ltr'} key={key}>
          <QualityCorrections isAr={isAr} />
          <LevelZeroBoard isAr={isAr} timeZone={TZ} />
        </div>
      </HashRouter>
    </>
  );
}

useAppStore.setState({ initialized: true, currentUserId: id(2), language: 'en' });
void boot().then(() => createRoot(document.getElementById('root')!).render(<Preview />))
  .catch((e) => { document.getElementById('root')!.textContent = 'Preview failed: ' + String(e); });
