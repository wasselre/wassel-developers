/**
 * Sales workspace («المبيعات») seed: clients driven through the app's own sales engine.
 *
 * Every write goes through the app's own functions as "Review · Sales manager", a Sales member
 * who holds every Sales permission, the way the browser writes for that person:
 *   - public.record_save for clients, follow-up results, appointments, visits, call log rows,
 *     client options, WhatsApp message templates and contacts. For Sales models it runs
 *     app_private.sales_save, so server-owned fields, stage rules and scopes apply. (As the
 *     system owner record_save skips sales_save entirely, and the system owner is not a Sales
 *     member, which is why these parts switch to the manager.)
 * Stages and statuses are never written: they follow from recorded outcomes, appointments and
 * visits through the engine (sales_guard / sales_effects), as in the app.
 *
 * Deals (owner decisions 2026-11-26): price offers and reservation requests go through
 * public.app_inventory_action as the Projects & Inventory panel and the client's reservations panel
 * do, on this run's inventory units (rows carrying the run's marker) or, without them, on existing
 * open units. Signed forms and payment evidence link existing TEST files by id (no upload). Issuing
 * an offer writes the app's frozen offer document (app_inventory_documents, no file: the browser
 * would render its PDF afterwards and this seed does not). Offers, reservations, their documents
 * and events are permanent: the app never deletes them (zz_app_inventory_guard,
 * app_inventory_document_guard), so remove leaves them, with the clients they belong to and those
 * clients' records, and count reports them under kept_*.
 * Confirmed reservations and the later stages (حجز, تمويل, الإفراغ, مغلق ناجح, collections) run only
 * while Sales settings → Reservation form has the company signatory and signature (confirming signs
 * for the company through reservation_company_sign); without them those requests wait unconfirmed.
 *
 * Phones: fiction numbers only, stored as "+" || seed_phone(i). The app's normalizePhone turns a
 * bare 447700900xxx into +966447700900xxx; with the "+" it and ksa_phone_canon keep the number.
 * Clients take the next free UK number from 0..849 (TEST's sample clients already hold +1 202 555 01xx,
 * and clients kept by earlier runs keep theirs), contacts 850..999.
 *
 * Marker: clients carry it in preference_notes and their first note; contacts in their notes;
 * templates in their name; call rows in call_id. Every
 * other row is found through its client. Each part ends with a check that the transaction wrote
 * nothing to an outbound or AI queue and edited no record outside this run.
 */
import { switchActor, text } from './sql.mjs';

const ACTOR = 'Review · Sales manager';
/** Records a refund's payout: the two-person rule wants somebody other than its approver. */
const PAYER = 'Review · System owner';
const PHONE_BASE = 0;
const CONTACT_PHONE = 850;
const CLIENT_PHONE_LAST = 849;
const CLIENTS_PER_PART = 60;
const EXTRAS_PER_PART = 100;

const UUID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const markAr = (tag) => `(بيانات تجريبية ${tag})`;
const like = (tag) => text(`%${markAr(tag)}%`);

/** Each scenario ends a client in a different stage, status or task state. */
const SCENARIOS = [
  ['new_open', 8], ['new_none', 3], ['retired', 2],
  ['interested', 10], ['recontact', 12], ['no_message', 3],
  ['not_interested', 6], ['wants_rent', 3],
  ['appt_upcoming', 9], ['appt_confirmed', 4], ['appt_rescheduled', 3], ['appt_no_show', 5], ['appt_cancelled', 3],
  ['visited', 12], ['visited_interested', 5], ['visited_recontact', 5], ['visited_lost', 4], ['walk_in', 3],
  ['went_silent', 3], ['deal', 22],
];

const COVERAGE = ['deal', 'appt_upcoming', 'visited', 'deal', 'recontact', 'appt_no_show', 'interested', 'not_interested', 'appt_cancelled',
  'appt_confirmed', 'walk_in', 'visited_lost', 'appt_rescheduled', 'new_open', 'retired', 'wants_rent', 'no_message', 'new_none',
  'visited_interested', 'visited_recontact', 'went_silent'];

/** Sales record types that hang off a client (client_id, or client_link for calls and chats) and can be deleted. */
const CHILD_MODELS = ['followups', 'appointments', 'visits', 'financing', 'ownership_transfer', 'client_property_options', 'phone_calls', 'chats'];

/** Session-only helpers (security invoker, created by the acting role). */
function helpers(tag, engine = false) {
  const base = `CREATE OR REPLACE FUNCTION pg_temp.sales_mid(n text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT id FROM public.models WHERE name = n $f$;
CREATE OR REPLACE FUNCTION pg_temp.sales_me() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.sales_ref(v jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE jsonb_typeof(v) WHEN 'array' THEN v->>0 WHEN 'string' THEN v#>>'{}' END $f$;
CREATE OR REPLACE FUNCTION pg_temp.sales_utc(t timestamptz) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $f$;
-- A new record through record_save, as the browser's saveRecord does (expected version null).
CREATE OR REPLACE FUNCTION pg_temp.sales_new(p_model text, p_data jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  PERFORM public.record_save(pg_temp.sales_mid(p_model), v_id, p_data, NULL, NULL);
  RETURN v_id;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.sales_ever() RETURNS TABLE (id uuid) LANGUAGE sql STABLE AS $f$ ${runClientsEver(tag)} $f$;
CREATE OR REPLACE FUNCTION pg_temp.sales_tx() RETURNS TABLE (id uuid, name text, client text, unit text) LANGUAGE sql STABLE AS $f$ ${runTx(tag, 'SELECT id FROM pg_temp.sales_ever()')} $f$;
CREATE OR REPLACE FUNCTION pg_temp.sales_run() RETURNS TABLE (id uuid, name text) LANGUAGE sql STABLE AS $f$ ${runRecords(tag, 'all', 'SELECT id FROM pg_temp.sales_ever()', 'SELECT * FROM pg_temp.sales_tx()')} $f$;`;
  if (!engine) return base;
  return `${base}
CREATE OR REPLACE FUNCTION pg_temp.sales_iso(t timestamptz) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT to_char(t AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' $f$;
-- An edit: the stored row with the change on top, saved with the version it was read at.
CREATE OR REPLACE FUNCTION pg_temp.sales_patch(p_id uuid, p_patch jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT x.model_id, x.data, x.version INTO r FROM public.records x WHERE x.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'seed-test sales: record % is not visible to the acting account', p_id; END IF;
  PERFORM public.record_save(r.model_id, p_id, r.data || p_patch, NULL, r.version);
  RETURN p_id;
END $f$;
-- The client's newest open task of a type (or of any type).
CREATE OR REPLACE FUNCTION pg_temp.sales_open(p_client uuid, p_type text DEFAULT NULL) RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT f.id FROM public.records f WHERE f.model_id = pg_temp.sales_mid('followups')
    AND pg_temp.sales_ref(f.data->'client_id') = p_client::text
    AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
    AND (p_type IS NULL OR pg_temp.sales_ref(f.data->'followup_type') = p_type)
  ORDER BY f.created_at DESC, f.id LIMIT 1 $f$;
-- Records a task's result as completeFollowUp does; returns the next task the engine made from it.
CREATE OR REPLACE FUNCTION pg_temp.sales_done(p_task uuid, p_result text, p_at timestamptz, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r record; c jsonb; v_next uuid;
BEGIN
  IF p_task IS NULL THEN RETURN NULL; END IF;
  SELECT x.data, x.version INTO r FROM public.records x WHERE x.id = p_task;
  IF NOT FOUND THEN RAISE EXCEPTION 'seed-test sales: task % is not visible', p_task; END IF;
  SELECT x.data INTO c FROM public.records x WHERE x.id = pg_temp.sales_ref(r.data->'client_id')::uuid;
  PERFORM public.record_save(pg_temp.sales_mid('followups'), p_task, r.data || jsonb_build_object(
    'call_result', p_result, 'actual_datetime', p_at, 'followup_status', 'completed', 'whatsapp_state', NULL,
    'completed_by_user', pg_temp.sales_me(), 'source_stage_snapshot', c->>'client_stage', 'source_status_snapshot', c->>'client_status') || p_extra, NULL, r.version);
  SELECT f.id INTO v_next FROM public.records f WHERE f.model_id = pg_temp.sales_mid('followups') AND f.data->>'previous_followup_id' = p_task::text
    AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled') ORDER BY f.created_at DESC LIMIT 1;
  RETURN v_next;
END $f$;
-- Books a visit appointment from a task (QuickAppointmentModal: source_followup_id completes the task).
CREATE OR REPLACE FUNCTION pg_temp.sales_book(p_client uuid, p_task uuid, p_at timestamptz, p_project uuid, p_rep uuid) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE c jsonb;
BEGIN
  SELECT x.data INTO c FROM public.records x WHERE x.id = p_client;
  RETURN pg_temp.sales_new('appointments', jsonb_strip_nulls(jsonb_build_object('client_id', p_client, 'client_name', c->>'client_name',
    'phone_number', c->>'phone_number', 'appointment_date', pg_temp.sales_iso(p_at), 'project_id', p_project, 'units', '[]'::jsonb,
    'sales_rep', p_rep, 'appointment_status', 'scheduled', 'notes', pg_temp.seed_note_ar('موعد زيارة'), 'source_followup_id', p_task)));
END $f$;
-- Records a visit (QuickVisitModal); with an appointment, the visit completes it.
CREATE OR REPLACE FUNCTION pg_temp.sales_visit(p_client uuid, p_appt uuid, p_at timestamptz, p_project uuid, p_rep uuid, p_result text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE c jsonb;
BEGIN
  SELECT x.data INTO c FROM public.records x WHERE x.id = p_client;
  RETURN pg_temp.sales_new('visits', jsonb_strip_nulls(jsonb_build_object('client_id', p_client, 'name', c->>'client_name', 'phone', c->>'phone_number',
    'scheduled_datetime', pg_temp.sales_iso(p_at), 'project_id', p_project, 'units', '[]'::jsonb, 'sales_representative', p_rep,
    'appointment_id', p_appt, 'visit_result', p_result,
    'visit_notes', jsonb_build_array(jsonb_build_object('text', pg_temp.seed_note_ar((pg_temp.seed_pool('note'))->>'ar'), 'user_id', pg_temp.sales_me(), 'created_at', now())))));
END $f$;`;
}

/** This run's clients (marker in preference_notes). */
function runClients(tag) {
  return `SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'clients' AND r.data->>'preference_notes' LIKE ${like(tag)}`;
}

/** This run's clients, also those only their history still names (a client's first history row holds the marker). */
function runClientsEver(tag) {
  return `${runClients(tag)}
   UNION SELECT h.record_id FROM public.app_record_history h WHERE h.model_name = 'clients' AND h.after->>'preference_notes' LIKE ${like(tag)}`;
}

/** Offers and reservation requests of this run (marker in notes) or of its clients: permanent. */
function runTx(tag, ever = runClientsEver(tag)) {
  return `SELECT r.id, m.name, coalesce(r.data->'client_id'->>0, r.data->>'client_id', '') AS client, coalesce(r.data->'unit_id'->>0, r.data->>'unit_id') AS unit
   FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name IN ('offer_prices', 'reservations') AND (r.data->>'notes' LIKE ${like(tag)}
     OR coalesce(r.data->'client_id'->>0, r.data->>'client_id') IN (SELECT id::text FROM (${ever}) x))`;
}

/**
 * Records of this run. scope 'all': everything (clients, their Sales records, offers and
 * reservations, tagged contacts, templates and calls); 'kept': clients an offer or reservation
 * belongs to, with their records; 'removable': everything else, which remove deletes.
 */
function runRecords(tag, scope = 'all', everSql = runClientsEver(tag), txSql = runTx(tag, everSql)) {
  const ever = `SELECT id::text AS id FROM (${everSql}) x`;
  const kept = `SELECT client FROM (${txSql}) t`;
  const c = scope === 'all' ? ever : `${ever} WHERE id::text ${scope === 'kept' ? 'IN' : 'NOT IN'} (${kept})`;
  return `WITH c AS (${c})
  SELECT r.id, m.name FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE (m.name = 'clients' AND r.id::text IN (SELECT id FROM c))
      OR (m.name IN (${CHILD_MODELS.map(text).join(', ')}) AND (coalesce(r.data->'client_id'->>0, r.data->>'client_id') IN (SELECT id FROM c)
        OR coalesce(r.data->'client_link'->>0, r.data->>'client_link') IN (SELECT id FROM c)))${scope === 'kept' ? '' : `
      OR (m.name IN ('contacts', 'chat_templates') AND r.data::text LIKE ${like(tag)})
      OR (m.name = 'phone_calls' AND r.data::text LIKE ${text(`%"${tag}-call-%`)}
        AND coalesce(r.data->'client_link'->>0, r.data->>'client_link', '') NOT IN (${kept}))`}${scope === 'all' ? `
      OR r.id IN (SELECT id FROM (${txSql}) t)` : ''}`;
}

/** History rows of the removable rows: theirs, their clients', or Sales history holding the marker that no kept row owns. */
function runHistory(tag, rr, c, keep) {
  return `SELECT h.id FROM public.app_record_history h WHERE h.record_id IN (SELECT id FROM ${rr}) OR h.client_id IN (SELECT id FROM ${c})
     OR (h.model_name IN ('clients', 'followups', 'appointments', 'visits', 'phone_calls')
       AND (h.after::text LIKE ${like(tag)} OR h.after::text LIKE ${text(`%"${tag}-call-%`)})
       AND h.record_id NOT IN (SELECT id FROM ${keep}) AND coalesce(h.client_id, h.record_id) NOT IN (SELECT id FROM ${keep}))`;
}

/**
 * Reference data, read by the connection's role (lookup only) before acting as the Sales manager:
 * projects carrying this run's marker (from the inventory module) when there are any, else TEST's
 * existing projects; for the deals part also open units (this run's first, else existing ones) and
 * the existing TEST files a signed form or payment evidence may link to.
 */
function pools(tag, deals = false) {
  const tagged = text(`%${tag})%`); // inventory markers end in «<tag>)»; a bare tag would also match longer run ids
  const projects = `RESET ROLE;
CREATE TEMP TABLE IF NOT EXISTS sales_projects (id uuid, name text) ON COMMIT DROP;
TRUNCATE sales_projects;
INSERT INTO sales_projects
  SELECT r.id, coalesce(nullif(r.data->>'project_name', ''), r.data->>'project_name_en', 'مشروع') FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'all_projects' AND (r.data::text LIKE ${tagged}
     OR NOT EXISTS (SELECT 1 FROM public.records r2 JOIN public.models m2 ON m2.id = r2.model_id WHERE m2.name = 'all_projects' AND r2.data::text LIKE ${tagged}));
GRANT SELECT ON sales_projects TO authenticated;`;
  if (!deals) return `${projects}\nSET LOCAL ROLE authenticated;`;
  return `${projects}
CREATE TEMP TABLE IF NOT EXISTS sales_units (id uuid, project uuid, price numeric, tagged boolean) ON COMMIT DROP;
TRUNCATE sales_units;
-- Open for sale, with a list price; never a unit where acting would expire someone else's overdue request.
INSERT INTO sales_units
  SELECT u.id, pj.id, (u.data->>'total_price')::numeric, u.data::text LIKE ${tagged}
  FROM public.records u JOIN public.models m ON m.id = u.model_id AND m.name = 'units'
  JOIN public.records pj ON pj.id::text = coalesce(u.data->'project_id'->>0, u.data->>'project_id')
   WHERE coalesce((u.data->>'total_price')::numeric, 0) > 0 AND u.data->>'unit_status' IN ('available', 'under_offer', 'requested_reservation')
     AND coalesce(u.data->>'management_hold', 'false') <> 'true'
     AND NOT EXISTS (SELECT 1 FROM public.records t JOIN public.models tm ON tm.id = t.model_id AND tm.name = 'reservations'
       WHERE coalesce(t.data->'unit_id'->>0, t.data->>'unit_id') = u.id::text AND t.data->>'reservation_status' IN ('draft', 'confirmed')
         AND (t.data->>'expires_at')::timestamptz <= now() + interval '1 hour');
CREATE TEMP TABLE IF NOT EXISTS sales_files (id uuid, signed boolean) ON COMMIT DROP;
TRUNCATE sales_files;
INSERT INTO sales_files SELECT f.id, f.id = 'e3af7730-dcf2-44b2-bb54-1b38741fffdf' FROM public.files f
   WHERE f.id IN ('e3af7730-dcf2-44b2-bb54-1b38741fffdf', '10ab72b1-bb59-4ce7-b842-ace4680158c6', '0304d5cf-b6b8-434c-9d43-ed8075185f23',
     '452c3e07-cdd4-45f3-b136-7f4e4d354d6a', 'ec2a3b0c-fe64-4e0e-ab21-dd2a016655f1') AND f.mime_type = 'application/pdf' AND f.status = 'active';
-- Confirming signs for the company from Sales settings → Reservation form (reservation_company_sign).
CREATE TEMP TABLE IF NOT EXISTS sales_gate (ready boolean) ON COMMIT DROP;
TRUNCATE sales_gate;
INSERT INTO sales_gate SELECT nullif((x.f).form->>'signature_image', '') IS NOT NULL AND nullif(btrim((x.f).form->'signatory'->>'name'), '') IS NOT NULL
  FROM (SELECT app_private.reservation_form() AS f) x;
GRANT SELECT ON sales_units, sales_files, sales_gate TO authenticated;
SET LOCAL ROLE authenticated;`;
}

/**
 * The end of every part: nothing may have been written to an outbound or AI queue (push, WhatsApp,
 * e-mail, webhooks, AI suggestions, transcription, translation, workflow and file AI jobs), and no
 * record outside this run may have been written, except the units its offers and reservations
 * are on and those units' projects (their status and totals follow the deal, as in the app).
 */
function finalGuard(tag) {
  return `RESET ROLE;
DO $sales_check$
DECLARE bad text; foreign_rows int; held text;
BEGIN
  SELECT string_agg(schemaname || '.' || relname || '=' || n_tup_ins, ', ') INTO bad FROM pg_stat_xact_user_tables
   WHERE n_tup_ins > 0 AND (relname ~ '(outbox|deliver|webhook|_jobs$|transcription|capture_queue|suggestion|http_request|translation_units)');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'seed-test sales: outbound or AI queue rows were written: %', bad; END IF;
  SELECT count(*) INTO foreign_rows FROM public.records r
   WHERE (r.updated_at = now() OR r.created_at = now()) AND r.data::text !~ ${text(`${tag}[-):@.]`)}
     AND r.id NOT IN (SELECT id FROM pg_temp.sales_run())
     AND r.id::text NOT IN (SELECT t.unit FROM pg_temp.sales_tx() t WHERE t.unit IS NOT NULL)
     AND r.id::text NOT IN (SELECT coalesce(u.data->'project_id'->>0, u.data->>'project_id', '') FROM public.records u
       WHERE u.id::text IN (SELECT t.unit FROM pg_temp.sales_tx() t WHERE t.unit IS NOT NULL));
  IF foreign_rows > 0 THEN RAISE EXCEPTION 'seed-test sales: % record(s) outside this run were written', foreign_rows; END IF;
  -- Fake work only for Review accounts. The engine routes some tasks itself, and a signed-in account cannot
  -- reassign a routed task (sales_guard: allocation is server-owned; the only manager path re-routes
  -- unassigned tasks), so the part stops instead.
  SELECT string_agg(x.name || ' ' || x.id || ' → ' || u.name_en, ', ') INTO held FROM pg_temp.sales_run() x JOIN public.records r ON r.id = x.id
    JOIN public.users u ON u.id::text = pg_temp.sales_ref(r.data->(CASE x.name WHEN 'clients' THEN 'client_owner' WHEN 'visits' THEN 'sales_representative' ELSE 'sales_rep' END))
   WHERE x.name IN ('clients', 'followups', 'appointments', 'visits', 'offer_prices', 'reservations') AND u.name_en NOT LIKE 'Review · %';
  IF held IS NOT NULL THEN RAISE EXCEPTION 'seed-test sales: run work is held by someone who is not a Review account: %', left(held, 800); END IF;
END
$sales_check$;`;
}

/**
 * Offers and reservation requests for clients who visited and want a unit (visit result
 * "reserved", after-visit call still open), through app_inventory_action. The steps rotate so
 * every status appears at any volume. The deal_* steps prepare a request the way it is confirmed
 * (sent, signed form and payment evidence linked) and, only once Sales settings → Reservation form
 * has the company signatory and signature, confirm it (app_inventory_action) and carry it on
 * through app_deal_action (financing, ownership transfer, sale, handover) and
 * app_collection_action (instalment schedule, a payment). Until then those requests wait, and the
 * part summary says how many.
 */
const DEAL_STEPS = ['deal_won', 'offer_pending', 'deal_financing', 'res_paid', 'deal_collection', 'offer_accepted', 'deal_transfer',
  'res_refund_paid', 'res_signed', 'offer_rejected', 'res_sent', 'deal_confirmed', 'offer_sent', 'res_draft', 'res_cancelled',
  'offer_draft', 'res_refund_requested', 'res_paid', 'res_sent'];

function dealsPart(ctx) {
  return `${helpers(ctx.tag)}
${pools(ctx.tag, true)}
${switchActor(ACTOR)}
DO $sales$
DECLARE
  steps text[] := ARRAY[${DEAL_STEPS.map(text).join(', ')}];
  c record; u record; tx uuid; act text; amount numeric; deposit numeric; owner uuid; k int := 0; f_signed uuid; f_all uuid[]; tpl jsonb;
  ready boolean := coalesce((SELECT bool_and(ready) FROM sales_gate), false); rules jsonb; target numeric;
  used uuid[] := '{}'; offs int[]; npaid int; amts numeric[]; line record; step uuid; claims text;
BEGIN
  SELECT id INTO f_signed FROM sales_files ORDER BY signed DESC, id LIMIT 1;
  SELECT array_agg(id ORDER BY id) INTO f_all FROM sales_files;
  -- The frozen document an issued offer keeps (CommercialPanel passes the starter template as template_json).
  tpl := jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object('type', 'paragraph',
    'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', pg_temp.seed_note_ar('عرض سعر'))))));
  FOR c IN SELECT cl.id, cl.data, f.id AS task, pg_temp.sales_ref(v.data->'project_id') AS project
      FROM public.records cl
      JOIN public.records v ON v.model_id = pg_temp.sales_mid('visits') AND pg_temp.sales_ref(v.data->'client_id') = cl.id::text AND v.data->>'visit_result' = 'reserved'
      JOIN public.records f ON f.model_id = pg_temp.sales_mid('followups') AND pg_temp.sales_ref(f.data->'client_id') = cl.id::text
        AND pg_temp.sales_ref(f.data->'followup_type') = 'follow_up_call_after_visit' AND coalesce(f.data->>'followup_status', 'open') = 'open'
     WHERE cl.id IN (${runClients(ctx.tag)})
       AND NOT EXISTS (SELECT 1 FROM public.records t WHERE t.model_id IN (pg_temp.sales_mid('offer_prices'), pg_temp.sales_mid('reservations'))
         AND pg_temp.sales_ref(t.data->'client_id') = cl.id::text)
     ORDER BY cl.data->>'phone_number' LOOP
    act := steps[1 + k % cardinality(steps)]; k := k + 1;
    owner := coalesce(nullif(pg_temp.sales_ref(c.data->'client_owner'), '')::uuid, pg_temp.sales_me());
    -- One deal per unit: a confirmed or sold unit takes no second request.
    SELECT * INTO u FROM sales_units WHERE NOT (id = ANY (used)) ORDER BY tagged DESC, (project::text = c.project) DESC, random() LIMIT 1;
    IF NOT FOUND THEN CONTINUE; END IF;
    used := used || u.id;
    IF act LIKE 'res%' OR act LIKE 'deal%' THEN
      deposit := least(u.price, pg_temp.seed_pick(ARRAY[5000, 10000, 20000, 50000]));
      tx := (public.app_inventory_action('draft_reservation', u.id, NULL, jsonb_build_object(
        'client_id', c.id, 'agreed_price', u.price, 'reservation_amount', deposit,
        'payment_status', CASE WHEN act IN ('res_paid', 'res_refund_requested', 'res_refund_paid') OR act LIKE 'deal%' THEN 'paid' ELSE pg_temp.seed_pick(ARRAY['pending', 'pending', 'cheque_received']) END,
        'reservation_date', pg_temp.seed_day(-pg_temp.seed_int(0, 5))::text, 'expires_at', now() + make_interval(days => pg_temp.seed_int(7, 30)),
        'sales_rep', owner, 'payment_method', CASE WHEN act = 'deal_financing' THEN 'financing' WHEN act LIKE 'deal%' THEN 'cash'
          ELSE pg_temp.seed_pick(ARRAY['cash', 'financing', 'financing']) END,
        'notes', pg_temp.seed_note_ar('طلب حجز'), 'terms', 'شروط تجريبية', 'source_followup_id', c.task))->>'transaction_id')::uuid;
      IF act NOT IN ('res_draft', 'res_cancelled') THEN
        PERFORM public.app_inventory_action('mark_reservation_sent', u.id, tx, jsonb_build_object('channel', pg_temp.seed_pick(ARRAY['in_person', 'other'])));
      END IF;
      IF (act IN ('res_signed', 'res_paid', 'res_refund_requested', 'res_refund_paid') OR act LIKE 'deal%') AND f_signed IS NOT NULL THEN
        PERFORM public.app_inventory_action('attach_reservation_file', u.id, tx, jsonb_build_object('kind', 'signed_document', 'file_id', f_signed));
      END IF;
      IF (act IN ('res_paid', 'res_refund_requested', 'res_refund_paid') OR act LIKE 'deal%') AND f_all IS NOT NULL THEN
        PERFORM public.app_inventory_action('attach_reservation_file', u.id, tx, jsonb_build_object('kind', 'payment_evidence', 'file_id', pg_temp.seed_pick(f_all)));
      END IF;
      IF act LIKE 'deal%' AND ready AND f_signed IS NOT NULL THEN
        -- The confirmed reservation's frozen document comes from the starter template, as CommercialPanel sends it.
        PERFORM public.app_inventory_action('confirm_reservation', u.id, tx, jsonb_build_object('language', 'ar', 'template_json', tpl));
        IF act = 'deal_financing' THEN
          PERFORM public.app_deal_action('financing_step', tx, jsonb_build_object('status', 'documents_required', 'note', pg_temp.seed_note_ar('بدء التمويل')));
          PERFORM public.app_deal_action('financing_step', tx, jsonb_build_object('status', 'bank_submitted', 'bank_name', 'بنك تجريبي',
            'requested_amount', round(u.price * 0.8)));
          PERFORM public.app_deal_action('financing_step', tx, jsonb_build_object('status', pg_temp.seed_pick(ARRAY['valuation', 'approval'])));
        ELSIF act IN ('deal_transfer', 'deal_won') THEN
          PERFORM public.app_deal_action('transfer_step', tx, jsonb_build_object('status', 'form_issued', 'note', pg_temp.seed_note_ar('نموذج الإفراغ')));
          IF act = 'deal_won' THEN
            PERFORM public.app_deal_action('transfer_step', tx, jsonb_build_object('status', 'completed', 'deed_number', 'TEST-' || left(replace(tx::text, '-', ''), 10),
              'note', pg_temp.seed_note_ar('تم الإفراغ')));
            PERFORM public.app_deal_action('handover', tx, jsonb_build_object('keys_handed', true, 'received_by', c.data->>'client_name',
              'inspection_notes', pg_temp.seed_note_ar('استلام بدون ملاحظات')));
          END IF;
        END IF;
        -- Every confirmed deal has four instalments, paid as far as its stage goes, so Collections shows
        -- paid, late and soon-due lines: sold all paid; transfer two paid and the next due within weeks;
        -- collection one paid, one late, one due soon; financing a late down payment; confirmed due soon.
        rules := public.app_collection_rules();
        target := u.price - CASE WHEN coalesce((rules->>'deduct_reservation_fee')::boolean, false) THEN deposit ELSE 0 END;
        offs := CASE act WHEN 'deal_won' THEN ARRAY[-80, -50, -20, -5] WHEN 'deal_transfer' THEN ARRAY[-60, -30, 12, 45]
          WHEN 'deal_collection' THEN ARRAY[-45, -15, 9, 60] WHEN 'deal_financing' THEN ARRAY[-25, 20, 75, 140] ELSE ARRAY[5, 35, 95, 155] END;
        npaid := CASE act WHEN 'deal_won' THEN 4 WHEN 'deal_transfer' THEN 2 WHEN 'deal_collection' THEN 1 ELSE 0 END;
        amts := ARRAY[round(target * 0.3), round(target * 0.25), round(target * 0.25)];
        amts := amts || (target - amts[1] - amts[2] - amts[3]);
        PERFORM public.app_collection_action('schedule_save', tx, jsonb_build_object('source', 'manual', 'rows', (SELECT jsonb_agg(jsonb_build_object(
          'amount', amts[i], 'due_date', pg_temp.seed_day(offs[i] + pg_temp.seed_int(-3, 3))::text, 'kind', (ARRAY['down', 'during', 'during', 'handover'])[i],
          'label_ar', (ARRAY['الدفعة الأولى', 'الدفعة الثانية', 'الدفعة الثالثة', 'دفعة التسليم'])[i],
          'label_en', (ARRAY['Down payment', 'Second payment', 'Third payment', 'Handover payment'])[i]) ORDER BY i) FROM generate_series(1, 4) i)));
        -- The deal's collection panel reads its lines through app_deal_schedule.
        FOR line IN SELECT x.l FROM jsonb_array_elements(public.app_deal_schedule(tx)->'lines') WITH ORDINALITY x(l, n) WHERE x.n <= npaid ORDER BY x.n LOOP
          PERFORM public.app_collection_action('payment_record', tx, jsonb_build_object('instalment_id', line.l->>'id', 'request_id', gen_random_uuid(),
            'amount', (line.l->>'amount')::numeric, 'paid_on', least((line.l->>'due_date')::date + pg_temp.seed_int(0, 3), pg_temp.seed_day(0))::text, 'method', 'card'));
        END LOOP;
      END IF;
      IF act IN ('res_cancelled', 'res_refund_requested', 'res_refund_paid') THEN
        -- A receipt is on the deal: the cancellation carries the decision on its money (docs/sales/deal-money.md).
        PERFORM public.app_inventory_action('cancel_reservation', u.id, tx, jsonb_build_object('reason', pg_temp.seed_note_ar('العميل غيّر رأيه'))
          || CASE WHEN act <> 'res_cancelled' AND f_all IS NOT NULL THEN jsonb_build_object('money', jsonb_build_object('kind', 'refund', 'received_amount', deposit,
               'reason', pg_temp.seed_note_ar('استرداد العربون'), 'request_id', gen_random_uuid())) ELSE '{}'::jsonb END);
      END IF;
      IF act = 'res_refund_paid' AND f_all IS NOT NULL THEN
        step := (public.app_deal_money(tx)->'steps'->0->>'id')::uuid;
        PERFORM public.app_deal_money_action('approve', tx, jsonb_build_object('step_id', step));
        claims := current_setting('request.jwt.claims', true);
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', (SELECT x.auth_uid FROM public.users x WHERE x.name_en = ${text(PAYER)} AND x.is_active), 'role', 'authenticated')::text, true);
        PERFORM public.app_deal_money_action('pay', tx, jsonb_build_object('step_id', step, 'paid_on', pg_temp.seed_day(0)::text, 'method', 'bank_transfer', 'reference', 'REVIEW-' || k));
        PERFORM set_config('request.jwt.claims', claims, true);
      END IF;
    ELSE
      -- At the list price an issued offer is sent; below it, it waits for discount approval.
      amount := CASE WHEN act IN ('offer_sent', 'offer_accepted') THEN u.price ELSE round(u.price * (1 - pg_temp.seed_int(2, 8) / 100.0) / 1000) * 1000 END;
      tx := (public.app_inventory_action('draft_offer', u.id, NULL, jsonb_build_object(
        'client_id', c.id, 'offer_amount', amount, 'valid_until', now() + make_interval(days => pg_temp.seed_int(10, 40)), 'sales_rep', owner,
        'offer_date', now()::text, 'notes', pg_temp.seed_note_ar('عرض سعر'), 'terms', 'شروط تجريبية'))->>'transaction_id')::uuid;
      IF act IN ('offer_sent', 'offer_accepted', 'offer_pending') THEN
        PERFORM public.app_inventory_action('issue_offer', u.id, tx, jsonb_build_object('language', 'ar', 'template_json', tpl));
      END IF;
      IF act = 'offer_accepted' THEN PERFORM public.app_inventory_action('accept_offer', u.id, tx, '{}'::jsonb); END IF;
      IF act = 'offer_rejected' THEN PERFORM public.app_inventory_action('reject_offer', u.id, tx, '{}'::jsonb); END IF;
    END IF;
  END LOOP;
END
$sales$;
${finalGuard(ctx.tag)}`;
}

function clientsPart(ctx, from, to, plan) {
  const list = `ARRAY[${plan.slice(from, to).map((s) => text(s)).join(',')}]::text[]`;
  return `${helpers(ctx.tag, true)}
${pools(ctx.tag)}
${switchActor(ACTOR)}
DO $sales$
DECLARE
  plan text[] := ${list};
  me uuid := pg_temp.sales_me();
  k int; pidx int := ${from}; sc text; p jsonb; cid uuid; t uuid; t2 uuid; appt uuid; owner uuid; proj uuid; at timestamptz; at2 timestamptz;
  english boolean; init text; b int; cname text; budget int; projs uuid[];
BEGIN
  SELECT array_agg(id ORDER BY id) INTO projs FROM sales_projects;
  IF projs IS NULL THEN RAISE EXCEPTION 'seed-test sales: no project is visible'; END IF;
  FOR k IN 1..cardinality(plan) LOOP
    sc := plan[k];
    -- The next fiction number no client holds yet (clients kept by an earlier run keep theirs).
    WHILE EXISTS (SELECT 1 FROM public.records r WHERE r.model_id = pg_temp.sales_mid('clients')
        AND public.ksa_phone_canon(r.data->>'phone_number') = pg_temp.seed_phone(${PHONE_BASE} + pidx)) LOOP
      pidx := pidx + 1;
      IF pidx > ${CLIENT_PHONE_LAST} THEN RAISE EXCEPTION 'seed-test sales: no free client phone left in ${PHONE_BASE}..${CLIENT_PHONE_LAST}'; END IF;
    END LOOP;
    p := pg_temp.seed_person(${PHONE_BASE} + pidx); pidx := pidx + 1;
    english := pg_temp.seed_chance(0.2);
    cname := CASE WHEN english THEN p->>'name_en' ELSE p->>'name_ar' END;
    owner := pg_temp.seed_member('sales');
    proj := CASE WHEN pg_temp.seed_chance(0.8) OR sc LIKE 'appt%' OR sc LIKE 'visit%' OR sc IN ('walk_in', 'went_silent', 'deal') THEN pg_temp.seed_pick(projs) END;
    init := CASE WHEN sc IN ('new_none', 'walk_in') THEN 'none' ELSE 'whatsapp' END;
    budget := pg_temp.seed_int(16, 120) * 50000;
    b := pg_temp.seed_int(2, 5);
    -- ManualClientPage. The first action is WhatsApp (or none): a first call would put a "hot lead" push in
    -- push_outbox for the owner (tg_records_enqueue_push). A walk-in is entered by hand too (source «walk-in
    -- visit»), so its creator keeps it (client_kept_by): a client created by QuickVisitModal is routed instead,
    -- and on TEST routing overflows to the only other routable member, a real person.
    cid := pg_temp.sales_new('clients', jsonb_strip_nulls(jsonb_build_object(
      'client_name', cname, 'phone_number', '+' || (p->>'phone'),
      'creation_source', 'manual',
      'client_sources', CASE WHEN sc = 'walk_in' THEN '["walk_in_visit"]'::jsonb
        ELSE jsonb_build_array(pg_temp.seed_pick(ARRAY['ترويج', 'واتساب وارد', 'اتصال وارد', 'اتصال صادر', 'واتساب صادر', 'زيارة مشروع'])) END,
      'client_owner', owner, 'main_project_id', proj, 'initial_action', init,
      'preferred_language', CASE WHEN english THEN 'الإنجليزية' ELSE 'العربية' END,
      'purchase_objective', jsonb_build_array(pg_temp.seed_pick(ARRAY['residential', 'residential', 'investment'])),
      'preferred_unit_type', jsonb_build_array(pg_temp.seed_pick(ARRAY['فيلا', 'شقة', 'شقة', 'دور', 'دبلكس', 'تاون هاوس'])),
      'preferred_readiness', jsonb_build_array(pg_temp.seed_pick(ARRAY['ready', 'off_plan'])),
      'budget', jsonb_build_object('min', budget, 'max', budget + pg_temp.seed_int(2, 10) * 50000),
      'preferred_bedrooms', jsonb_build_object('min', b, 'max', b + pg_temp.seed_int(0, 2)),
      'preferred_area', jsonb_build_object('min', b * 50, 'max', b * 50 + pg_temp.seed_int(2, 8) * 10),
      'preference_notes', pg_temp.seed_note_ar((pg_temp.seed_pool('note'))->>'ar'),
      'notes', jsonb_build_array(jsonb_build_object('text', pg_temp.seed_note_ar((pg_temp.seed_pool('note'))->>'ar'), 'user_id', me, 'created_at', now())))));
    t := (SELECT f.id FROM public.records f WHERE f.data->>'sales_event_key' = 'initial:' || cid);
    at := pg_temp.seed_at(-pg_temp.seed_int(0, 20), pg_temp.seed_int(9, 21));
    IF sc = 'retired' THEN
      PERFORM pg_temp.sales_patch(cid, jsonb_build_object('is_retired', true, 'retired_at', now(), 'retired_reason', 'manual'));
    ELSIF sc = 'interested' THEN
      PERFORM pg_temp.sales_done(t, 'interested', at);
    ELSIF sc = 'recontact' THEN
      PERFORM pg_temp.sales_done(t, 'recontact_later', at, jsonb_build_object('reschedule_contact_date',
        pg_temp.seed_at(pg_temp.seed_pick(ARRAY[-21, -9, -4, -2, -1, 0, 0, 0, 1, 2, 3, 5, 8, 14, 30, 45]), pg_temp.seed_int(9, 20))));
    ELSIF sc = 'no_message' THEN
      PERFORM pg_temp.sales_done(t, 'no_message_sent', at, jsonb_build_object('outcome_notes', pg_temp.seed_note_ar('لم تُرسل رسالة')));
    ELSIF sc = 'not_interested' THEN
      PERFORM pg_temp.sales_done(t, 'not_interested', at, jsonb_build_object('lost_reason',
        pg_temp.seed_pick(ARRAY['price', 'location', 'unit_not_suitable', 'bought_elsewhere', 'not_serious', 'financing_issue', 'timing_issue', 'other']),
        'outcome_notes', pg_temp.seed_note_ar('غير مهتم حالياً')));
    ELSIF sc = 'wants_rent' THEN
      PERFORM pg_temp.sales_done(t, 'wants_rent', at);
    ELSIF sc LIKE 'appt%' THEN
      IF pg_temp.seed_chance(0.5) THEN t := coalesce(pg_temp.sales_done(t, 'interested', at - interval '2 days'), t); END IF;
      at2 := CASE WHEN sc = 'appt_no_show' THEN pg_temp.seed_at(-pg_temp.seed_int(1, 30), pg_temp.seed_int(10, 20))
                  WHEN sc = 'appt_cancelled' AND pg_temp.seed_chance(0.5) THEN pg_temp.seed_at(-pg_temp.seed_int(1, 20), pg_temp.seed_int(10, 20))
                  ELSE pg_temp.seed_at(pg_temp.seed_int(2, 35), pg_temp.seed_int(10, 20)) END;
      appt := pg_temp.sales_book(cid, t, at2, proj, owner);
      IF sc = 'appt_confirmed' THEN
        t2 := pg_temp.sales_open(cid, 'appointment_confirmation_call');
        IF t2 IS NOT NULL THEN PERFORM pg_temp.sales_done(t2, 'attendance_confirmed', now() - interval '10 minutes', jsonb_build_object('appointment_id', appt));
        ELSE PERFORM pg_temp.sales_patch(appt, '{"appointment_status":"confirmed"}'::jsonb); END IF;
      ELSIF sc = 'appt_rescheduled' THEN
        t2 := pg_temp.sales_open(cid, 'appointment_confirmation_call');
        IF t2 IS NOT NULL THEN PERFORM pg_temp.sales_done(t2, 'rescheduled', now() - interval '10 minutes', jsonb_build_object('appointment_id', appt,
          'new_appointment_datetime', pg_temp.sales_iso(at2 + make_interval(days => pg_temp.seed_int(2, 10)))));
        ELSE PERFORM pg_temp.sales_patch(appt, jsonb_build_object('appointment_status', 'rescheduled', 'appointment_date', pg_temp.sales_iso(at2 + interval '3 days'))); END IF;
      ELSIF sc = 'appt_no_show' THEN
        PERFORM pg_temp.sales_patch(appt, '{"appointment_status":"no_show"}'::jsonb);
        IF pg_temp.seed_chance(0.4) THEN
          PERFORM pg_temp.sales_done(pg_temp.sales_open(cid, 'no_show_recovery_call'), 'still_interested', now() - interval '30 minutes');
        END IF;
      ELSIF sc = 'appt_cancelled' THEN
        PERFORM pg_temp.sales_patch(appt, '{"appointment_status":"cancelled"}'::jsonb);
      END IF;
    ELSIF sc LIKE 'visited%' OR sc = 'deal' THEN
      at2 := pg_temp.seed_at(-pg_temp.seed_int(3, 90), pg_temp.seed_int(10, 19));
      appt := pg_temp.sales_book(cid, t, at2, proj, owner);
      PERFORM pg_temp.sales_visit(cid, appt, at2 + interval '20 minutes', proj, owner,
        CASE WHEN sc = 'visited_lost' THEN 'not_interested' WHEN sc = 'deal' THEN 'reserved' ELSE pg_temp.seed_pick(ARRAY['interested', 'interested', 'considering']) END);
      t2 := pg_temp.sales_open(cid, 'follow_up_call_after_visit');
      IF sc = 'visited_interested' THEN PERFORM pg_temp.sales_done(t2, 'interested', at2 + interval '1 day');
      ELSIF sc = 'visited_recontact' THEN PERFORM pg_temp.sales_done(t2, 'recontact_later', at2 + interval '1 day',
        jsonb_build_object('reschedule_contact_date', pg_temp.seed_at(pg_temp.seed_int(-10, 20), pg_temp.seed_int(9, 20))));
      ELSIF sc = 'visited_lost' THEN PERFORM pg_temp.sales_done(t2, 'not_interested', at2 + interval '1 day', jsonb_build_object('lost_reason',
        pg_temp.seed_pick(ARRAY['price', 'location', 'unit_not_suitable', 'bought_elsewhere', 'financing_issue']), 'outcome_notes', pg_temp.seed_note_ar('لم يناسبه المشروع')));
      END IF;
    ELSIF sc = 'went_silent' THEN
      -- Cancelled the visit, then two unanswered calls: the engine starts its WhatsApp check-in sequence.
      appt := pg_temp.sales_book(cid, t, pg_temp.seed_at(pg_temp.seed_int(3, 20), pg_temp.seed_int(10, 19)), proj, owner);
      PERFORM pg_temp.sales_patch(appt, '{"appointment_status":"cancelled"}'::jsonb);
      t2 := pg_temp.sales_done(pg_temp.sales_open(cid, 'appointment_booking_call'), 'no_answer', now() - interval '1 day');
      PERFORM pg_temp.sales_done(t2, 'no_answer', now() - interval '2 hours');
    ELSIF sc = 'walk_in' THEN
      PERFORM pg_temp.sales_visit(cid, NULL, pg_temp.seed_at(-pg_temp.seed_int(1, 60), pg_temp.seed_int(10, 19)), proj, owner, 'considering');
    END IF;
  END LOOP;
END
$sales$;
${finalGuard(ctx.tag)}`;
}

/**
 * The call log (call rows without recordings or transcripts, "Add a call record by hand") and the
 * client's property options, for this run's clients in phone order [from, to).
 */
function extrasPart(ctx, from, to) {
  return `${helpers(ctx.tag, true)}
${pools(ctx.tag)}
${switchActor(ACTOR)}
DO $sales$
DECLARE
  c record; k int; n int; at timestamptz; dur int; dir text; st text; rep uuid; me uuid := pg_temp.sales_me(); pr record; seq int := ${from * 10};
  miss boolean; t record;
BEGIN
  FOR c IN SELECT x.id, x.data FROM public.records x WHERE x.id IN (${runClients(ctx.tag)})
            ORDER BY x.data->>'phone_number' OFFSET ${from} LIMIT ${to - from} LOOP
    rep := coalesce(nullif(pg_temp.sales_ref(c.data->'client_owner'), '')::uuid, me);
    n := CASE WHEN c.data->>'client_stage' = 'جديد' THEN pg_temp.seed_int(0, 1) ELSE pg_temp.seed_int(1, 3) END;
    -- A missed incoming call makes or moves a call task, due now and high priority (for a new client the engine
    -- would also queue a push). So only about one client in ten misses a call, as its latest call.
    miss := n > 0 AND c.data->>'client_stage' <> 'جديد' AND pg_temp.seed_chance(0.1);
    FOR k IN 1..n LOOP
      seq := seq + 1;
      at := CASE WHEN miss AND k = n THEN now() - make_interval(mins => pg_temp.seed_int(20, 1800))
        ELSE pg_temp.seed_at(-pg_temp.seed_int(1, 60), pg_temp.seed_int(9, 21)) + make_interval(mins => pg_temp.seed_int(0, 59)) END;
      dir := CASE WHEN miss AND k = n THEN 'inbound' WHEN pg_temp.seed_chance(0.7) THEN 'outbound' ELSE 'inbound' END;
      st := CASE WHEN miss AND k = n THEN 'missed'
                 WHEN dir = 'outbound' THEN pg_temp.seed_pick(ARRAY['completed', 'completed', 'completed', 'no_answer', 'rejected_by_callee']) ELSE 'completed' END;
      dur := CASE WHEN st = 'completed' THEN pg_temp.seed_int(35, 720) ELSE 0 END;
      PERFORM pg_temp.sales_new('phone_calls', jsonb_strip_nulls(jsonb_build_object(
        'call_id', ${text(ctx.tag)} || '-call-' || seq, 'direction', dir, 'status', st, 'customer_phone', c.data->>'phone_number',
        'duration_seconds', dur, 'call_time', pg_temp.sales_utc(at), 'agent_name', rep, 'client_link', c.id, 'recording_url', '',
        'pickup_time', CASE WHEN dur > 0 THEN pg_temp.sales_utc(at + interval '8 seconds') END,
        'hangup_time', pg_temp.sales_utc(at + make_interval(secs => dur + 8)))));
    END LOOP;
    -- Most such calls were returned already: the task the missed call raised gets a result, so the queue's
    -- due times and reasons vary (outcomes each task type allows).
    IF miss AND pg_temp.seed_chance(0.65) THEN
      FOR t IN SELECT f.id, pg_temp.sales_ref(f.data->'followup_type') AS typ FROM public.records f WHERE f.model_id = pg_temp.sales_mid('followups')
          AND pg_temp.sales_ref(f.data->'client_id') = c.id::text AND f.updated_at = now() AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
          AND (f.data->>'priority' = 'high' OR f.data->>'service_what' = 'missed_call_callback') LOOP
        IF t.typ = 'ownership_transfer_follow_up' OR (t.typ IN ('appointment_booking_call', 'appointment_confirmation_call', 'no_show_recovery_call', 'follow_up_call_after_visit',
            'financing_follow_up', 'missed_call_callback', 'instalment_collection_follow_up') AND pg_temp.seed_chance(0.4)) THEN
          PERFORM pg_temp.sales_done(t.id, 'no_answer', now() - make_interval(mins => pg_temp.seed_int(5, 15)));
        ELSIF t.typ IN ('appointment_booking_call', 'appointment_confirmation_call', 'no_show_recovery_call', 'follow_up_call_after_visit', 'financing_follow_up',
            'missed_call_callback', 'instalment_collection_follow_up', 'whatsapp_follow_up') THEN
          PERFORM pg_temp.sales_done(t.id, 'recontact_later', now() - make_interval(mins => pg_temp.seed_int(5, 15)), jsonb_build_object('reschedule_contact_date',
            pg_temp.seed_at(pg_temp.seed_int(1, 12), pg_temp.seed_int(9, 20))));
        END IF;
      END LOOP;
    END IF;
    IF pg_temp.seed_chance(0.45) THEN
      n := 0;
      FOR pr IN SELECT id, name FROM sales_projects ORDER BY random() LIMIT pg_temp.seed_int(1, 3) LOOP
        n := n + 1;
        PERFORM pg_temp.sales_new('client_property_options', jsonb_build_object('client_id', c.id, 'source_name', pr.name, 'source_type', 'project',
          'source_id', pr.id, 'status', CASE WHEN n = 1 THEN pg_temp.seed_pick(ARRAY['main_focus', 'interested', 'presented', 'suitable'])
            ELSE pg_temp.seed_pick(ARRAY['suitable', 'presented', 'interested', 'not_interested', 'eliminated']) END,
          'is_main', n = 1, 'match_score', pg_temp.seed_int(45, 96), 'priority_rank', n,
          'added_from', pg_temp.seed_pick(ARRAY['manual', 'manual', 'follow_up', 'project_finder']), 'added_by', me,
          'sales_notes', pg_temp.seed_note_ar((pg_temp.seed_pool('note'))->>'ar'), 'elimination_notes', ''));
      END LOOP;
    END IF;
  END LOOP;
END
$sales$;
${finalGuard(ctx.tag)}`;
}

/** WhatsApp message templates (Chats → Templates) and the contacts address book. */
function libraryPart(ctx) {
  const templates = ctx.n(40);
  const contacts = ctx.n(150);
  return `${helpers(ctx.tag)}
${pools(ctx.tag)}
${switchActor(ACTOR)}
DO $sales$
DECLARE
  i int; p jsonb; co jsonb; pr record; titles text[] := ARRAY['ترحيب', 'تأكيد موعد', 'تذكير بالزيارة', 'تفاصيل المشروع', 'خطة الدفع', 'متابعة بعد الزيارة', 'شكر', 'عرض خاص'];
BEGIN
  FOR i IN 1..${templates} LOOP
    SELECT id, name INTO pr FROM sales_projects ORDER BY random() LIMIT 1;
    PERFORM pg_temp.sales_new('chat_templates', jsonb_strip_nulls(jsonb_build_object(
      'name', titles[1 + (i - 1) % cardinality(titles)] || ' ' || i || ' ' || pg_temp.seed_note_ar(NULL),
      'language', pg_temp.seed_pick(ARRAY['ar', 'ar', 'both']),
      'body_ar', 'السلام عليكم، ' || CASE WHEN i % 2 = 0 THEN 'يسعدنا تواصلك بخصوص مشروع ' || pr.name || '. ' ELSE 'شكراً لاهتمامك. ' END || ((pg_temp.seed_pool('note'))->>'ar'),
      'body_en', 'Hello, thank you for your interest. ' || ((pg_temp.seed_pool('note'))->>'en'),
      'category', CASE WHEN i % 2 = 0 THEN 'project' ELSE 'contact' END,
      'project_id', CASE WHEN i % 2 = 0 THEN pr.id END)));
  END LOOP;
  FOR i IN 0..${contacts - 1} LOOP
    p := pg_temp.seed_person(${CONTACT_PHONE} + i);
    co := pg_temp.seed_company(${CONTACT_PHONE} + i);
    PERFORM pg_temp.sales_new('contacts', jsonb_build_object('name', p->>'name_ar', 'phone', '+' || (p->>'phone'),
      'company', co->>'name_ar', 'position', pg_temp.seed_pick(ARRAY['مدير مبيعات', 'وسيط عقاري', 'مستشار تمويل', 'مدير مشروع', 'مسوق', 'محامٍ']),
      'email', p->>'email', 'notes', pg_temp.seed_note_ar((pg_temp.seed_pool('note'))->>'ar')));
  END LOOP;
END
$sales$;
${finalGuard(ctx.tag)}`;
}

/**
 * The manager board's escalation notices (app_escalation_log, kind sales_board_escalation) name no alarm: only
 * the supervisor, the sweep time and a count in the title. The sweep stamps escalation_notified_at with that time
 * on every alarm it reports and sends each to ws_supervisor(alarm owner), so those alarms are the notice's.
 * run_n counts how many of them are in `alarms` (a CTE or temp table of this run's alarm ids); n is the title's count.
 */
function boardLinks(alarms) {
  return `board AS (SELECT e.id, substring(e.title_en from '^([0-9]+) ')::int AS n,
      (SELECT count(*) FROM public.app_sales_alarms a WHERE a.id IN (SELECT id FROM ${alarms}) AND a.escalation_notified_at = e.at
        AND app_private.ws_supervisor(a.workspace_id, a.owner_user_id) = e.user_id) AS run_n
    FROM public.app_escalation_log e WHERE e.kind = 'sales_board_escalation'
      AND e.at >= coalesce((SELECT min(a.escalation_notified_at) FROM public.app_sales_alarms a WHERE a.id IN (SELECT id FROM ${alarms})), 'infinity'))`;
}

/**
 * Counts of this run. Plain keys are what remove deletes (all 0 afterwards); kept_* keys are the
 * permanent deal rows and what stays with them, found through the marker so they still count after
 * remove: offers and reservations by status, their frozen documents, events, company signatures,
 * commissions and instalment schedules / instalments / payments, the clients they belong to with
 * those clients' records (including the deal's financing and ownership-transfer records), history
 * and engine rows, and the existing (untagged) units the run's deals sit on.
 */
function countSql(tag) {
  return `WITH ever AS (${runClientsEver(tag)}), tx AS (${runTx(tag, 'SELECT id FROM ever')}),
  kc AS (SELECT id FROM ever WHERE id::text IN (SELECT client FROM tx)),
  c AS (SELECT id FROM ever WHERE id NOT IN (SELECT id FROM kc)),
  rr AS (${runRecords(tag, 'removable', 'SELECT id FROM ever', 'SELECT * FROM tx')}),
  kr AS (${runRecords(tag, 'kept', 'SELECT id FROM ever', 'SELECT * FROM tx')}),
  keep AS (SELECT id FROM kr UNION SELECT id FROM tx),
  tasks AS (SELECT id FROM rr WHERE name IN ('followups', 'appointments') UNION SELECT id FROM kr WHERE name IN ('followups', 'appointments')),
  runalarms AS (SELECT a.id FROM public.app_sales_alarms a WHERE a.client_id IN (SELECT id FROM ever)
     OR a.subject_id IN (SELECT id::text FROM rr UNION SELECT id::text FROM kr UNION SELECT id::text FROM tx)),
  ${boardLinks('runalarms')}
SELECT jsonb_build_object(
  'clients', (SELECT count(*) FROM c),
  'followups', (SELECT count(*) FROM rr WHERE name = 'followups'),
  'appointments', (SELECT count(*) FROM rr WHERE name = 'appointments'),
  'visits', (SELECT count(*) FROM rr WHERE name = 'visits'),
  'phone_calls', (SELECT count(*) FROM rr WHERE name = 'phone_calls'),
  'client_property_options', (SELECT count(*) FROM rr WHERE name = 'client_property_options'),
  'other_client_records', (SELECT count(*) FROM rr WHERE name IN ('financing', 'ownership_transfer', 'chats')),
  'chat_templates', (SELECT count(*) FROM rr WHERE name = 'chat_templates'),
  'contacts', (SELECT count(*) FROM rr WHERE name = 'contacts'),
  'history', (SELECT count(*) FROM (${runHistory(tag, 'rr', 'c', 'keep')}) h),
  'allocations', (SELECT count(*) FROM public.app_sales_allocations a WHERE a.task_id IN (SELECT id FROM rr)),
  'sales_events', (SELECT count(*) FROM public.app_sales_events e WHERE e.client_id IN (SELECT id FROM c))
    + (SELECT count(*) FROM public.app_sales_interactions e WHERE e.client_id IN (SELECT id FROM c)),
  'next_action_events', (SELECT count(*) FROM public.app_next_action_events e WHERE e.client_id IN (SELECT id FROM c) OR e.task_id IN (SELECT id FROM rr)),
  'sequence_runs', (SELECT count(*) FROM public.app_sales_sequence_runs s WHERE s.client_id IN (SELECT id FROM c)),
  'summary_queue', (SELECT count(*) FROM public.app_client_summary_queue q WHERE q.client_id IN (SELECT id FROM c))
    + (SELECT count(*) FROM public.app_client_summaries s WHERE s.client_id IN (SELECT id FROM c)),
  'alarms', (SELECT count(*) FROM runalarms),
  'board_escalations', (SELECT count(*) FROM board WHERE run_n > 0 AND run_n = n),
  'kept_board_escalations', (SELECT count(*) FROM board WHERE run_n > 0 AND run_n < n),
  'escalations', (SELECT count(*) FROM public.app_escalation_log e WHERE substring(e.url from ${text(UUID_RE)})::uuid IN (SELECT id FROM tasks)
     OR substring(e.dedupe_key from ${text(UUID_RE)})::uuid IN (SELECT id FROM tasks)),
  'open_work_of_kept_clients', (SELECT count(*) FROM kr JOIN public.records r ON r.id = kr.id
     WHERE (kr.name = 'followups' AND coalesce(nullif(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress', 'scheduled'))
        OR (kr.name = 'appointments' AND coalesce(nullif(r.data->>'appointment_status', ''), 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled'))),
  'quality', (SELECT count(*) FROM public.app_quality_assignments q WHERE q.client_id IN (SELECT id FROM c) OR q.task_id IN (SELECT id FROM rr) OR q.subject_id IN (SELECT id FROM rr))
    + (SELECT count(*) FROM public.app_quality_reviews q WHERE q.client_id IN (SELECT id FROM c) OR q.subject_id IN (SELECT id FROM rr)),
  'obligations', (SELECT count(*) FROM public.app_response_obligations o WHERE o.client_id IN (SELECT id FROM c) OR o.promised_task_id IN (SELECT id FROM rr)),
  'contact_events', (SELECT count(*) FROM public.app_contacts x WHERE x.client_id IN (SELECT id FROM c)),
  'push_outbox', (SELECT count(*) FROM public.push_outbox x WHERE x.url ~ ANY (SELECT id::text FROM rr)),
  'notifications', (SELECT count(*) FROM public.notifications x WHERE x.url ~ ANY (SELECT id::text FROM rr) OR x.dedupe_key ~ ANY (SELECT id::text FROM rr)),
  'customer_outbox', (SELECT count(*) FROM public.app_customer_outbox x WHERE x.client_id IN (SELECT id FROM c)),
  'kept_clients', (SELECT count(*) FROM kc),
  'kept_retired_clients', (SELECT count(*) FROM public.records r WHERE r.id IN (SELECT id FROM kc) AND r.data->>'is_retired' = 'true'),
  'kept_closed_tasks', (SELECT count(*) FROM kr JOIN public.records r ON r.id = kr.id
     WHERE (kr.name = 'followups' AND r.data->>'followup_status' = 'cancelled') OR (kr.name = 'appointments' AND r.data->>'appointment_status' = 'cancelled')),
  'kept_client_records', (SELECT count(*) FROM kr WHERE name <> 'clients'),
  'kept_offer_prices', (SELECT count(*) FROM tx WHERE name = 'offer_prices'),
  'kept_reservations', (SELECT count(*) FROM tx WHERE name = 'reservations'),
  'kept_inventory_documents', (SELECT count(*) FROM public.app_inventory_documents d WHERE d.transaction_id IN (SELECT id FROM tx)),
  'kept_inventory_events', (SELECT count(*) FROM public.app_inventory_events e WHERE e.transaction_id IN (SELECT id FROM tx)),
  'kept_history', (SELECT count(*) FROM public.app_record_history h WHERE h.record_id IN (SELECT id FROM keep) OR h.client_id IN (SELECT id FROM kc)),
  'kept_engine_rows', (SELECT count(*) FROM public.app_sales_allocations a WHERE a.task_id IN (SELECT id FROM kr))
    + (SELECT count(*) FROM public.app_sales_events e WHERE e.client_id IN (SELECT id FROM kc))
    + (SELECT count(*) FROM public.app_next_action_events e WHERE e.client_id IN (SELECT id FROM kc))
    + (SELECT count(*) FROM public.app_sales_sequence_runs s WHERE s.client_id IN (SELECT id FROM kc))
    + (SELECT count(*) FROM public.app_client_summary_queue q WHERE q.client_id IN (SELECT id FROM kc)),
  'kept_existing_units', (SELECT count(DISTINCT u.id) FROM public.records u WHERE u.id::text IN (SELECT unit FROM tx) AND u.data::text !~ ${text(`${tag}[-):@.]`)}),
  'kept_reservation_signatures', (SELECT count(*) FROM public.app_reservation_signatures g WHERE g.transaction_id IN (SELECT id FROM tx)),
  'kept_commissions', (SELECT count(*) FROM public.app_commissions x WHERE x.reservation_id IN (SELECT id FROM tx)),
  'kept_instalment_schedules', (SELECT count(*) FROM public.app_instalment_schedules x WHERE x.reservation_id IN (SELECT id FROM tx)),
  'kept_instalments', (SELECT count(*) FROM public.app_instalments i JOIN public.app_instalment_schedules x ON x.id = i.schedule_id WHERE x.reservation_id IN (SELECT id FROM tx)),
  'kept_instalment_payments', (SELECT count(*) FROM public.app_instalment_payments y JOIN public.app_instalments i ON i.id = y.instalment_id
     JOIN public.app_instalment_schedules x ON x.id = i.schedule_id WHERE x.reservation_id IN (SELECT id FROM tx)))
  || coalesce((SELECT jsonb_object_agg('kept_' || k, n) FROM (SELECT x.name || '_' || coalesce(r.data->>'reservation_status', r.data->>'offer_status', '?')
       || CASE WHEN r.data ? 'refund_status' THEN '_refund_' || (r.data->>'refund_status') WHEN nullif(r.data->>'payment_evidence_file_id', '') IS NOT NULL THEN '_paid'
               WHEN nullif(r.data->>'signed_document_file_id', '') IS NOT NULL THEN '_signed' WHEN nullif(r.data->>'sent_at', '') IS NOT NULL THEN '_sent' ELSE '' END AS k,
       count(*) AS n FROM tx x JOIN public.records r ON r.id = x.id GROUP BY 1) s), '{}'::jsonb)`;
}

/**
 * Takes this run out: the side rows first (foreign keys), then the records (children before
 * clients), then the history and events their deletion wrote. Nothing is disabled or bypassed:
 * offers and reservations are permanent (the app never deletes them), so they stay with the
 * clients they belong to and those clients' records (counted under kept_*). Those kept clients
 * are first closed the way the app closes a client, as the acting Review account: appointments
 * still ahead are cancelled, the client is retired (records_cancel_followups_on_retire cancels its
 * open follow-ups) and a follow-up still open is cancelled, so nothing of theirs stays due and
 * raises alarms. Alarms and escalation-log rows about any of the run's clients and tasks go too.
 */
function removeSql(tag) {
  return `DO $sales_keep_list$
BEGIN
  PERFORM set_config('seed.sales_close', coalesce((SELECT string_agg(DISTINCT t.client, ',') FROM (${runTx(tag)}) t
    WHERE t.client IN (SELECT id::text FROM (${runClientsEver(tag)}) e)), ''), true);
END
$sales_keep_list$;
${switchActor(ACTOR)}
SET LOCAL ROLE authenticated;
DO $sales_close$
DECLARE ids text[] := coalesce(string_to_array(nullif(current_setting('seed.sales_close', true), ''), ','), '{}'); r record;
BEGIN
  FOR r IN SELECT a.id, a.model_id, a.data, a.version FROM public.records a JOIN public.models m ON m.id = a.model_id AND m.name = 'appointments'
      WHERE coalesce(a.data->'client_id'->>0, a.data->>'client_id') = ANY (ids)
        AND coalesce(nullif(a.data->>'appointment_status', ''), 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled') LOOP
    PERFORM public.record_save(r.model_id, r.id, r.data || '{"appointment_status":"cancelled"}'::jsonb, NULL, r.version);
  END LOOP;
  FOR r IN SELECT c.id, c.model_id, c.data, c.version FROM public.records c WHERE c.id::text = ANY (ids) AND coalesce(c.data->>'is_retired', 'false') <> 'true' LOOP
    PERFORM public.record_save(r.model_id, r.id, r.data || jsonb_build_object('is_retired', true, 'retired_at', now(), 'retired_reason', 'manual'), NULL, r.version);
  END LOOP;
  FOR r IN SELECT f.id, f.model_id, f.data, f.version FROM public.records f JOIN public.models m ON m.id = f.model_id AND m.name = 'followups'
      WHERE coalesce(f.data->'client_id'->>0, f.data->>'client_id') = ANY (ids)
        AND coalesce(nullif(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress', 'scheduled') LOOP
    PERFORM public.record_save(r.model_id, r.id, r.data || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'client_retired',
      'cancelled_at', to_char((now() AT TIME ZONE 'Asia/Riyadh')::date, 'YYYY-MM-DD')), NULL, r.version);
  END LOOP;
END
$sales_close$;
RESET ROLE;
DO $sales_remove$
BEGIN
  CREATE TEMP TABLE sales_rm_ever ON COMMIT DROP AS ${runClientsEver(tag)};
  CREATE TEMP TABLE sales_rm_tx ON COMMIT DROP AS ${runTx(tag, 'SELECT id FROM sales_rm_ever')};
  CREATE TEMP TABLE sales_keep ON COMMIT DROP AS SELECT id FROM (${runRecords(tag, 'kept', 'SELECT id FROM sales_rm_ever', 'SELECT * FROM sales_rm_tx')}) k
    UNION SELECT id FROM sales_rm_tx;
  CREATE TEMP TABLE sales_rm ON COMMIT DROP AS ${runRecords(tag, 'removable', 'SELECT id FROM sales_rm_ever', 'SELECT * FROM sales_rm_tx')};
  INSERT INTO sales_rm SELECT x.id, 'clients' FROM sales_rm_ever x WHERE x.id NOT IN (SELECT id FROM sales_rm) AND x.id NOT IN (SELECT id FROM sales_keep);
  CREATE TEMP TABLE sales_tasks ON COMMIT DROP AS SELECT id FROM sales_rm WHERE name IN ('followups', 'appointments')
    UNION SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('followups', 'appointments') WHERE r.id IN (SELECT id FROM sales_keep);
  DELETE FROM public.app_escalation_log e WHERE substring(e.url from ${text(UUID_RE)})::uuid IN (SELECT id FROM sales_tasks)
    OR substring(e.dedupe_key from ${text(UUID_RE)})::uuid IN (SELECT id FROM sales_tasks);
  CREATE TEMP TABLE sales_rm_alarms ON COMMIT DROP AS
    SELECT a.id FROM public.app_sales_alarms a WHERE a.client_id IN (SELECT id FROM sales_rm_ever)
      OR a.subject_id IN (SELECT id::text FROM sales_rm UNION SELECT id::text FROM sales_keep);
  -- A board escalation notice goes only when every alarm it reported is this run's; a mixed one stays.
  DELETE FROM public.app_escalation_log WHERE id IN (WITH ${boardLinks('sales_rm_alarms')} SELECT id FROM board WHERE run_n > 0 AND run_n = n);
  DELETE FROM public.app_sales_alarm_exclusions WHERE alarm_id IN (SELECT id FROM sales_rm_alarms);
  DELETE FROM public.app_sales_alarms WHERE id IN (SELECT id FROM sales_rm_alarms);
  DELETE FROM public.app_quality_reviews WHERE client_id IN (SELECT id FROM sales_rm WHERE name = 'clients') OR subject_id IN (SELECT id FROM sales_rm)
    OR assignment_id IN (SELECT q.id FROM public.app_quality_assignments q WHERE q.client_id IN (SELECT id FROM sales_rm) OR q.task_id IN (SELECT id FROM sales_rm) OR q.subject_id IN (SELECT id FROM sales_rm));
  DELETE FROM public.app_quality_assignments WHERE client_id IN (SELECT id FROM sales_rm) OR task_id IN (SELECT id FROM sales_rm) OR subject_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_response_obligations WHERE client_id IN (SELECT id FROM sales_rm) OR promised_task_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_contacts WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.push_outbox WHERE url ~ ANY (SELECT id::text FROM sales_rm);
  DELETE FROM public.notifications WHERE url ~ ANY (SELECT id::text FROM sales_rm) OR dedupe_key ~ ANY (SELECT id::text FROM sales_rm);
  DELETE FROM public.app_customer_outbox WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_sales_allocations WHERE task_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_sales_events WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_sales_interactions WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_sales_sequence_runs WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_client_summary_queue WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_client_summaries WHERE client_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.records WHERE id IN (SELECT id FROM sales_rm WHERE name <> 'clients');
  DELETE FROM public.app_sales_allocations WHERE task_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.records WHERE id IN (SELECT id FROM sales_rm WHERE name = 'clients');
  DELETE FROM public.app_next_action_events WHERE client_id IN (SELECT id FROM sales_rm) OR task_id IN (SELECT id FROM sales_rm);
  DELETE FROM public.app_record_history WHERE id IN (${runHistory(tag, 'sales_rm', 'sales_rm', 'sales_keep')});
  DELETE FROM public.app_client_summary_queue WHERE client_id IN (SELECT id FROM sales_rm);
END
$sales_remove$;`;
}

function summary() {
  return `SELECT jsonb_build_object(
  'rows', (SELECT jsonb_object_agg(name, n) FROM (SELECT name, count(*) n FROM pg_temp.sales_run() GROUP BY 1) x),
  'stages', (SELECT jsonb_object_agg(coalesce(s, '?'), n) FROM (SELECT r.data->>'client_stage' s, count(*) n FROM public.records r
     WHERE r.id IN (SELECT id FROM pg_temp.sales_run() WHERE name = 'clients') GROUP BY 1) x),
  'task_states', (SELECT jsonb_object_agg(s, n) FROM (SELECT coalesce(r.data->>'followup_status', 'open') s, count(*) n FROM public.records r
     WHERE r.id IN (SELECT id FROM pg_temp.sales_run() WHERE name = 'followups') GROUP BY 1) x),
  'deals', (SELECT jsonb_object_agg(s, n) FROM (SELECT t.name || ':' || coalesce(r.data->>'reservation_status', r.data->>'offer_status', '?') s, count(*) n
     FROM pg_temp.sales_tx() t JOIN public.records r ON r.id = t.id GROUP BY 1) x),
  'company_signature_ready', (SELECT nullif((x.f).form->>'signature_image', '') IS NOT NULL AND nullif(btrim((x.f).form->'signatory'->>'name'), '') IS NOT NULL
     FROM (SELECT app_private.reservation_form() AS f) x),
  'requests_waiting_for_company_signature', (SELECT count(*) FROM pg_temp.sales_tx() t JOIN public.records r ON r.id = t.id
     WHERE r.data->>'reservation_status' = 'draft' AND nullif(r.data->>'sent_at', '') IS NOT NULL
       AND nullif(r.data->>'payment_evidence_file_id', '') IS NOT NULL AND nullif(r.data->>'signed_document_file_id', '') IS NOT NULL),
  'tables_written', (SELECT jsonb_object_agg(relname, n_tup_ins + n_tup_upd) FROM pg_stat_xact_user_tables
     WHERE n_tup_ins + n_tup_upd > 0 AND schemaname NOT LIKE 'pg_temp%'))`;
}

export default {
  name: 'sales',
  workspace: 'sales',
  order: 20,
  phoneBase: PHONE_BASE,
  plan: (ctx) => `${ctx.n(300)} clients through the sales engine (1-5 follow-ups each, appointments, visits), price offers and unconfirmed reservation requests for the deal clients (kept), `
    + `0-3 call rows and 0-3 property options per client, ${ctx.n(40)} WhatsApp templates, ${ctx.n(150)} contacts`,
  parts: (ctx) => {
    const total = ctx.n(300);
    // Every scenario at least once (most telling first, so light runs still reach the deal stage), then by weight.
    const plan = COVERAGE.slice(0, total);
    while (plan.length < total) plan.push(ctx.r.weighted(SCENARIOS));
    for (let i = plan.length - 1; i > 0; i -= 1) { const j = ctx.r.int(0, i); [plan[i], plan[j]] = [plan[j], plan[i]]; }
    const out = [];
    for (let from = 0; from < total; from += CLIENTS_PER_PART) {
      const to = Math.min(total, from + CLIENTS_PER_PART);
      out.push({ label: `clients ${from + 1}-${to}`, body: clientsPart(ctx, from, to, plan), summary: summary() });
    }
    out.push({ label: 'offers and reservation requests', body: dealsPart(ctx), summary: summary() });
    for (let from = 0; from < total; from += EXTRAS_PER_PART) {
      const to = Math.min(total, from + EXTRAS_PER_PART);
      out.push({ label: `calls and options ${from + 1}-${to}`, body: extrasPart(ctx, from, to), summary: summary() });
    }
    out.push({ label: 'templates and contacts', body: libraryPart(ctx), summary: summary() });
    return out;
  },
  remove: (ctx) => removeSql(ctx.tag),
  count: (ctx) => countSql(ctx.tag),
};
