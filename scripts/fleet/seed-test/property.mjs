/**
 * Property management («إدارة الأملاك», workspace kind `property`; docs/property-management.md).
 *
 * Every write goes through the app_pm_* functions the screens call (src/lib/propertyManagement/api.ts):
 * people, buildings, units, ownership, management agreements with their terms (and Legal's reviews),
 * enquiries, viewings, applications, leases through their lifecycle (versions, Ejar number typed, start,
 * move-in and move-out with their inspections, end, terminate, cancel), unit states and marketing,
 * repairs with quotes, photos, completion, warranty claims and hand-offs to Procurement and Finance, and,
 * with rent switched on for TEST (owner decision 2026-11-26), rent schedules, receipts, promises,
 * disputes, deposits, openings, supplier bills and payments, tenant charges, owner statements and
 * settlements. Photos and documents are the existing TEST files the owner listed, linked through the
 * app's own link actions; nothing is uploaded.
 *
 * Rent and bills are posted in every building but the newly handed-over ones (`pm_seed_money`; the owner allows
 * permanent rows, 2026-11-27): posted journal lines cannot be changed, and they hold on to their lease, unit and
 * person, so those stay after `remove` (kept_*). About one running lease in eight is behind with its rent; the
 * rest are paid up. A newly handed-over building holds the developer's inventory units, all still empty.
 * Months are never closed: a closed month refuses entries for everyone.
 *
 * Not seeded: Ejar steps and imports (only the Ejar number is typed, which is local); adjustments by
 * hand; portals (switched off).
 *
 * Markers: people carry the run's marker in their e-mail and notes; buildings in their notes and their
 * save's request key (`<tag>-b-<n>`); units in their save's request key (`<tag>-u-<n>`); agreements,
 * enquiries, applications, inspections and openings in their notes; repairs and receipts in their
 * request key; agreement and lease numbers carry the run id. Everything else is found through those.
 * Phones are fiction numbers 2000-2999 (fake.phone): a person keeps their own number unless another run's person still
 * holds it, then takes the next free one of 2000-2899 (the phone is unique among active people).
 */

import { switchActor } from './sql.mjs';

const BASE = 2000;
const PH = { contractor: BASE, owner: BASE + 50, tenant: BASE + 250, guarantor: BASE + 550, applicant: BASE + 650, buyer: BASE + 750, enquiry: BASE + 900 };
/** Existing TEST files the owner allowed to be linked (round 2): one picture and some PDFs. */
const FILES = {
  image: ['0d756288-c098-42fa-8a52-46d7785d7314'],
  pdf: ['e3af7730-dcf2-44b2-bb54-1b38741fffdf', '10ab72b1-bb59-4ce7-b842-ace4680158c6', '0304d5cf-b6b8-434c-9d43-ed8075185f23',
    '452c3e07-cdd4-45f3-b136-7f4e4d354d6a', 'ec2a3b0c-fe64-4e0e-ab21-dd2a016655f1'],
};

function sizes(ctx) {
  const nB = ctx.n(25);
  const perB = Math.max(2, Math.ceil(ctx.n(250) / nB));
  return {
    nC: ctx.n(15), nO: ctx.n(70), nT: ctx.n(90), nG: ctx.n(20), nA: ctx.n(40), nBuy: ctx.n(25),
    nB, perB, nU: nB * perB, nE: ctx.n(150), nR: ctx.n(150), nInvOther: ctx.n(4),
  };
}

/** A three-digit number from the run, so building numbers differ between runs. */
const runCode = (ctx) => String(100 + (ctx.fake.hash(ctx.tag) % 900));
/** The run id in capitals, in agreement, lease and Ejar numbers. */
const runId = (ctx) => ctx.run.toUpperCase();

/** [from, to) ranges of about `size` items. */
function ranges(total, size) {
  const count = Math.max(1, Math.ceil(total / size));
  const step = Math.max(1, Math.ceil(total / count));
  const out = [];
  for (let from = 0; from < total; from += step) out.push([from, Math.min(total, from + step)]);
  return out.length ? out : [[0, 0]];
}

const uuids = (list) => list.map((id) => `'${id}'`).join(', ');

/**
 * Session-only helpers: reads of this run's rows (SECURITY DEFINER, created by the connection's own
 * role like the shared prelude, since the pm tables have no grants), the fixed layout of the data
 * (which owner a unit belongs to, its category), and wrappers that call the app's own functions as the
 * acting account. Created in every part with CREATE OR REPLACE (a part may run in its own session).
 */
function helperText(s) {
  return `CREATE OR REPLACE FUNCTION pg_temp.pm_seed_parties(lo int, hi int) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(z.id ORDER BY z.ix, z.id), '{}') FROM (
    SELECT p.id, (substring(p.email FROM ('[.]([0-9]+)[.]' || current_setting('seed.tag') || '@example[.]com$')))::int AS ix
      FROM public.app_pm_parties p
     WHERE p.status = 'active' AND p.email LIKE '%.' || current_setting('seed.tag') || '@example.com') z
   WHERE z.ix BETWEEN lo AND hi $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_parties_of(lo int, hi int, kind_ text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(x ORDER BY o), '{}') FROM unnest(pg_temp.pm_seed_parties(lo, hi)) WITH ORDINALITY AS z(x, o)
   WHERE EXISTS (SELECT 1 FROM public.app_pm_parties p WHERE p.id = z.x AND p.kind = kind_) $f$;
-- A person's phone: their own fiction number while no other active person holds it (another run of this seed may), else
-- the next free one of this module's people numbers (${BASE}-${BASE + 899}; ${BASE + 900}-${BASE + 999} are enquirers').
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_phone_for(idx int) RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER AS $f$
  SELECT pg_temp.seed_phone(z.j) FROM (SELECT j FROM generate_series(idx, ${BASE + 899}) j UNION ALL SELECT j FROM generate_series(${BASE}, idx - 1) j) z
   WHERE pg_temp.seed_phone(z.j) NOT IN (SELECT p.phone FROM public.app_pm_parties p WHERE p.status = 'active' AND p.phone IS NOT NULL)
   ORDER BY z.j < idx, z.j LIMIT 1 $f$;
-- The n-th word of the shared company-name pool (so a run's companies get distinct names).
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_word(n int) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT jsonb_build_object('ar', ar, 'en', en) FROM pg_temp.seed_pool WHERE kind = 'company_word'
   ORDER BY en OFFSET n % greatest(1, (SELECT count(*) FROM pg_temp.seed_pool WHERE kind = 'company_word')) LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_party(pid uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT jsonb_build_object('name', coalesce(p.name_ar, p.name_en), 'phone', p.phone, 'linked', p.party_id IS NOT NULL) FROM public.app_pm_parties p WHERE p.id = pid $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_buildings() RETURNS TABLE(bidx int, id uuid, status text, areas jsonb) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT (substring(q.key FROM '-b-([0-9]+)$'))::int, b.id, b.status, b.common_areas
    FROM public.app_pm_request_keys q JOIN public.app_pm_buildings b ON b.id = q.entity_id
   WHERE q.action = 'building_save' AND q.key LIKE current_setting('seed.tag') || '-b-%' ORDER BY 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_units() RETURNS TABLE(k int, id uuid, building_id uuid, status text, occupancy text, readiness text,
  marketing text, keys_with text, lease_state text, unit_type text, area numeric, running boolean, active_lease boolean)
LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT (substring(q.key FROM '-u-([0-9]+)$'))::int, u.id, u.building_id, u.status, u.occupancy, u.readiness, u.marketing, u.keys_with, u.lease_state,
    coalesce(app_private.pm_unit_facts(u)->>'unit_type', 'شقة'), coalesce((app_private.pm_unit_facts(u)->>'area')::numeric, 120),
    EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.status IN ('approved', 'active')),
    EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.status = 'active')
    FROM public.app_pm_request_keys q JOIN public.app_pm_units u ON u.id = q.entity_id
   WHERE q.action = 'unit_save' AND q.key LIKE current_setting('seed.tag') || '-u-%' ORDER BY 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_owners(uid uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(o.party_id ORDER BY o.share DESC, o.effective_from, o.party_id), '{}') FROM public.app_pm_ownership o
   WHERE o.pm_unit_id = uid AND o.effective_from <= app_private.pm_today() AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today()) $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_tenant(uid uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT lp.party_id FROM public.app_pm_leases l JOIN public.app_pm_lease_parties lp ON lp.lease_id = l.id AND lp.role = 'tenant'
   WHERE l.pm_unit_id = uid AND l.status = 'active' ORDER BY l.starts_on DESC, lp.party_id LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_draft_terms(aid uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT t.id FROM public.app_pm_agreement_terms t WHERE t.agreement_id = aid AND t.status = 'draft' ORDER BY t.effective_from DESC, t.created_at DESC LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_agreement(num text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT a.id FROM public.app_pm_agreements a WHERE lower(a.number) = lower(num) AND a.notes LIKE '%' || current_setting('seed.tag') || ')%' $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_leases() RETURNS TABLE(id uuid, unit uuid, k int, number text, status text, moved_in boolean, moved_out boolean)
LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT l.id, l.pm_unit_id, x.k, l.number, l.status, l.moved_in_at IS NOT NULL, l.moved_out_at IS NOT NULL
    FROM public.app_pm_leases l JOIN pg_temp.pm_seed_units() x ON x.id = l.pm_unit_id WHERE x.status = 'active' ORDER BY l.number $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_inspection(uid uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT i.id FROM public.app_pm_inspections i WHERE i.pm_unit_id = uid AND i.kind = 'routine' AND i.status = 'completed' ORDER BY i.started_at DESC LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_items(iid uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT i.items FROM public.app_pm_inspections i WHERE i.id = iid $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_limit(rid uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT app_private.pm_request_limit(x) FROM public.app_pm_requests x WHERE x.id = rid $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_open_move_out(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT (app_private.pm_open_move_out(uid)).id IS NOT NULL $f$;
-- The existing TEST files that may be linked: those still on file.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_files(kind text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(f.id ORDER BY f.id), '{}') FROM public.files f
   WHERE f.id = ANY(CASE kind WHEN 'image' THEN ARRAY[${uuids(FILES.image)}]::uuid[] ELSE ARRAY[${uuids(FILES.pdf)}]::uuid[] END)
     AND coalesce(f.status, 'active') = 'active' $f$;
-- Records from other workspaces: this run's own first (an earlier module's), then other existing ones.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_ref(kind text, mine_max int, other_max int) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  WITH c AS (
    SELECT r.id, r.created_at, (r.data::text ~ (current_setting('seed.tag') || '([^a-z0-9]|$)')) AS mine
      FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = CASE kind WHEN 'project' THEN 'all_projects' WHEN 'inventory' THEN 'units' ELSE 'clients' END
       AND (kind <> 'inventory' OR NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.inventory_unit_id = r.id AND u.status = 'active'))
       AND (kind <> 'client' OR (coalesce(r.data->>'is_retired', 'false') <> 'true'
         AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties p WHERE p.client_id = r.id AND p.status = 'active'))))
  SELECT coalesce(array_agg(z.id ORDER BY z.o), '{}') FROM (
    (SELECT c.id, row_number() OVER (ORDER BY c.created_at, c.id) AS o FROM c WHERE c.mine ORDER BY c.created_at, c.id LIMIT mine_max)
    UNION ALL
    (SELECT c.id, 1000000 + row_number() OVER (ORDER BY c.created_at, c.id) FROM c WHERE NOT c.mine ORDER BY c.created_at, c.id LIMIT other_max)) z $f$;
-- The shared supplier list (Procurement's): this run's parties first, then existing ones.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_shared() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(p.id ORDER BY (to_jsonb(p)::text ~ (current_setting('seed.tag') || '([^a-z0-9]|$)')) DESC, p.id), '{}')
    FROM public.app_parties p WHERE p.status = 'active' $f$;
-- Money: open dues by day, a lease's deposit held, an owner's balance, and unposted dues of other leases.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_due_groups(lease uuid) RETURNS TABLE(due_on date, open numeric, rent_due uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT d.due_on, sum(d.amount - d.allocated), (array_agg(d.id ORDER BY d.kind = 'rent' DESC, d.id))[1]
    FROM public.app_pm_dues d WHERE d.lease_id = lease AND d.cancelled_at IS NULL AND d.allocated < d.amount AND d.due_on <= app_private.pm_today()
   GROUP BY d.due_on ORDER BY d.due_on $f$;
-- The open dues of one day, as a receipt's chosen allocations (so an overpayment stays as the tenant's credit).
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_day_dues(lease uuid, on_ date) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(jsonb_agg(jsonb_build_object('due_id', d.id, 'amount', d.amount - d.allocated) ORDER BY d.id), '[]'::jsonb) FROM public.app_pm_dues d
   WHERE d.lease_id = lease AND d.cancelled_at IS NULL AND d.allocated < d.amount AND d.due_on = on_ $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_open_left(lease uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = lease AND d.cancelled_at IS NULL AND d.allocated < d.amount) $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_held(lease uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT app_private.pm_deposit_held(lease) $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_available(owner uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT (app_private.pm_owner_position(owner)->>'available')::numeric $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_money_owners() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(z.id ORDER BY z.id), '{}') FROM (SELECT DISTINCT jl.party_id AS id FROM public.app_pm_journal_lines jl
    JOIN public.app_pm_parties p ON p.id = jl.party_id
   WHERE jl.account = 'owner_payable' AND p.email LIKE '%.' || current_setting('seed.tag') || '@example.com') z $f$;
-- The layout: unit k belongs to owner (k * owners / units); each owner's agreement and each unit's lease follow from it.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_owner_ix(k int) RETURNS int LANGUAGE sql IMMUTABLE AS $f$ SELECT (k * ${s.nO}) / ${s.nU} $f$;
-- Rent and bills are posted in every building except the newly handed-over ones (the developer's units, all still empty).
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_money(k int) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$ SELECT (k / ${s.perB}) % 8 <> 2 $f$;
-- The first unposted due that is not on this run's money units (other runs', the company's own, and this run's other buildings):
-- accruing stops the day before it, so nothing outside the money buildings is ever posted.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_foreign_due() RETURNS date LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT min(d.due_on) FROM public.app_pm_dues d WHERE d.cancelled_at IS NULL AND d.posted_journal_id IS NULL AND d.due_on <= app_private.pm_today()
     AND NOT EXISTS (SELECT 1 FROM public.app_pm_leases l JOIN public.app_pm_request_keys q ON q.entity_id = l.pm_unit_id AND q.action = 'unit_save'
       AND q.key LIKE current_setting('seed.tag') || '-u-%' WHERE l.id = d.lease_id AND pg_temp.pm_seed_money((substring(q.key FROM '-u-([0-9]+)$'))::int)) $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_atype(j int) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN x < 70 THEN 'active' WHEN x < 80 THEN 'renewed' WHEN x < 88 THEN 'draft' WHEN x < 92 THEN 'cancelled'
    WHEN x < 96 THEN 'ended' ELSE 'none' END FROM (SELECT (j * 53 + 7) % 100 AS x) z $f$;
-- An active agreement that ends within the notice period: its units take no lease starting later.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_soon(j int) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
  SELECT pg_temp.pm_seed_atype(j) = 'active' AND (j * 41 + 9) % 100 < 8 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_market(j int) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
  SELECT pg_temp.pm_seed_atype(j) IN ('active', 'renewed', 'ended') AND (j * 31 + 3) % 10 <> 0 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_cat(k int) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN pg_temp.pm_seed_atype(pg_temp.pm_seed_owner_ix(k)) NOT IN ('active', 'renewed') OR NOT pg_temp.pm_seed_money(k) THEN 'vacant'
    WHEN x < 40 THEN 'active'
    WHEN x < 45 THEN CASE WHEN pg_temp.pm_seed_soon(pg_temp.pm_seed_owner_ix(k)) THEN 'active' ELSE 'pending' END
    WHEN x < 50 THEN 'draft' WHEN x < 60 THEN 'ended' WHEN x < 65 THEN 'terminated'
    WHEN x < 70 THEN CASE WHEN pg_temp.pm_seed_soon(pg_temp.pm_seed_owner_ix(k)) THEN 'active' ELSE 'cancelled' END
    ELSE 'vacant' END FROM (SELECT (k * 37 + 11) % 100 AS x) z $f$;
-- Writes, as the acting account, through the app's own functions.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_lease_new(unit uuid, tenant uuid, num text, starts date, ends date, rent numeric, cyc text,
  dep numeric, svc numeric, vat numeric, note text) RETURNS uuid LANGUAGE sql VOLATILE AS $f$
  SELECT (public.app_pm_leasing_action('lease_draft', jsonb_build_object('pm_unit_id', unit, 'party_id', tenant, 'number', num,
    'starts_on', starts, 'ends_on', ends, 'annual_rent', rent, 'payment_cycle', cyc, 'deposit', dep, 'service_charge', svc,
    'vat_percent', vat, 'terms_note', note))->>'id')::uuid $f$;
-- 1 submit, 2 approve, 3 type the Ejar number (when given), 4 start.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_lease_go(lease uuid, upto int, ejar text) RETURNS void LANGUAGE plpgsql VOLATILE AS $f$
BEGIN
  IF upto >= 1 THEN PERFORM public.app_pm_leasing_action('version_submit', jsonb_build_object('id', lease)); END IF;
  IF upto >= 2 THEN PERFORM public.app_pm_leasing_action('version_approve', jsonb_build_object('id', lease)); END IF;
  IF upto >= 3 AND ejar IS NOT NULL THEN PERFORM public.app_pm_leasing_action('ejar_record', jsonb_build_object('id', lease, 'ejar_number', ejar)); END IF;
  IF upto >= 4 THEN PERFORM public.app_pm_leasing_action('activate', jsonb_build_object('id', lease)); END IF;
END $f$;
-- The tenant took the keys before the move-in could be recorded: a correction by hand (only when no picture is on file).
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_occupy(unit uuid) RETURNS void LANGUAGE plpgsql VOLATILE AS $f$
BEGIN
  PERFORM public.app_pm_property_action('state_set', jsonb_build_object('id', unit, 'field', 'occupancy', 'value', 'occupied',
    'reason', 'سكن المستأجر واستلم المفاتيح قبل تسجيل معاينة الدخول'));
  PERFORM public.app_pm_property_action('state_set', jsonb_build_object('id', unit, 'field', 'keys_with', 'value', 'tenant',
    'reason', 'المفاتيح مع المستأجر'));
END $f$;
-- An inspection: every item's condition and reading, the picture on each item that needs one, and (finish) completed.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_inspect(unit uuid, lease uuid, kind text, finish boolean, outcome text) RETURNS boolean
LANGUAGE plpgsql VOLATILE AS $f$
DECLARE res jsonb; iid uuid; it jsonb; results jsonb := '{}'::jsonb; img uuid[] := pg_temp.pm_seed_files('image'); n int := 0;
BEGIN
  res := public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', unit, 'lease_id', lease, 'kind', kind));
  iid := (res->>'id')::uuid;
  FOR it IN SELECT x FROM jsonb_array_elements(pg_temp.pm_seed_items(iid)) x LOOP
    n := n + 1;
    results := results || jsonb_build_object(it->>'key', jsonb_build_object(
      'condition', CASE WHEN outcome = 'repair' AND n = 3 THEN 'damaged' WHEN n % 4 = 0 THEN 'fair' ELSE 'good' END,
      'note', CASE WHEN outcome = 'repair' AND n = 3 THEN 'تلف يحتاج إصلاحاً' END,
      'reading', CASE WHEN coalesce((it->>'reading')::boolean, false) THEN lpad((1000 + n * 137 + length(iid::text))::text, 5, '0') END));
    IF finish AND cardinality(img) > 0 AND coalesce((it->>'photo_required')::boolean, false) THEN
      PERFORM public.app_pm_inspection_action('photo_link', jsonb_build_object('id', iid, 'item_key', it->>'key', 'file_id', img[1]));
    END IF;
  END LOOP;
  PERFORM public.app_pm_inspection_action('save', jsonb_build_object('id', iid, 'results', results, 'keys_count', 2,
    'notes', pg_temp.seed_note_ar(CASE kind WHEN 'move_in' THEN 'معاينة الدخول وتسليم المفاتيح.' WHEN 'move_out' THEN 'معاينة الخروج واستلام المفاتيح.' ELSE 'فحص الوحدة.' END)));
  IF finish AND cardinality(img) > 0 THEN
    PERFORM public.app_pm_inspection_action('complete', jsonb_build_object('id', iid, 'outcome', outcome));
    RETURN true;
  END IF;
  RETURN false;
END $f$;
-- The tenant moves in: the move-in inspection completed with its pictures, then the move-in itself.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_move_in(unit uuid, lease uuid) RETURNS void LANGUAGE plpgsql VOLATILE AS $f$
BEGIN
  IF pg_temp.pm_seed_inspect(unit, lease, 'move_in', true, NULL) THEN
    PERFORM public.app_pm_leasing_action('move_in', jsonb_build_object('id', lease));
  ELSE
    PERFORM pg_temp.pm_seed_occupy(unit);
  END IF;
END $f$;
-- A payment received: recorded as evidence, and verified unless it waits for an accountant.
CREATE OR REPLACE FUNCTION pg_temp.pm_seed_pay(lease uuid, amt numeric, on_ date, meth text, rkey text, verify boolean, evidence uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE AS $f$
DECLARE res jsonb;
BEGIN
  res := public.app_pm_rent_action('receipt_record', jsonb_build_object('lease_id', lease, 'amount', amt, 'received_on', least(on_, pg_temp.seed_day(0)), 'method', meth,
    'reference', 'REF-' || right(rkey, 12), 'request_id', rkey, 'evidence', CASE WHEN evidence IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(evidence) END));
  IF verify THEN PERFORM public.app_pm_rent_action('receipt_verify', jsonb_build_object('id', res->>'id')); END IF;
  RETURN (res->>'id')::uuid;
END $f$;
${repairHelper()}`;
}

/** The helpers a part's body calls, with what they call, in definition order, created as the connection's role. */
function head(s, body) {
  const chunks = new Map();
  let pending = [];
  let current = null;
  for (const line of helperText(s).split('\n')) {
    const m = line.match(/^CREATE OR REPLACE FUNCTION pg_temp\.(pm_seed_\w+)\(/);
    if (m) { current = m[1]; chunks.set(current, [...pending, line]); pending = []; }
    else if (line.startsWith('-- ')) pending.push(line);
    else if (current) chunks.get(current).push(line);
  }
  const need = new Set();
  const add = (text) => {
    for (const [, name] of text.matchAll(/pg_temp\.(pm_seed_\w+)\(/g)) {
      if (!need.has(name) && chunks.has(name)) { need.add(name); add(chunks.get(name).join('\n')); }
    }
  };
  add(body);
  if (!need.size) return body;
  return `RESET ROLE;\n${[...chunks.keys()].filter((n) => need.has(n)).map((n) => chunks.get(n).join('\n')).join('\n')}\nSET LOCAL ROLE authenticated;\n${body}`;
}

const STAFF = `ARRAY(SELECT DISTINCT x FROM unnest(pg_temp.seed_members('property') || pg_temp.seed_user('Review · System owner')) x WHERE x IS NOT NULL ORDER BY x)`;

/** Identity type and number for a person (`mix` is the WHEN list choosing the type). */
const personIdentity = (i, mix) => `
    idt := CASE ${mix} END;
    idn := CASE idt WHEN 'national_id' THEN pg_temp.seed_national_id(true) WHEN 'iqama' THEN pg_temp.seed_national_id(false)
      WHEN 'passport' THEN chr(65 + ${i} % 26) || lpad(pg_temp.seed_int(0, 9999999)::text, 7, '0')
      WHEN 'commercial_registration' THEN '10' || lpad(pg_temp.seed_int(0, 99999999)::text, 8, '0')
      WHEN 'other' THEN 'وقف-' || lpad(pg_temp.seed_int(0, 999999)::text, 6, '0') END;`;

/**
 * An organisation's name, phone and e-mail as fake.company shapes them, with its line of business from
 * `kinds` ([ar, en] pairs): the shared pool also has contractors' trades (maintenance, plumbing...), which
 * suit the contractors and not the companies that own or rent units. The word and the line come from the
 * company's number, so no two companies of a run share a name.
 */
const orgOf = (phone, word, kind, kinds) => `(SELECT jsonb_build_object('name_ar', 'شركة ' || (w->>'ar') || ' ' || k.ar, 'name_en', (w->>'en') || ' ' || k.en || ' Co.',
      'phone', pg_temp.seed_phone(${phone}), 'email', 'info.' || lower(w->>'en') || '.' || (${phone}) || '.' || current_setting('seed.tag') || '@example.com')
      FROM (SELECT pg_temp.pm_seed_word(${word}) AS w) z,
        (SELECT (ARRAY[${kinds.map(([a]) => `'${a}'`).join(', ')}])[1 + (${kind}) % ${kinds.length}] AS ar,
                (ARRAY[${kinds.map(([, e]) => `'${e}'`).join(', ')}])[1 + (${kind}) % ${kinds.length}] AS en) k)`;
/** Companies that own units, and companies that rent offices and shops (no line in both lists). */
const OWNER_KINDS = [['للاستثمار', 'Investment'], ['القابضة', 'Holding'], ['للتطوير العقاري', 'Real Estate Development'], ['للاستثمار العقاري', 'Real Estate Investment']];
const TENANT_KINDS = [['للتجارة', 'Trading'], ['للتجارة والاستثمار', 'Trading and Investment'], ['للاستيراد والتصدير', 'Import and Export'],
  ['للاستثمار التجاري', 'Commercial Investment'], ['التجارية', 'Commercial']];

function partiesOwners(s) {
  return `DO $pm$
DECLARE i int; c jsonb; x jsonb; t text; org boolean; idt text; idn text; res jsonb; shared uuid[] := pg_temp.pm_seed_shared();
  trades text[] := ARRAY['سباكة', 'كهرباء', 'تكييف وتبريد', 'نجارة وأبواب', 'دهانات', 'تنظيف', 'مكافحة حشرات', 'صيانة عامة', 'مصاعد', 'عزل وأسطح'];
  notes_ text[] := ARRAY['مالك وحدات، يفضل التواصل عبر البريد.', 'مقيم خارج المملكة، التواصل عبر وكيله.', 'يطلب كشف حساب شهري.',
    'يفضل الاتصال صباحاً.', 'يملك أكثر من وحدة في المبنى.'];
BEGIN
  FOR i IN 0..${s.nC - 1} LOOP
    c := pg_temp.seed_company(${PH.contractor} + i);
    t := trades[1 + i % 10];
    res := public.app_pm_party_action('save', jsonb_build_object('kind', 'organisation', 'name_ar', c->>'name_ar', 'name_en', c->>'name_en',
      'phone', pg_temp.pm_seed_phone_for(${PH.contractor} + i), 'email', c->>'email', 'is_contractor', true, 'trade', t,
      'id_type', CASE WHEN i % 5 <> 4 THEN 'commercial_registration' END,
      'id_number', CASE WHEN i % 5 <> 4 THEN '10' || lpad(pg_temp.seed_int(0, 99999999)::text, 8, '0') END,
      'notes', pg_temp.seed_note_ar('مقاول ' || t || '، يقدّم عرض سعر قبل التنفيذ.')));
    -- The first contractors are on the shared supplier list, so Finance can pay them for company-paid repairs.
    IF i < 3 AND cardinality(shared) > 0 THEN
      PERFORM public.app_pm_contractor_link((res->>'id')::uuid, shared[1 + i % cardinality(shared)]);
    END IF;
  END LOOP;
  FOR i IN 0..${s.nO - 1} LOOP
    org := i % 4 = 3;
    x := CASE WHEN org THEN ${orgOf(`${PH.owner} + i`, 'i / 4', 'i / 4', OWNER_KINDS)} ELSE pg_temp.seed_person(${PH.owner} + i) END;
    ${personIdentity('i', `WHEN org AND i % 8 = 7 THEN 'other' WHEN org THEN 'commercial_registration'
      WHEN i % 20 < 12 THEN 'national_id' WHEN i % 20 < 17 THEN 'iqama' WHEN i % 20 < 19 THEN 'passport'`)}
    PERFORM public.app_pm_party_action('save', jsonb_build_object('kind', CASE WHEN org THEN 'organisation' ELSE 'person' END,
      'name_ar', x->>'name_ar', 'name_en', x->>'name_en', 'phone', CASE WHEN i % 10 = 7 THEN NULL ELSE pg_temp.pm_seed_phone_for(${PH.owner} + i) END, 'email', x->>'email',
      'id_type', idt, 'id_number', idn, 'notes', pg_temp.seed_note_ar(notes_[1 + i % 5])));
  END LOOP;
END $pm$;`;
}

function partiesTenants(s) {
  return `DO $pm$
DECLARE i int; x jsonb; org boolean; idt text; idn text;
  tnotes text[] := ARRAY['موظف، يفضل الدفع بتحويل بنكي.', 'عائلة من خمسة أفراد.', 'يسأل عن تجديد العقد مبكراً.', 'يفضل التواصل عبر واتساب.', 'شركة تستأجر مكتباً أو محلاً لنشاطها.'];
BEGIN
  FOR i IN 0..${s.nT - 1} LOOP
    -- Companies rent offices and shops (the leases give them only those); people rent homes.
    org := i % 7 = 6;
    x := CASE WHEN org THEN ${orgOf(`${PH.tenant} + i`, '(i / 7) * 4 + 2', 'i / 7', TENANT_KINDS)} ELSE pg_temp.seed_person(${PH.tenant} + i) END;
    ${personIdentity('i', `WHEN org THEN 'commercial_registration' WHEN i % 10 < 5 THEN 'national_id' WHEN i % 10 < 9 THEN 'iqama' ELSE 'passport'`)}
    PERFORM public.app_pm_party_action('save', jsonb_build_object('kind', CASE WHEN org THEN 'organisation' ELSE 'person' END,
      'name_ar', x->>'name_ar', 'name_en', x->>'name_en', 'phone', pg_temp.pm_seed_phone_for(${PH.tenant} + i), 'email', x->>'email',
      'id_type', idt, 'id_number', idn, 'notes', pg_temp.seed_note_ar(CASE WHEN org THEN tnotes[5] ELSE tnotes[1 + i % 4] END)));
  END LOOP;
  FOR i IN 0..${s.nG - 1} LOOP
    x := pg_temp.seed_person(${PH.guarantor} + i);
    ${personIdentity('i', `WHEN i % 4 < 3 THEN 'national_id' ELSE 'iqama'`)}
    PERFORM public.app_pm_party_action('save', jsonb_build_object('kind', 'person', 'name_ar', x->>'name_ar', 'name_en', x->>'name_en',
      'phone', CASE WHEN i % 7 = 3 THEN NULL ELSE pg_temp.pm_seed_phone_for(${PH.guarantor} + i) END, 'email', x->>'email', 'id_type', idt, 'id_number', idn,
      'notes', pg_temp.seed_note_ar('كفيل أو ممثل لمستأجر.')));
  END LOOP;
END $pm$;`;
}

function partiesApplicantsBuyers(s) {
  return `DO $pm$
DECLARE i int; x jsonb; idt text; idn text; res jsonb; clients uuid[];
BEGIN
  FOR i IN 0..${s.nA - 1} LOOP
    x := pg_temp.seed_person(${PH.applicant} + i);
    ${personIdentity('i', `WHEN i % 4 = 0 THEN 'national_id' WHEN i % 4 = 1 THEN 'iqama'`)}
    PERFORM public.app_pm_party_action('save', jsonb_build_object('kind', 'person', 'name_ar', x->>'name_ar', 'name_en', x->>'name_en',
      'phone', pg_temp.pm_seed_phone_for(${PH.applicant} + i), 'email', x->>'email', 'id_type', idt, 'id_number', idn, 'notes', pg_temp.seed_note_ar('يبحث عن وحدة للإيجار.')));
  END LOOP;
  -- Buyers: people linked to Sales clients (this run's clients first, else existing ones), through the People page's link.
  clients := pg_temp.pm_seed_ref('client', ${s.nBuy}, ${s.nBuy});
  FOR i IN 0..least(${s.nBuy}, cardinality(clients)) - 1 LOOP
    x := pg_temp.seed_person(${PH.buyer} + i);
    res := public.app_pm_party_action('save', jsonb_build_object('kind', 'person', 'name_ar', x->>'name_ar', 'name_en', x->>'name_en',
      'phone', pg_temp.pm_seed_phone_for(${PH.buyer} + i), 'email', x->>'email', 'notes', pg_temp.seed_note_ar('مشترٍ لدى المبيعات.')));
    PERFORM public.app_pm_party_action('link_client', jsonb_build_object('id', res->>'id', 'client_id', clients[i + 1]));
  END LOOP;
END $pm$;`;
}

function buildingsPart(s, code) {
  return `DO $pm$
DECLARE i int; nm jsonb; d jsonb; city jsonb; comm boolean; villas boolean; kar text; ken text; areas jsonb; res jsonb; riyadh boolean;
  projs uuid[] := pg_temp.pm_seed_ref('project', 8, 8); mg uuid[] := ${STAFF};
BEGIN
  FOR i IN 0..${s.nB} LOOP
    nm := pg_temp.seed_pool('project'); d := pg_temp.seed_pool('district');
    city := CASE WHEN i % 4 = 3 THEN pg_temp.seed_pool('city') ELSE '{"ar": "الرياض", "en": "Riyadh"}'::jsonb END;
    riyadh := city->>'en' = 'Riyadh';
    comm := i % 5 = 3; villas := NOT comm AND i % 6 = 5;
    kar := CASE WHEN comm THEN 'مركز' WHEN villas THEN 'مجمع فلل' WHEN i % 3 = 0 THEN 'برج' ELSE 'عمارة' END;
    ken := CASE WHEN comm THEN 'Business Centre' WHEN villas THEN 'Villas' WHEN i % 3 = 0 THEN 'Tower' ELSE 'Building' END;
    areas := CASE WHEN comm THEN '[{"key": "area_1", "label_ar": "الردهة", "label_en": "Lobby"}, {"key": "area_2", "label_ar": "المصاعد", "label_en": "Lifts"}, {"key": "area_3", "label_ar": "المواقف", "label_en": "Parking"}]'::jsonb
      WHEN villas THEN '[{"key": "area_1", "label_ar": "البوابة", "label_en": "Gate"}, {"key": "area_2", "label_ar": "الحديقة", "label_en": "Garden"}, {"key": "area_3", "label_ar": "المسبح", "label_en": "Pool"}]'::jsonb
      ELSE '[{"key": "area_1", "label_ar": "المدخل", "label_en": "Entrance"}, {"key": "area_2", "label_ar": "المصعد", "label_en": "Lift"}, {"key": "area_3", "label_ar": "السطح", "label_en": "Roof"}]'::jsonb END;
    res := public.app_pm_property_action('building_save', jsonb_build_object(
      'name_ar', kar || ' ' || (nm->>'ar') || ' ' || (i + 1), 'name_en', (nm->>'en') || ' ' || ken || ' ' || (i + 1),
      'building_number', '${code}' || lpad((i + 1)::text, 2, '0'), 'city', city->>'ar', 'district', d->>'ar',
      'address', 'شارع ' || (nm->>'ar') || '، حي ' || (d->>'ar'),
      'latitude', CASE WHEN riyadh AND i % 3 <> 2 THEN round((24.70 + random() * 0.15)::numeric, 6) END,
      'longitude', CASE WHEN riyadh AND i % 3 <> 2 THEN round((46.58 + random() * 0.15)::numeric, 6) END,
      'project_id', CASE WHEN i % 5 < 3 AND cardinality(projs) > 0 THEN projs[1 + i % cardinality(projs)] END,
      'manager_user_id', CASE WHEN i % 12 = 11 THEN NULL ELSE mg[1 + i % cardinality(mg)] END,
      'common_areas', areas, 'notes', pg_temp.seed_note_ar(CASE WHEN comm THEN 'مبنى مكاتب ومحلات.' WHEN villas THEN 'مجمع فلل سكنية.' ELSE 'مبنى سكني.' END),
      'request_key', pg_temp.seed_tag() || '-b-' || i, 'duplicate_reason', 'مبنى مستقل في بيانات تجريبية'));
    -- The last one left management: archived with its reason.
    IF i = ${s.nB} THEN
      PERFORM public.app_pm_property_action('building_archive', jsonb_build_object('id', res->>'id', 'reason', 'باع المالك المبنى وخرج من الإدارة'));
    END IF;
  END LOOP;
END $pm$;`;
}

function unitsPart(s, b0, b1, first) {
  return `DO $pm$
DECLARE b record; p int; k int; j int; ut text; fl int; num text; ar numeric; beds int; mgr uuid; nomgr boolean; comm boolean; villas boolean;
  inv uuid[]; inv_i int := 0; invu uuid; res jsonb; uid uuid; o1 uuid; o2 uuid; o3 uuid; i2 int; i3 int; since date; sh int[];
  mg uuid[] := ${STAFF}; owners uuid[] := pg_temp.pm_seed_parties(${PH.owner}, ${PH.tenant - 1}); n int;
  img uuid[] := pg_temp.pm_seed_files('image'); pdf uuid[] := pg_temp.pm_seed_files('pdf');
BEGIN
  n := cardinality(owners);
  inv := pg_temp.pm_seed_ref('inventory', 300, ${first ? s.nInvOther : 0});
  FOR b IN SELECT * FROM pg_temp.pm_seed_buildings() WHERE bidx >= ${b0} AND bidx < ${b1} AND bidx < ${s.nB} ORDER BY bidx LOOP
    nomgr := b.bidx % 12 = 11; comm := b.bidx % 5 = 3; villas := NOT comm AND b.bidx % 6 = 5;
    FOR p IN 0..${s.perB - 1} LOOP
      k := b.bidx * ${s.perB} + p;
      fl := 1 + p / 2;
      ut := CASE WHEN comm AND p % 3 = 0 THEN 'محل' WHEN comm THEN 'مكتب' WHEN villas THEN 'فيلا'
        WHEN k % 9 = 4 THEN 'استوديو' WHEN k % 9 = 7 THEN 'دوبلكس' ELSE 'شقة' END;
      num := CASE WHEN ut = 'محل' THEN 'G' || lpad((p + 1)::text, 2, '0') WHEN ut = 'فيلا' THEN 'V' || lpad((p + 1)::text, 2, '0')
        ELSE (fl * 100 + p % 2 + 1)::text END;
      ar := CASE ut WHEN 'محل' THEN pg_temp.seed_amount(40, 150, 5) WHEN 'مكتب' THEN pg_temp.seed_amount(60, 300, 5) WHEN 'فيلا' THEN pg_temp.seed_amount(300, 500, 10)
        WHEN 'استوديو' THEN pg_temp.seed_amount(40, 70, 5) WHEN 'دوبلكس' THEN pg_temp.seed_amount(220, 320, 10) ELSE pg_temp.seed_amount(90, 220, 5) END;
      beds := CASE ut WHEN 'محل' THEN NULL WHEN 'مكتب' THEN NULL WHEN 'استوديو' THEN 0 WHEN 'دوبلكس' THEN pg_temp.seed_int(4, 5)
        WHEN 'فيلا' THEN pg_temp.seed_int(4, 6) ELSE pg_temp.seed_int(2, 4) END;
      mgr := CASE WHEN nomgr THEN NULL WHEN k % 4 = 2 THEN mg[1 + k % cardinality(mg)] END;
      -- A newly handed-over building: half its units are the developer's units from the inventory. It has no rent or bills yet
      -- (posted money keeps a unit for good, and the inventory's own removal needs it gone).
      invu := NULL;
      IF k % 2 = 1 AND NOT pg_temp.pm_seed_money(k) AND inv_i < cardinality(inv) THEN inv_i := inv_i + 1; invu := inv[inv_i]; END IF;
      res := public.app_pm_property_action('unit_save',
        CASE WHEN invu IS NOT NULL THEN jsonb_build_object('inventory_unit_id', invu)
          ELSE jsonb_build_object('label', ut || ' ' || num, 'unit_number', num, 'floor', CASE WHEN ut = 'محل' THEN 'G' WHEN ut = 'فيلا' THEN NULL ELSE fl::text END,
            'area', ar, 'bedrooms', beds, 'unit_type', ut) END
        || jsonb_build_object('building_id', b.id, 'manager_user_id', mgr, 'confirm_no_manager', nomgr,
          'request_key', pg_temp.seed_tag() || '-u-' || k, 'duplicate_reason', 'وحدة مستقلة في بيانات تجريبية'));
      uid := (res->>'id')::uuid;
      IF k % 10 = 0 AND cardinality(img) > 0 THEN
        PERFORM public.app_pm_property_action('file_link', jsonb_build_object('id', uid, 'file_id', img[1], 'kind', 'photo'));
      END IF;
      -- Ownership: one owner mostly, shared by two or three, and some bought from an earlier owner.
      j := pg_temp.pm_seed_owner_ix(k);
      o1 := owners[1 + j];
      i2 := (j + 1 + k % (n - 1)) % n; o2 := owners[1 + i2];
      i3 := (i2 + 1) % n; IF i3 = j THEN i3 := (i2 + 2) % n; END IF; o3 := owners[1 + i3];
      IF (k * 17 + 3) % 100 < 8 THEN
        res := public.app_pm_property_action('ownership_add', jsonb_build_object('id', uid, 'party_id', o2, 'share', 100,
          'effective_from', pg_temp.seed_day(-1500 + k % 100), 'note', 'المالك السابق حسب الصك'));
        PERFORM public.app_pm_property_action('ownership_end', jsonb_build_object('id', uid, 'ownership_id', res->>'id',
          'effective_to', pg_temp.seed_day(-821), 'reason', 'بيعت الوحدة ونُقل الصك'));
        PERFORM public.app_pm_property_action('ownership_add', jsonb_build_object('id', uid, 'party_id', o1, 'share', 100,
          'effective_from', pg_temp.seed_day(-820), 'note', 'المالك الحالي بعد الشراء',
          'evidence_file_id', CASE WHEN cardinality(pdf) > 0 THEN pdf[1 + k % cardinality(pdf)] END));
      ELSE
        since := pg_temp.seed_day(-1300 + (k * 7) % 200);
        sh := CASE WHEN (k * 23 + 5) % 100 < 5 THEN ARRAY[50, 25, 25]
          WHEN (k * 23 + 5) % 100 < 22 THEN CASE k % 3 WHEN 0 THEN ARRAY[50, 50] WHEN 1 THEN ARRAY[60, 40] ELSE ARRAY[75, 25] END
          ELSE ARRAY[100] END;
        PERFORM public.app_pm_property_action('ownership_add', jsonb_build_object('id', uid, 'party_id', o1, 'share', sh[1],
          'effective_from', since, 'note', CASE WHEN cardinality(sh) > 1 THEN 'حصة في صك مشترك' ELSE 'حسب الصك' END,
          'evidence_file_id', CASE WHEN k % 5 = 0 AND cardinality(pdf) > 0 THEN pdf[1 + k % cardinality(pdf)] END));
        IF cardinality(sh) > 1 THEN
          res := public.app_pm_property_action('ownership_add', jsonb_build_object('id', uid, 'party_id', o2, 'share', sh[2],
            'effective_from', since, 'note', 'حصة في صك مشترك'));
          IF cardinality(sh) = 2 AND k % 9 = 0 THEN
            PERFORM public.app_pm_property_action('ownership_end', jsonb_build_object('id', uid, 'ownership_id', res->>'id',
              'effective_to', pg_temp.seed_day(-400), 'reason', 'تنازل الشريك عن حصته'));
          END IF;
        END IF;
        IF cardinality(sh) > 2 THEN
          PERFORM public.app_pm_property_action('ownership_add', jsonb_build_object('id', uid, 'party_id', o3, 'share', sh[3],
            'effective_from', since, 'note', 'حصة إرث'));
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $pm$;`;
}

function agreementsPart(s, run) {
  return `DO $pm$
DECLARE j int; t text; us uuid[]; terms jsonb; s1 date; s2 date; e2 date; res jsonb; aid uuid; num text; x int; tid uuid;
  owners uuid[] := pg_temp.pm_seed_parties(${PH.owner}, ${PH.tenant - 1}); pdf uuid[] := pg_temp.pm_seed_files('pdf');
  fees numeric[] := ARRAY[5, 7.5, 8, 10, 6]; lims numeric[] := ARRAY[500, 1000, 1500, 2000, 3000]; reserves numeric[] := ARRAY[0, 500, 1000, 2000];
BEGIN
  FOR j IN 0..${s.nO - 1} LOOP
    t := pg_temp.pm_seed_atype(j);
    SELECT coalesce(array_agg(u.id ORDER BY u.k), '{}') INTO us FROM pg_temp.pm_seed_units() u WHERE u.status = 'active' AND pg_temp.pm_seed_owner_ix(u.k) = j;
    IF t = 'none' OR cardinality(us) = 0 THEN CONTINUE; END IF;
    -- A fee on rent collected carries VAT; only a fixed fee is sometimes written without it.
    terms := jsonb_build_object('fee_basis', CASE WHEN j % 10 < 7 THEN 'percent_of_collected' WHEN j % 10 < 9 THEN 'fixed_monthly' ELSE 'none' END,
      'fee_percent', fees[1 + j % 5], 'fee_fixed', 500 + (j % 9) * 250, 'vat_percent', CASE WHEN j % 10 = 8 THEN NULL ELSE 15 END,
      'can_collect_rent', j % 7 <> 5, 'can_sign_leases', true, 'can_market', (j * 31 + 3) % 10 <> 0,
      'repair_limit', lims[1 + j % 5], 'reserve_amount', reserves[1 + j % 4]);
    num := 'MA-${run}-' || lpad((j + 1)::text, 3, '0');
    s2 := pg_temp.seed_day(-900 + (j * 13) % 120);
    -- Renewed: the first agreement ran and ended the day before the one in force.
    IF t = 'renewed' THEN
      s1 := pg_temp.seed_day(-1050 + j % 30); s2 := pg_temp.seed_day(-760 + j % 20);
      res := public.app_pm_agreement_action('save', jsonb_build_object('number', num || '-A', 'owner_party_id', owners[1 + j], 'starts_on', s1,
        'units', to_jsonb(us), 'notes', pg_temp.seed_note_ar('الاتفاقية الأولى قبل التجديد.'), 'terms', terms || '{"fee_percent": 10, "fee_fixed": 1000}'::jsonb));
      aid := (res->>'id')::uuid;
      PERFORM public.app_pm_agreement_action('terms_approve', jsonb_build_object('id', aid, 'terms_id', pg_temp.pm_seed_draft_terms(aid)));
      PERFORM public.app_pm_agreement_action('activate', jsonb_build_object('id', aid));
      PERFORM public.app_pm_agreement_action('end', jsonb_build_object('id', aid, 'ends_on', s2 - 1, 'reason', 'جُدّدت الاتفاقية بشروط جديدة'));
    END IF;
    e2 := CASE WHEN pg_temp.pm_seed_soon(j) THEN pg_temp.seed_day(5 + j % 20)
      WHEN (j * 41 + 9) % 100 < 40 THEN s2 + 1825 END;
    res := public.app_pm_agreement_action('save', jsonb_build_object('number', num, 'owner_party_id', owners[1 + j], 'starts_on', s2, 'ends_on', e2,
      'units', to_jsonb(us), 'notes', pg_temp.seed_note_ar(CASE t WHEN 'draft' THEN 'بانتظار توقيع المالك.' WHEN 'cancelled' THEN 'لم تكتمل.'
        ELSE 'إدارة وتأجير وتحصيل.' END), 'terms', terms,
      'signed_file_id', CASE WHEN t IN ('active', 'renewed', 'ended') AND cardinality(pdf) > 0 THEN pdf[1 + j % cardinality(pdf)] END));
    aid := (res->>'id')::uuid;
    IF t IN ('active', 'renewed', 'ended') THEN
      PERFORM public.app_pm_agreement_action('terms_approve', jsonb_build_object('id', aid, 'terms_id', pg_temp.pm_seed_draft_terms(aid)));
      PERFORM public.app_pm_agreement_action('activate', jsonb_build_object('id', aid));
      -- A fee change: waiting for approval, approved from a later day, or rejected.
      x := (j * 19 + 1) % 10;
      IF x < 4 AND (e2 IS NULL OR e2 > pg_temp.seed_day(120)) THEN
        res := public.app_pm_agreement_action('terms_add', terms || jsonb_build_object('id', aid, 'effective_from', pg_temp.seed_day(15 + j % 40),
          'fee_percent', fees[1 + (j + 2) % 5], 'fee_fixed', 750 + (j % 7) * 250));
        tid := (res->>'id')::uuid;
        IF x = 2 THEN PERFORM public.app_pm_agreement_action('terms_approve', jsonb_build_object('id', aid, 'terms_id', tid));
        ELSIF x = 3 THEN PERFORM public.app_pm_agreement_action('terms_reject', jsonb_build_object('id', aid, 'terms_id', tid,
          'reason', 'الرسوم المقترحة أعلى من المتفق عليه مع المالك'));
        END IF;
      END IF;
    ELSIF t = 'draft' AND j % 2 = 0 THEN
      -- Sent to Legal for review (a hand-off that stays); one in three withdrawn again.
      res := public.app_pm_agreement_review_action('send', jsonb_build_object('agreement_id', aid));
      IF j % 6 = 0 THEN
        PERFORM public.app_pm_agreement_review_action('withdraw', jsonb_build_object('agreement_id', aid, 'handoff_id', res->>'handoff_id',
          'reason', 'أُرسلت قبل اكتمال المرفقات'));
      END IF;
    ELSIF t = 'cancelled' THEN
      PERFORM public.app_pm_agreement_action('cancel', jsonb_build_object('id', aid, 'reason', 'لم يوقّع المالك الاتفاقية'));
    END IF;
  END LOOP;
END $pm$;`;
}

function leasesPart(s, run, k0, k1) {
  const num = (m) => `'L-${run}-' || lpad((${m})::text, 4, '0')`;
  const ejar = (m) => `'T${run}-' || lpad((${m})::text, 5, '0')`;
  return `DO $pm$
DECLARE r record; c text; m int; tn uuid; lid uuid; hl uuid; st date; en date; he date; hs date; mo int; rent numeric; cyc text; dep numeric; svc numeric;
  vat numeric; note text; x int; comm boolean; pdf uuid[] := pg_temp.pm_seed_files('pdf');
  people uuid[] := pg_temp.pm_seed_parties_of(${PH.tenant}, ${PH.guarantor - 1}, 'person'); firms uuid[] := pg_temp.pm_seed_parties_of(${PH.tenant}, ${PH.guarantor - 1}, 'organisation');
  guars uuid[] := pg_temp.pm_seed_parties(${PH.guarantor}, ${PH.applicant - 1});
  notes_ text[] := ARRAY['يلتزم المستأجر بالصيانة البسيطة.', 'لا يجوز التأجير من الباطن.', 'تشمل الأجرة موقف سيارة واحد.', 'التجديد بموافقة الطرفين قبل 60 يوماً.'];
  ends_ text[] := ARRAY['انتهت مدة العقد ولم يجدده المستأجر', 'انتقل المستأجر إلى مدينة أخرى', 'اشترى المستأجر منزلاً'];
  terms_ text[] := ARRAY['إخلاء مبكر بطلب المستأجر', 'إخلال المستأجر بشروط العقد', 'اتفاق الطرفين على الإنهاء'];
  cancels_ text[] := ARRAY['انسحب المستأجر قبل التوقيع', 'لم يكتمل سداد الدفعة الأولى', 'طلب المالك إلغاء الحجز'];
  outcomes_ text[] := ARRAY['ready', 'cleaning', 'repair'];
BEGIN
  FOR r IN SELECT * FROM pg_temp.pm_seed_units() WHERE status = 'active' AND k >= ${k0} AND k < ${k1} ORDER BY k LOOP
    c := pg_temp.pm_seed_cat(r.k);
    IF c = 'vacant' THEN CONTINUE; END IF;
    comm := r.unit_type IN ('مكتب', 'محل');
    rent := greatest(12000, round(r.area * (CASE r.unit_type WHEN 'محل' THEN 900 WHEN 'مكتب' THEN 650 WHEN 'استوديو' THEN 480 WHEN 'دوبلكس' THEN 330
      WHEN 'فيلا' THEN 280 ELSE 380 END) * (0.85 + random() * 0.3) / 500) * 500);
    cyc := CASE WHEN comm THEN (ARRAY['quarterly', 'annual', 'semiannual'])[1 + r.k % 3]
      ELSE (ARRAY['monthly', 'monthly', 'quarterly', 'quarterly', 'quarterly', 'semiannual', 'semiannual', 'semiannual', 'semiannual', 'annual'])[1 + r.k % 10] END;
    dep := CASE WHEN comm THEN round(rent * 0.1 / 500) * 500 ELSE greatest(1000, round(rent * 0.05 / 500) * 500) END;
    svc := (ARRAY[0, 1500, 2500])[1 + r.k % 3];
    vat := CASE WHEN comm THEN 15 END;
    note := notes_[1 + r.k % 4];
    -- People rent the homes; companies rent most offices and shops, people the rest.
    m := r.k * 3 + 1;
    tn := CASE WHEN comm AND cardinality(firms) > 0 AND r.k % 3 <> 2 THEN firms[1 + (r.k * 5) % cardinality(firms)]
      ELSE people[1 + (r.k * 7) % cardinality(people)] END;
    IF c = 'active' THEN
      st := pg_temp.seed_day(-(20 + (r.k * 29) % 320));
      mo := CASE WHEN r.k % 10 = 0 THEN 24 WHEN r.k % 10 = 5 THEN 6 ELSE 12 END;
      -- An earlier tenant's lease that ran its course before this one: moved in, ended, moved out and inspected.
      IF r.k % 4 = 1 THEN
        he := st - 5 - r.k % 20; hs := (he + 1 - interval '12 months')::date;
        hl := pg_temp.pm_seed_lease_new(r.id, CASE WHEN comm AND cardinality(firms) > 1 AND r.k % 3 <> 2 THEN firms[1 + (r.k * 5 + 1) % cardinality(firms)]
          ELSE people[1 + (r.k * 7 + cardinality(people) / 2) % cardinality(people)] END, ${num('m - 1')}, hs, he, round(rent * 0.95 / 500) * 500, cyc, dep, svc, vat, note);
        PERFORM pg_temp.pm_seed_lease_go(hl, 4, ${ejar('m - 1')});
        PERFORM pg_temp.pm_seed_move_in(r.id, hl);
        PERFORM public.app_pm_leasing_action('end', jsonb_build_object('id', hl, 'ended_on', he, 'reason', ends_[1 + r.k % 3]));
        PERFORM public.app_pm_leasing_action('move_out', jsonb_build_object('id', hl, 'keys_returned', true));
        PERFORM pg_temp.pm_seed_inspect(r.id, hl, 'move_out', true, 'ready');
      END IF;
      en := (st + make_interval(months => mo))::date - 1;
      lid := pg_temp.pm_seed_lease_new(r.id, tn, ${num('m')}, st, en, rent, cyc, dep, svc, vat, note);
      PERFORM pg_temp.pm_seed_lease_go(lid, 4, ${ejar('m')});
      -- One in seven: the lease runs but the tenant's move-in is still to be recorded.
      IF r.k % 7 <> 4 THEN PERFORM pg_temp.pm_seed_move_in(r.id, lid); END IF;
      IF r.k % 4 = 0 AND cardinality(pdf) > 0 THEN
        PERFORM public.app_pm_leasing_action('file_link', jsonb_build_object('id', lid, 'file_id', pdf[1 + r.k % cardinality(pdf)], 'kind', 'contract'));
      END IF;
      -- A short term that ran out while the tenant stayed on: renewed for a year from its end, as an approved new version,
      -- so no running lease is past its end date (Today lists only those ending within the notice days).
      IF en < pg_temp.seed_day(0) THEN
        en := (en + 1 + interval '12 months')::date - 1;
        PERFORM public.app_pm_leasing_action('version_save', jsonb_build_object('id', lid, 'starts_on', st, 'ends_on', en, 'annual_rent', rent,
          'payment_cycle', cyc, 'deposit', dep, 'service_charge', svc, 'vat_percent', vat, 'terms_note', note, 'reason', 'تجديد العقد سنة بعد انتهاء مدته'));
        PERFORM pg_temp.pm_seed_lease_go(lid, 2, NULL);
      END IF;
      -- Amendments: a new version approved, rejected, waiting, or still a draft.
      IF r.k % 6 = 3 THEN
        PERFORM public.app_pm_leasing_action('version_save', jsonb_build_object('id', lid, 'starts_on', st,
          'ends_on', CASE WHEN r.k % 12 = 3 THEN (en + interval '12 months')::date ELSE en END, 'annual_rent', round(rent * 1.05 / 500) * 500,
          'payment_cycle', cyc, 'deposit', dep, 'service_charge', svc, 'vat_percent', vat, 'terms_note', note,
          'reason', CASE WHEN r.k % 12 = 3 THEN 'تمديد العقد سنة إضافية' ELSE 'زيادة سنوية متفق عليها' END));
        PERFORM public.app_pm_leasing_action('version_submit', jsonb_build_object('id', lid));
        x := (r.k / 6) % 4;
        IF x < 2 THEN PERFORM public.app_pm_leasing_action('version_approve', jsonb_build_object('id', lid));
        ELSIF x = 2 THEN PERFORM public.app_pm_leasing_action('version_reject', jsonb_build_object('id', lid, 'reason', 'لم يوافق المالك على الزيادة'));
        END IF;
      ELSIF r.k % 12 = 9 THEN
        PERFORM public.app_pm_leasing_action('version_save', jsonb_build_object('id', lid, 'starts_on', st, 'ends_on', en,
          'annual_rent', rent, 'payment_cycle', 'monthly', 'deposit', dep, 'service_charge', svc, 'vat_percent', vat, 'terms_note', note,
          'reason', 'طلب المستأجر الدفع شهرياً'));
      END IF;
    ELSIF c = 'pending' THEN
      st := pg_temp.seed_day(5 + (r.k * 3) % 55); en := (st + interval '12 months')::date - 1;
      lid := pg_temp.pm_seed_lease_new(r.id, tn, ${num('m')}, st, en, rent, cyc, dep, svc, vat, note);
      PERFORM pg_temp.pm_seed_lease_go(lid, 3, CASE WHEN r.k % 2 = 0 THEN ${ejar('m')} END);
    ELSIF c = 'draft' THEN
      st := pg_temp.seed_day(10 + r.k % 35); en := (st + interval '12 months')::date - 1;
      lid := pg_temp.pm_seed_lease_new(r.id, tn, ${num('m')}, st, en, rent, cyc, dep, svc, vat, note);
      x := r.k % 5;
      IF x >= 2 THEN PERFORM public.app_pm_leasing_action('version_submit', jsonb_build_object('id', lid)); END IF;
      IF x = 4 THEN
        PERFORM public.app_pm_leasing_action('version_reject', jsonb_build_object('id', lid, 'reason', 'الإيجار أقل من السعر المعتمد للوحدة'));
        PERFORM public.app_pm_leasing_action('version_save', jsonb_build_object('id', lid, 'starts_on', st, 'ends_on', en,
          'annual_rent', round(rent * 1.08 / 500) * 500, 'payment_cycle', cyc, 'deposit', dep, 'service_charge', svc, 'vat_percent', vat,
          'terms_note', note, 'reason', 'تعديل الإيجار بعد الرفض'));
      END IF;
    ELSIF c IN ('ended', 'terminated') THEN
      st := CASE WHEN c = 'ended' THEN pg_temp.seed_day(-(400 + (r.k * 11) % 300)) ELSE pg_temp.seed_day(-(100 + (r.k * 7) % 250)) END;
      en := (st + interval '12 months')::date - 1;
      lid := pg_temp.pm_seed_lease_new(r.id, tn, ${num('m')}, st, en, rent, cyc, dep, svc, vat, note);
      PERFORM pg_temp.pm_seed_lease_go(lid, 4, ${ejar('m')});
      PERFORM pg_temp.pm_seed_move_in(r.id, lid);
      IF c = 'ended' THEN
        PERFORM public.app_pm_leasing_action('end', jsonb_build_object('id', lid, 'ended_on', en, 'reason', ends_[1 + r.k % 3]));
      ELSE
        PERFORM public.app_pm_leasing_action('terminate', jsonb_build_object('id', lid, 'ended_on', pg_temp.seed_day(-(3 + r.k % 50)), 'reason', terms_[1 + r.k % 3]));
      END IF;
      -- Moved out with the keys (some tenants still there), then the move-out inspection: done, waiting for its pictures, or not yet.
      IF (c = 'ended' AND r.k % 10 <> 3) OR (c = 'terminated' AND r.k % 3 <> 0) THEN
        PERFORM public.app_pm_leasing_action('move_out', jsonb_build_object('id', lid, 'keys_returned', true));
        x := r.k % 10;
        IF x < 6 THEN PERFORM pg_temp.pm_seed_inspect(r.id, lid, 'move_out', true, outcomes_[1 + r.k % 3]);
        ELSIF x < 8 THEN PERFORM pg_temp.pm_seed_inspect(r.id, lid, 'move_out', false, NULL);
        END IF;
      END IF;
    ELSIF c = 'cancelled' THEN
      st := pg_temp.seed_day(10 + r.k % 30); en := (st + interval '12 months')::date - 1;
      lid := pg_temp.pm_seed_lease_new(r.id, tn, ${num('m')}, st, en, rent, cyc, dep, svc, vat, note);
      IF r.k % 2 = 0 THEN PERFORM pg_temp.pm_seed_lease_go(lid, 2, NULL); END IF;
      PERFORM public.app_pm_leasing_action('cancel', jsonb_build_object('id', lid, 'reason', cancels_[1 + r.k % 3]));
    END IF;
    -- A guarantor on some live leases, and a representative for a company tenant.
    IF c IN ('active', 'pending', 'draft') THEN
      IF r.k % 5 = 2 THEN
        PERFORM public.app_pm_leasing_action('party_add', jsonb_build_object('id', lid, 'party_id', guars[1 + (r.k / 5) % cardinality(guars)], 'role', 'guarantor'));
      END IF;
      IF tn = ANY(firms) THEN
        PERFORM public.app_pm_leasing_action('party_add', jsonb_build_object('id', lid, 'party_id', guars[1 + (r.k / 5 + 7) % cardinality(guars)], 'role', 'representative'));
      END IF;
    END IF;
  END LOOP;
END $pm$;`;
}

/** Rent: schedules, the books, payments and what goes wrong with them, deposits and openings. */
function rentPart(s, k0, k1) {
  return `DO $pm$
DECLARE r record; g record; n int; idx int; q int; j int; meth text; amt numeric; last_amt numeric; rid uuid; last_rid uuid; last_due uuid; fd date; res jsonb; held numeric;
  pdf uuid[] := pg_temp.pm_seed_files('pdf'); img uuid[] := pg_temp.pm_seed_files('image'); rk text;
  meths text[] := ARRAY['bank_transfer', 'bank_transfer', 'bank_transfer', 'sadad', 'bank_transfer', 'cash', 'cheque', 'bank_transfer', 'pos', 'ejar'];
BEGIN
  -- The rent schedule of every lease with an approved version (not a lease ended early).
  FOR r IN SELECT * FROM pg_temp.pm_seed_leases() WHERE k >= ${k0} AND k < ${k1} AND pg_temp.pm_seed_money(k) AND status IN ('approved', 'active', 'ended') ORDER BY number LOOP
    PERFORM public.app_pm_rent_action('schedule', jsonb_build_object('lease_id', r.id));
  END LOOP;
  -- Rent fallen due goes into the books, up to the day before any other lease's unposted due.
  fd := pg_temp.pm_seed_foreign_due();
  IF fd IS NULL THEN PERFORM public.app_pm_finance_action('accrue_dues', '{}'::jsonb);
  ELSE PERFORM public.app_pm_finance_action('accrue_dues', jsonb_build_object('until', fd - 1)); END IF;
  -- Payments. About one running lease in eight is behind (q = k % 40): the last instalment unpaid with a promise (6), the last two
  -- unpaid with a broken promise and old arrears (16), half the last one paid with a dispute (7, 27), or paid but the receipt
  -- not verified yet (9). Everyone else is paid up, some after a bounced cheque (11) or with a credit left over (13, 33).
  FOR r IN SELECT * FROM pg_temp.pm_seed_leases() WHERE k >= ${k0} AND k < ${k1} AND pg_temp.pm_seed_money(k) AND status IN ('active', 'ended') ORDER BY number LOOP
    j := pg_temp.pm_seed_owner_ix(r.k);
    q := r.k % 40;
    -- The owner keeps the rent himself where the office does not collect it.
    meth := CASE WHEN j % 7 = 5 THEN 'owner_direct' ELSE meths[1 + r.k % 10] END;
    SELECT count(*) INTO n FROM pg_temp.pm_seed_due_groups(r.id);
    idx := 0; last_rid := NULL; last_due := NULL; last_amt := NULL;
    FOR g IN SELECT * FROM pg_temp.pm_seed_due_groups(r.id) LOOP
      idx := idx + 1; last_due := g.rent_due;
      rk := pg_temp.seed_tag() || '-rc-' || r.k || '-' || r.number || '-' || idx;
      IF r.status = 'active' AND q IN (7, 27) AND idx = n THEN
        last_rid := pg_temp.pm_seed_pay(r.id, round(g.open / 2, 2), g.due_on + r.k % 6, meth, rk, true, NULL);
      ELSIF r.status = 'active' AND ((q = 6 AND idx = n) OR (q = 16 AND idx > n - 2)) THEN
        NULL;                                                         -- overdue
      ELSIF r.status = 'active' AND q IN (13, 33) AND idx = n THEN
        -- Paid 1,000 more than the instalment: the rest stays as credit (applied to the next instalment below).
        last_rid := pg_temp.pm_seed_pay(r.id, g.open + 1000, g.due_on + r.k % 6, meth, rk, false, NULL);
        PERFORM public.app_pm_rent_action('receipt_verify', jsonb_build_object('id', last_rid, 'allocations', pg_temp.pm_seed_day_dues(r.id, g.due_on)));
      ELSE
        last_amt := g.open;
        last_rid := pg_temp.pm_seed_pay(r.id, last_amt, g.due_on + r.k % 6, meth, rk, NOT (r.status = 'active' AND q = 9 AND idx = n),
          CASE WHEN r.k % 4 = 0 AND cardinality(pdf) > 0 THEN pdf[1 + idx % cardinality(pdf)] END);
      END IF;
    END LOOP;
    IF r.status <> 'active' OR n = 0 THEN CONTINUE; END IF;
    -- What goes wrong: a duplicate rejected, a bounced cheque paid again by transfer, a credit applied, promises and disputes.
    IF q IN (9, 29) THEN
      rid := pg_temp.pm_seed_pay(r.id, 500, pg_temp.seed_day(-1), meth, pg_temp.seed_tag() || '-rcx-' || r.k, false, NULL);
      PERFORM public.app_pm_rent_action('receipt_reject', jsonb_build_object('id', rid, 'reason', 'إيصال مكرر لنفس الدفعة'));
    END IF;
    IF q = 11 AND last_rid IS NOT NULL AND last_amt IS NOT NULL THEN
      PERFORM public.app_pm_rent_action('receipt_reverse', jsonb_build_object('id', last_rid, 'reason', 'شيك مرتجع من البنك'));
      PERFORM pg_temp.pm_seed_pay(r.id, last_amt, pg_temp.seed_day(-2), CASE WHEN meth = 'owner_direct' THEN meth ELSE 'bank_transfer' END,
        pg_temp.seed_tag() || '-rcy-' || r.k, true, NULL);
    END IF;
    -- The credit goes onto the next instalment; with none left on the lease it stays as the tenant's credit.
    IF q IN (13, 33) AND pg_temp.pm_seed_open_left(r.id) THEN
      PERFORM public.app_pm_rent_action('credit_apply', jsonb_build_object('lease_id', r.id));
    END IF;
    IF q = 16 THEN
      res := public.app_pm_rent_action('promise_add', jsonb_build_object('lease_id', r.id, 'amount', 3000, 'promised_on', pg_temp.seed_day(-12),
        'note', 'وعد بالسداد بعد صرف الراتب'));
      PERFORM public.app_pm_rent_action('promise_close', jsonb_build_object('lease_id', r.id, 'id', res->>'id', 'status', 'broken'));
    END IF;
    IF q IN (6, 16, 21, 36) THEN
      res := public.app_pm_rent_action('promise_add', jsonb_build_object('lease_id', r.id, 'amount', 2500,
        'promised_on', pg_temp.seed_day(CASE WHEN q = 6 THEN -1 ELSE 4 + r.k % 9 END), 'note', 'وعد هاتفي بالسداد'));
      -- Paid as promised, or the promise dropped once the tenant paid another way.
      IF q = 36 THEN PERFORM public.app_pm_rent_action('promise_close', jsonb_build_object('lease_id', r.id, 'id', res->>'id', 'status', 'kept')); END IF;
      IF q = 21 THEN PERFORM public.app_pm_rent_action('promise_close', jsonb_build_object('lease_id', r.id, 'id', res->>'id', 'status', 'cancelled')); END IF;
    END IF;
    IF q IN (7, 27, 37) AND last_due IS NOT NULL THEN
      res := public.app_pm_rent_action('dispute_add', jsonb_build_object('lease_id', r.id, 'due_id', last_due, 'amount', 750,
        'reason', 'يعترض المستأجر على رسوم الخدمات لتعطل المصعد'));
      IF q = 37 THEN
        PERFORM public.app_pm_rent_action('dispute_close', jsonb_build_object('lease_id', r.id, 'id', res->>'id', 'status', 'resolved',
          'resolution', 'خُصم جزء من رسوم الخدمة بالاتفاق'));
      ELSIF q = 27 THEN
        PERFORM public.app_pm_rent_action('dispute_close', jsonb_build_object('lease_id', r.id, 'id', res->>'id', 'status', 'withdrawn',
          'resolution', 'سحب المستأجر اعتراضه'));
      END IF;
    END IF;
    -- Balances carried over from before the system: old arrears signed off on a lease already behind, others waiting for sign-off.
    IF q = 16 THEN
      res := public.app_pm_finance_action('opening_add', jsonb_build_object('kind', 'arrears', 'lease_id', r.id, 'amount', 1500,
        'as_of', pg_temp.seed_day(-30), 'note', pg_temp.seed_note_ar('متأخرات من النظام السابق')));
      PERFORM public.app_pm_finance_action('opening_signoff', jsonb_build_object('id', res->>'id'));
    ELSIF q = 4 THEN
      PERFORM public.app_pm_finance_action('opening_add', jsonb_build_object('kind', 'arrears', 'lease_id', r.id, 'amount', 1200,
        'as_of', pg_temp.seed_day(-30), 'note', pg_temp.seed_note_ar('متأخرات من النظام السابق بانتظار المراجعة')));
    ELSIF q IN (19, 29, 39) THEN
      PERFORM public.app_pm_finance_action('opening_add', jsonb_build_object('kind', 'deposit', 'lease_id', r.id, 'amount', 2000,
        'as_of', pg_temp.seed_day(-30), 'note', pg_temp.seed_note_ar('تأمين محفوظ من النظام السابق')));
    END IF;
  END LOOP;
  -- Deposits after the move-out: settled with or without deductions, disputed, waiting, or cancelled.
  FOR r IN SELECT * FROM pg_temp.pm_seed_leases() WHERE k >= ${k0} AND k < ${k1} AND pg_temp.pm_seed_money(k) AND status = 'ended' AND moved_out ORDER BY number LOOP
    held := pg_temp.pm_seed_held(r.id);
    IF held <= 0 THEN CONTINUE; END IF;
    res := public.app_pm_deposit_action('propose', jsonb_build_object('lease_id', r.id, 'deductions',
      CASE WHEN r.k % 5 = 0 THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('amount', least(round(held / 3, 2), 1500),
        'reason', 'تنظيف وإصلاح جدار الصالة', 'evidence', CASE WHEN cardinality(img) > 0 THEN jsonb_build_array(img[1]) ELSE '[]'::jsonb END)) END));
    IF r.k % 5 IN (0, 1) THEN
      PERFORM public.app_pm_deposit_action('approve', jsonb_build_object('id', res->>'id'));
      PERFORM public.app_pm_deposit_action('settle', jsonb_build_object('id', res->>'id', 'paid_on', pg_temp.seed_day(-2), 'reference', 'TRF-DEP-' || r.k));
    ELSIF r.k % 5 = 2 THEN
      PERFORM public.app_pm_deposit_action('dispute', jsonb_build_object('id', res->>'id', 'reason', 'يرى المستأجر أن الجدار كان متضرراً قبل سكنه'));
    ELSIF r.k % 5 = 4 THEN
      PERFORM public.app_pm_deposit_action('cancel', jsonb_build_object('id', res->>'id', 'reason', 'أعيد الحساب بعد مراجعة الصور'));
    END IF;
  END LOOP;
END $pm$;`;
}

function pipelinePart(s, run, e0, e1) {
  return `DO $pm$
DECLARE e int; vu uuid[]; nv int; uid uuid; vunit uuid; pid uuid; pn jsonb; nm text; ph text; src text; sx int; d int; res jsonb; eid uuid; vid uuid; aid uuid;
  at_ timestamptz; budget numeric; cyc text;
  apps uuid[] := pg_temp.pm_seed_parties(${PH.applicant}, ${PH.buyer - 1}); tenants uuid[] := pg_temp.pm_seed_parties_of(${PH.tenant}, ${PH.guarantor - 1}, 'person');
  mg uuid[] := ${STAFF};
  enotes text[] := ARRAY['يبحث عن وحدة قريبة من المدارس.', 'يحتاج موقفين للسيارات.', 'يفضل الدور الأرضي.', 'عائلة من أربعة أفراد.',
    'يسأل عن إمكانية الدفع الشهري.', 'موظف انتقل حديثاً إلى المدينة.'];
  lost text[] := ARRAY['السعر أعلى من الميزانية', 'وجد وحدة أخرى', 'لم يرد على الاتصالات', 'الموقع غير مناسب'];
  outcomes text[] := ARRAY['أعجبته الوحدة ويطلب العقد.', 'يريد مقارنة وحدة أخرى.', 'طلب صوراً إضافية للمطبخ.', 'سيعود مع العائلة.'];
BEGIN
  -- Units with nobody in them and no lease holding them: the ones on offer.
  SELECT coalesce(array_agg(u.id ORDER BY u.k), '{}') INTO vu FROM pg_temp.pm_seed_units() u WHERE u.status = 'active' AND NOT u.running AND u.occupancy <> 'occupied';
  nv := cardinality(vu);
  IF nv = 0 THEN RETURN; END IF;
  FOR e IN ${e0}..${e1 - 1} LOOP
    uid := CASE WHEN e % 5 = 4 THEN NULL ELSE vu[1 + (e * 7) % nv] END;
    vunit := coalesce(uid, vu[1 + (e * 3) % nv]);
    pid := CASE WHEN e < cardinality(apps) THEN apps[e + 1] WHEN e % 4 IN (0, 1) THEN apps[1 + e % cardinality(apps)]
      WHEN e % 4 = 2 THEN tenants[1 + e % cardinality(tenants)] END;
    IF pid IS NOT NULL THEN pn := pg_temp.pm_seed_party(pid);
    ELSE pn := pg_temp.seed_person(${PH.enquiry} + e % 100); pn := jsonb_build_object('name', pn->>'name_ar', 'phone', pn->>'phone'); END IF;
    nm := pn->>'name'; ph := pn->>'phone';
    src := (ARRAY['website', 'website', 'website', 'website', 'website', 'website', 'whatsapp', 'whatsapp', 'whatsapp', 'whatsapp', 'whatsapp',
      'phone', 'phone', 'phone', 'phone', 'walk_in', 'referral', 'referral', 'sales', 'other'])[1 + e % 20];
    budget := 20000 + ((e * 37) % 27) * 5000;
    cyc := (ARRAY['monthly', 'quarterly', 'semiannual', 'annual'])[1 + e % 4];
    res := public.app_pm_leasing_action('enquiry_save', jsonb_build_object('pm_unit_id', uid, 'party_id', pid, 'name', nm, 'phone', ph, 'source', src,
      'budget', budget, 'bedrooms', 1 + e % 5, 'move_by', pg_temp.seed_day(7 + e % 80), 'assigned_to', mg[1 + e % cardinality(mg)],
      'next_step_at', pg_temp.seed_at((e % 17) - 8, 9 + e % 9), 'notes', pg_temp.seed_note_ar(enotes[1 + e % 6])));
    eid := (res->>'id')::uuid;
    sx := (e * 41 + 3) % 100;
    IF sx >= 59 AND sx < 86 AND pid IS NULL THEN sx := 40; END IF;
    IF sx >= 18 AND sx < 36 THEN
      PERFORM public.app_pm_leasing_action('enquiry_status', jsonb_build_object('id', eid, 'status', 'contacted',
        'next_step_at', pg_temp.seed_at((e % 11) - 4, 10 + e % 8)));
    ELSIF sx >= 36 AND sx < 86 THEN
      at_ := CASE WHEN sx >= 59 THEN pg_temp.seed_at(-(3 + e % 20), 10 + e % 9) WHEN e % 9 = 0 THEN pg_temp.seed_at(0, 18 + e % 4)
        ELSE pg_temp.seed_at((e % 15) - 7, 10 + e % 9) END;
      res := public.app_pm_leasing_action('viewing_book', jsonb_build_object('enquiry_id', eid, 'pm_unit_id', vunit, 'at', at_));
      vid := (res->>'id')::uuid;
      IF at_ < now() THEN
        d := CASE WHEN sx >= 59 THEN 0 ELSE (e * 3) % 10 END;
        IF d <= 6 THEN PERFORM public.app_pm_leasing_action('viewing_result', jsonb_build_object('id', vid, 'status', 'done', 'outcome', outcomes[1 + e % 4]));
        ELSIF d = 7 THEN PERFORM public.app_pm_leasing_action('viewing_result', jsonb_build_object('id', vid, 'status', 'no_show'));
        ELSIF d = 8 THEN PERFORM public.app_pm_leasing_action('viewing_result', jsonb_build_object('id', vid, 'status', 'cancelled', 'outcome', 'اعتذر العميل'));
        END IF;
      END IF;
      IF sx >= 59 THEN
        res := public.app_pm_leasing_action('application_save', jsonb_build_object('pm_unit_id', vunit, 'enquiry_id', eid, 'party_id', pid,
          'annual_rent', budget, 'payment_cycle', cyc, 'starts_on', pg_temp.seed_day(7 + e % 40), 'months', 12,
          'notes', pg_temp.seed_note_ar('طلب استئجار مع صورة الهوية وتعريف بالراتب.')));
        aid := (res->>'id')::uuid;
        d := e % 10;
        IF sx >= 76 THEN
          -- Won: approved, and its lease drafted from the application.
          PERFORM public.app_pm_leasing_action('application_decide', jsonb_build_object('id', aid, 'decision', 'approved'));
          res := public.app_pm_leasing_action('lease_draft', jsonb_build_object('application_id', aid, 'number', 'L-${run}-' || (5000 + e),
            'deposit', greatest(1000, round(budget * 0.05 / 500) * 500), 'service_charge', (ARRAY[0, 1500, 2500])[1 + e % 3]));
          IF e % 2 = 0 THEN PERFORM public.app_pm_leasing_action('version_submit', jsonb_build_object('id', res->>'id')); END IF;
        ELSIF d IN (6, 7) THEN PERFORM public.app_pm_leasing_action('application_decide', jsonb_build_object('id', aid, 'decision', 'approved'));
        ELSIF d = 8 THEN PERFORM public.app_pm_leasing_action('application_decide', jsonb_build_object('id', aid, 'decision', 'rejected',
          'reason', 'لم يكتمل التحقق من الدخل'));
        ELSIF d = 9 THEN PERFORM public.app_pm_leasing_action('application_decide', jsonb_build_object('id', aid, 'decision', 'withdrawn',
          'reason', 'سحب المتقدم طلبه'));
        END IF;
      END IF;
    ELSIF sx >= 86 THEN
      IF e % 3 = 0 THEN
        PERFORM public.app_pm_leasing_action('enquiry_status', jsonb_build_object('id', eid, 'status', 'contacted'));
      ELSIF e % 3 = 1 THEN
        res := public.app_pm_leasing_action('viewing_book', jsonb_build_object('enquiry_id', eid, 'pm_unit_id', vunit, 'at', pg_temp.seed_at(-(5 + e % 30), 11)));
        PERFORM public.app_pm_leasing_action('viewing_result', jsonb_build_object('id', res->>'id', 'status', 'done', 'outcome', outcomes[2]));
      END IF;
      PERFORM public.app_pm_leasing_action('enquiry_status', jsonb_build_object('id', eid, 'status', 'lost', 'reason', lost[1 + e % 4]));
    END IF;
  END LOOP;
END $pm$;`;
}

function statesPart(s, run) {
  return `DO $pm$
DECLARE r record; j int; target text; rd int; mm int; arch int := 0; aid uuid; mk boolean;
BEGIN
  FOR r IN SELECT * FROM pg_temp.pm_seed_units() WHERE status = 'active' AND NOT active_lease AND occupancy <> 'occupied' ORDER BY k DESC LOOP
    j := pg_temp.pm_seed_owner_ix(r.k);
    -- Two units leave management (merged with the next one), archived with the reason.
    IF ${s.nU} >= 100 AND arch < 2 AND r.lease_state = 'none' AND pg_temp.pm_seed_cat(r.k) = 'vacant' AND NOT pg_temp.pm_seed_money(r.k) AND r.k % 3 = 0 THEN
      PERFORM public.app_pm_property_action('unit_archive', jsonb_build_object('id', r.id, 'reason', 'دُمجت الوحدة مع الوحدة المجاورة'));
      arch := arch + 1;
      CONTINUE;
    END IF;
    -- Some never-let units: nobody has checked whether they are empty yet. A move-out still open waits for its inspection.
    IF r.k % 7 = 3 AND pg_temp.pm_seed_cat(r.k) = 'vacant' THEN CONTINUE; END IF;
    IF pg_temp.pm_seed_open_move_out(r.id) THEN CONTINUE; END IF;
    IF r.occupancy <> 'vacant' THEN
      PERFORM public.app_pm_property_action('state_set', jsonb_build_object('id', r.id, 'field', 'occupancy', 'value', 'vacant', 'reason', 'تأكدنا من خلو الوحدة بالزيارة'));
    END IF;
    IF r.keys_with NOT IN ('office', 'owner') THEN
      PERFORM public.app_pm_property_action('state_set', jsonb_build_object('id', r.id, 'field', 'keys_with', 'value', CASE WHEN r.k % 5 = 0 THEN 'owner' ELSE 'office' END,
        'reason', 'استلام المفاتيح'));
    END IF;
    -- Readiness: what the move-out inspection decided stays; otherwise it is set now.
    IF r.readiness = 'inspection_required' THEN
      rd := (r.k * 13 + 7) % 100;
      target := CASE WHEN rd < 60 THEN 'ready' WHEN rd < 73 THEN 'cleaning' WHEN rd < 86 THEN 'repair' WHEN rd < 91 THEN 'blocked' END;
      IF target IS NOT NULL THEN
        PERFORM public.app_pm_property_action('state_set', jsonb_build_object('id', r.id, 'field', 'readiness', 'value', target,
          'reason', CASE target WHEN 'ready' THEN 'جاهزة بعد التنظيف والفحص' WHEN 'cleaning' THEN 'تحتاج تنظيفاً قبل العرض'
            WHEN 'repair' THEN 'تحتاج إصلاحات قبل التأجير' ELSE 'موقوفة بطلب المالك' END));
      END IF;
    ELSE
      target := r.readiness;
    END IF;
    mk := pg_temp.pm_seed_market(j) AND NOT r.running;
    IF mk THEN
      mm := abs(hashtext(pg_temp.seed_tag() || ':market:' || r.k)) % 100;
      IF mm >= 12 THEN
        PERFORM public.app_pm_property_action('marketing_set', jsonb_build_object('id', r.id, 'value', 'approved'));
        IF mm < 82 AND mm >= 28 AND target = 'ready' THEN
          PERFORM public.app_pm_property_action('marketing_set', jsonb_build_object('id', r.id, 'value', 'published'));
          IF mm >= 64 THEN
            PERFORM public.app_pm_property_action('marketing_set', jsonb_build_object('id', r.id, 'value', 'paused', 'reason', 'إيقاف مؤقت بطلب المالك'));
          END IF;
        ELSIF mm >= 82 THEN
          PERFORM public.app_pm_property_action('marketing_set', jsonb_build_object('id', r.id, 'value', 'withdrawn', 'reason', 'قرر المالك عدم التأجير حالياً'));
        END IF;
      END IF;
    END IF;
  END LOOP;
  -- Owners who took their units out of management: the agreement ends, and their units come off the market.
  FOR j IN 0..${s.nO - 1} LOOP
    IF pg_temp.pm_seed_atype(j) = 'ended' THEN
      aid := pg_temp.pm_seed_agreement('MA-${run}-' || lpad((j + 1)::text, 3, '0'));
      IF aid IS NOT NULL THEN
        PERFORM public.app_pm_agreement_action('end', jsonb_build_object('id', aid, 'ends_on', pg_temp.seed_day(-2), 'reason', 'أنهى المالك إدارة وحداته لدى المكتب'));
      END IF;
    END IF;
  END LOOP;
END $pm$;`;
}

function inspectionsPart() {
  return `DO $pm$
DECLARE r record; res jsonb; iid uuid; x int; cond text[] := ARRAY['good', 'good', 'fair', 'damaged']; meters jsonb;
BEGIN
  -- Routine inspections (no picture needed): completed, still open, or cancelled.
  FOR r IN SELECT * FROM pg_temp.pm_seed_units() WHERE status = 'active' AND k % 6 = 0 ORDER BY k LOOP
    res := public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', r.id, 'kind', 'routine'));
    iid := (res->>'id')::uuid;
    x := (r.k / 6) % 10;
    IF x < 8 THEN
      PERFORM public.app_pm_inspection_action('save', jsonb_build_object('id', iid, 'notes', pg_temp.seed_note_ar('فحص دوري للوحدة.'),
        'results', jsonb_build_object('general', jsonb_build_object('condition', cond[1 + r.k % 4], 'note',
          CASE cond[1 + r.k % 4] WHEN 'damaged' THEN 'تسرب بسيط تحت المغسلة' WHEN 'fair' THEN 'آثار استخدام عادية' ELSE 'بحالة جيدة' END))
          || CASE WHEN x < 6 THEN jsonb_build_object('safety', jsonb_build_object('condition', CASE WHEN r.k % 5 = 0 THEN 'fair' ELSE 'good' END,
            'note', 'طفاية الحريق صالحة')) ELSE '{}'::jsonb END));
      IF x < 6 THEN PERFORM public.app_pm_inspection_action('complete', jsonb_build_object('id', iid)); END IF;
    ELSE
      PERFORM public.app_pm_inspection_action('cancel', jsonb_build_object('id', iid, 'reason', 'تعذر الوصول إلى الوحدة، تُعاد جدولتها'));
    END IF;
  END LOOP;
  -- Move-in for approved leases and running leases not moved in: started, with what can be written; they wait for the pictures.
  FOR r IN SELECT l.* FROM pg_temp.pm_seed_leases() l WHERE l.status = 'approved' OR (l.status = 'active' AND NOT l.moved_in) ORDER BY l.number LOOP
    res := public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', r.unit, 'lease_id', r.id, 'kind', 'move_in'));
    iid := (res->>'id')::uuid;
    IF r.k % 6 = 5 THEN
      PERFORM public.app_pm_inspection_action('cancel', jsonb_build_object('id', iid, 'reason', 'أُجّلت المعاينة لموعد آخر'));
    ELSE
      meters := jsonb_build_object('ac', jsonb_build_object('condition', 'good'),
        'electricity_meter', jsonb_build_object('condition', 'good', 'reading', lpad(pg_temp.seed_int(1000, 99999)::text, 5, '0')),
        'water_meter', jsonb_build_object('condition', 'good', 'reading', lpad(pg_temp.seed_int(100, 9999)::text, 4, '0')));
      PERFORM public.app_pm_inspection_action('save', jsonb_build_object('id', iid, 'results', meters, 'keys_count', 2 + r.k % 3,
        'notes', pg_temp.seed_note_ar('بانتظار صور الغرف.')));
    END IF;
  END LOOP;
END $pm$;`;
}

/** A repair's way from triage to its target state: quotes, warranty, photos, completion, bills, the tenant's charge and hand-offs. */
function repairHelper() {
  return `CREATE OR REPLACE FUNCTION pg_temp.pm_seed_repair(rid uuid, i int, uid uuid, urg text, tn uuid, ow uuid[], contractors uuid[], mg uuid[],
  cancels_ text[], title text, blocking boolean, money boolean) RETURNS void LANGUAGE plpgsql VOLATILE AS $f$
DECLARE sx int := (i * 29 + 13) % 100; bx int := (i * 11 + 5) % 100; bearer text; res jsonb; amt numeric; lim numeric; ok boolean := false;
  w int; op date; con uuid := contractors[1 + i % cardinality(contractors)]; v int; bill uuid; img uuid[] := pg_temp.pm_seed_files('image');
BEGIN
  IF blocking THEN sx := 30 + (i * 13) % 58; bx := 0; END IF;
  IF sx < 15 THEN RETURN; END IF;                                   -- new
  bearer := CASE WHEN bx < 50 THEN 'owner' WHEN bx < 65 AND tn IS NOT NULL THEN 'tenant' WHEN bx < 65 THEN 'owner'
    WHEN bx < 85 THEN 'office' ELSE 'warranty' END;
  PERFORM public.app_pm_maintenance_action('triage', jsonb_build_object('id', rid, 'cost_bearer', bearer, 'assigned_to', mg[1 + (i + 1) % cardinality(mg)],
    'contractor_party_id', con));
  IF cardinality(img) > 0 AND i % 4 = 1 THEN
    PERFORM public.app_pm_maintenance_action('photo_link', jsonb_build_object('id', rid, 'item_key', 'before', 'file_id', img[1]));
  END IF;
  IF bearer = 'warranty' THEN
    op := pg_temp.seed_day(-(5 + i % 40));
    res := public.app_pm_warranty_action('open', jsonb_build_object('request_id', rid, 'against', (ARRAY['contractor', 'developer', 'supplier'])[1 + i % 3],
      'contractor_party_id', CASE WHEN i % 3 = 0 THEN con END, 'reference', 'WR-' || lpad((1000 + i)::text, 5, '0'), 'opened_on', op,
      'note', 'ضمن فترة الضمان حسب عقد التنفيذ'));
    w := i % 20;
    IF w >= 8 THEN
      PERFORM public.app_pm_warranty_action('answer', jsonb_build_object('request_id', rid, 'claim_id', res->>'id', 'status',
        CASE WHEN w < 17 THEN 'accepted' ELSE 'refused' END, 'answered_on', op + 2,
        'note', CASE WHEN w < 17 THEN 'وافق الضامن على الإصلاح' ELSE 'انتهت فترة الضمان لهذا البند' END));
      IF w >= 14 AND w < 17 THEN
        PERFORM public.app_pm_warranty_action('close', jsonb_build_object('request_id', rid, 'claim_id', res->>'id', 'closed_on', op + 3, 'note', 'أصلحه الضامن'));
      END IF;
    END IF;
    IF sx >= 70 AND sx < 88 THEN
      PERFORM public.app_pm_maintenance_action('schedule', jsonb_build_object('id', rid, 'scheduled_for', pg_temp.seed_at((i % 18) - 3, 9 + i % 8)));
    END IF;
    RETURN;
  END IF;
  IF sx >= 88 THEN                                                   -- cancelled, some after a quote
    IF i % 2 = 0 THEN
      PERFORM public.app_pm_maintenance_action('quote_add', jsonb_build_object('id', rid, 'amount', pg_temp.seed_amount(300, 4000, 50),
        'scope', 'عرض سعر: ' || title, 'contractor_party_id', con));
    END IF;
    PERFORM public.app_pm_maintenance_action('cancel', jsonb_build_object('id', rid, 'reason', cancels_[1 + i % 3]));
    RETURN;
  END IF;
  IF sx < 30 THEN RETURN; END IF;                                   -- triaged
  FOR v IN 1..(CASE WHEN i % 10 = 3 AND sx >= 50 THEN 2 ELSE 1 END) LOOP
    amt := pg_temp.seed_amount(250, 6000, 50) * v;
    PERFORM public.app_pm_maintenance_action('quote_add', jsonb_build_object('id', rid, 'amount', amt,
      'scope', CASE WHEN v = 1 THEN 'توريد وتنفيذ: ' || title ELSE 'عرض محدّث بعد المعاينة: ' || title END, 'contractor_party_id', con));
    IF sx < 45 THEN RETURN; END IF;                                 -- awaiting approval
    IF sx < 50 THEN                                                  -- quote rejected: quoting again
      PERFORM public.app_pm_maintenance_action('quote_reject', jsonb_build_object('id', rid, 'reason', 'السعر أعلى من السوق، اطلب عرضاً آخر'));
      RETURN;
    END IF;
    lim := coalesce(pg_temp.pm_seed_limit(rid), 0);
    ok := true;
    IF amt <= lim THEN
      PERFORM public.app_pm_maintenance_action('quote_approve', jsonb_build_object('id', rid, 'route', 'office_limit'));
    ELSIF urg = 'emergency' THEN
      PERFORM public.app_pm_maintenance_action('quote_approve', jsonb_build_object('id', rid, 'route', 'emergency', 'reason', 'تسرب يضر بالوحدات المجاورة'));
    ELSIF uid IS NOT NULL AND cardinality(ow) > 0 THEN
      PERFORM public.app_pm_maintenance_action('quote_approve', jsonb_build_object('id', rid, 'route', 'owner', 'owner_party_id', ow[1],
        'evidence', 'وافق المالك هاتفياً بتاريخ ' || pg_temp.seed_day(-1)));
    ELSE
      RETURN;                                                        -- waits for the owner
    END IF;
  END LOOP;
  -- The owners' account pays (money buildings): the supplier's bill drafted, posted and paid in part or in full; the tenant charged.
  IF money AND bearer IN ('owner', 'tenant') THEN
    res := public.app_pm_maintenance_action('bill_from_request', jsonb_build_object('id', rid, 'number', 'INV-' || (7000 + i),
      'bill_date', pg_temp.seed_day(-(i % 20))));
    bill := (res->>'bill_id')::uuid;
    w := i % 5;
    IF w > 0 THEN
      PERFORM public.app_pm_finance_action('bill_post', jsonb_build_object('id', bill));
      IF w IN (1, 2) THEN PERFORM public.app_pm_finance_action('bill_pay', jsonb_build_object('id', bill, 'amount', res->>'amount', 'paid_on', pg_temp.seed_day(-1),
        'reference', 'PAY-' || (7000 + i)));
      ELSIF w = 3 THEN PERFORM public.app_pm_finance_action('bill_pay', jsonb_build_object('id', bill, 'amount', round((res->>'amount')::numeric / 2, 2),
        'paid_on', pg_temp.seed_day(-1), 'reference', 'PAY-' || (7000 + i)));
      END IF;
      IF bearer = 'tenant' AND tn IS NOT NULL THEN
        PERFORM public.app_pm_maintenance_action('charge_tenant', jsonb_build_object('id', rid));
      END IF;
      -- Work called off after its bill was posted: the repair is cancelled and Property finance corrects the bill.
      IF w = 4 AND i % 25 = 9 THEN
        PERFORM public.app_pm_maintenance_action('cancel', jsonb_build_object('id', rid, 'reason', 'ألغى المالك العمل بعد الفاتورة'));
        PERFORM public.app_pm_bill_correct(bill, 'تصحيح فاتورة إصلاح أُلغي');
        RETURN;
      END IF;
    END IF;
  END IF;
  -- The company pays: sent to Procurement to buy, or to Finance to pay the contractor; now and then withdrawn again.
  IF bearer = 'office' THEN
    IF (i / 2) % 2 = 0 THEN
      res := public.app_pm_route_action('send_buying', jsonb_build_object('request_id', rid, 'need_by', pg_temp.seed_day(3 + i % 20)));
    ELSIF money AND (pg_temp.pm_seed_party(con)->>'linked')::boolean THEN
      res := public.app_pm_route_action('send_cost', jsonb_build_object('request_id', rid, 'includes_vat', CASE WHEN i % 2 = 0 THEN 'true' ELSE 'false' END));
    ELSE
      res := NULL;
    END IF;
    IF res IS NOT NULL AND i % 10 = 0 THEN
      PERFORM public.app_pm_route_action('withdraw', jsonb_build_object('request_id', rid, 'handoff_id', res->>'handoff_id', 'reason', 'سيُنفّذ بفريق الصيانة الداخلي'));
    END IF;
  END IF;
  IF sx >= 70 THEN
    PERFORM public.app_pm_maintenance_action('schedule', jsonb_build_object('id', rid, 'scheduled_for', pg_temp.seed_at((i % 18) - 3, 9 + i % 8)));
  END IF;
  -- Done: the after picture and a note; some closed, and one in seven of those reopened.
  IF cardinality(img) > 0 AND ((sx >= 60 AND sx < 70) OR (sx >= 80 AND sx < 88)) THEN
    PERFORM public.app_pm_maintenance_action('photo_link', jsonb_build_object('id', rid, 'item_key', 'after', 'file_id', img[1]));
    PERFORM public.app_pm_maintenance_action('complete', jsonb_build_object('id', rid, 'note', 'أُنجز العمل وجُرّب بحضور المستأجر'));
    IF sx >= 80 THEN
      PERFORM public.app_pm_maintenance_action('close', jsonb_build_object('id', rid));
      IF i % 7 = 0 THEN
        PERFORM public.app_pm_maintenance_action('reopen', jsonb_build_object('id', rid, 'reason', 'عاد العطل بعد أسبوع'));
      END IF;
    END IF;
  END IF;
END $f$;`;
}

function maintenancePart(s, i0, i1, first) {
  return `DO $pm$
DECLARE i int; r record; uids uuid[]; uks int[]; nu int; blds uuid[]; bareas jsonb[]; bidxs int[]; nb int; uid uuid; bid uuid; area text; ci int; urg text; src text;
  rep uuid; tn uuid; ow uuid[]; res jsonb; insp uuid; d0 int; money boolean; bu uuid[];
  contractors uuid[] := pg_temp.pm_seed_parties(${PH.contractor}, ${PH.owner - 1}); mg uuid[] := ${STAFF};
  cats text[] := ARRAY['plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other'];
  titles text[] := ARRAY['تسرب مياه تحت مغسلة المطبخ', 'انقطاع الكهرباء عن غرفة النوم', 'المكيف لا يبرد', 'باب الغرفة لا يُغلق جيداً',
    'تقشر الدهان في الصالة', 'تنظيف شامل قبل التسليم', 'سخان الماء لا يعمل', 'تشققات في جدار الحمام', 'حشرات في المطبخ', 'تركيب ستائر'];
  descs text[] := ARRAY['التسرب يزداد عند فتح الماء الحار.', 'القاطع يفصل كل مرة.', 'يعمل المكيف لكن الهواء غير بارد.', 'المفصلات تحتاج ضبطاً.',
    'رطوبة ظاهرة في زاوية الجدار.', 'تنظيف الأرضيات والنوافذ والمطبخ.', 'لا يسخن الماء منذ يومين.', 'شق طولي يحتاج فحص مهندس.',
    'صراصير قرب المجاري.', 'ستائر لغرفتي النوم والصالة.'];
  cancels_ text[] := ARRAY['أصلحه المستأجر بنفسه', 'طلب مكرر', 'ألغى المالك الطلب'];
BEGIN
  SELECT coalesce(array_agg(u.id ORDER BY u.k), '{}'), coalesce(array_agg(u.k ORDER BY u.k), '{}') INTO uids, uks FROM pg_temp.pm_seed_units() u WHERE u.status = 'active';
  SELECT coalesce(array_agg(b.id ORDER BY b.bidx), '{}'), coalesce(array_agg(b.areas ORDER BY b.bidx), '{}'), coalesce(array_agg(b.bidx ORDER BY b.bidx), '{}')
    INTO blds, bareas, bidxs FROM pg_temp.pm_seed_buildings() b WHERE b.status = 'active';
  nu := cardinality(uids); nb := cardinality(blds);
  IF nu = 0 THEN RETURN; END IF;
  FOR i IN ${i0}..${i1 - 1} LOOP
    uid := NULL; bid := NULL; area := NULL;
    IF i % 10 = 9 AND nb > 0 THEN
      -- A shared area of a building.
      bid := blds[1 + (i / 10) % nb]; area := bareas[1 + (i / 10) % nb]->(i % 2)->>'key';
      ci := (ARRAY[0, 1, 5, 8, 9])[1 + (i / 10) % 5];
      money := bidxs[1 + (i / 10) % nb] % 8 <> 2;
    ELSE
      uid := uids[1 + (i * 7) % nu]; ci := (i * 3) % 10;
      money := pg_temp.pm_seed_money(uks[1 + (i * 7) % nu]);
    END IF;
    urg := CASE WHEN i % 12 = 0 THEN 'emergency' WHEN i % 5 = 1 THEN 'high' WHEN i % 7 = 3 THEN 'low' ELSE 'normal' END;
    tn := CASE WHEN uid IS NOT NULL THEN pg_temp.pm_seed_tenant(uid) END;
    ow := CASE WHEN uid IS NOT NULL THEN pg_temp.pm_seed_owners(uid) ELSE '{}' END;
    insp := CASE WHEN uid IS NOT NULL AND i % 15 = 7 THEN pg_temp.pm_seed_inspection(uid) END;
    src := CASE WHEN insp IS NOT NULL THEN 'inspection' WHEN tn IS NOT NULL AND i % 3 = 0 THEN 'tenant' WHEN i % 10 = 4 AND cardinality(ow) > 0 THEN 'owner'
      WHEN i % 10 = 6 THEN 'call' ELSE 'staff' END;
    rep := CASE src WHEN 'tenant' THEN tn WHEN 'owner' THEN ow[1] END;
    d0 := CASE urg WHEN 'emergency' THEN 1 WHEN 'high' THEN 3 WHEN 'low' THEN 14 + i % 10 ELSE (i % 14) - 4 END;
    res := public.app_pm_maintenance_action('request_save', jsonb_build_object('pm_unit_id', uid, 'building_id', bid, 'area_key', area,
      'category', cats[1 + ci], 'urgency', urg, 'title', titles[1 + ci], 'description', pg_temp.seed_note_ar(descs[1 + ci]),
      'source', src, 'reported_by_party_id', rep, 'inspection_id', insp, 'assigned_to', CASE WHEN i % 5 = 0 THEN NULL ELSE mg[1 + i % cardinality(mg)] END,
      'due_by', pg_temp.seed_at(d0, 17), 'request_key', pg_temp.seed_tag() || '-r-' || i));
    PERFORM pg_temp.pm_seed_repair((res->>'id')::uuid, i, uid, urg, tn, ow, contractors, mg, cancels_, titles[1 + ci], false, money);
  END LOOP;
  ${first ? `-- Units marked as needing repairs: the repair that blocks letting them.
  FOR r IN SELECT * FROM pg_temp.pm_seed_units() WHERE status = 'active' AND readiness = 'repair' ORDER BY k LOOP
    ci := (ARRAY[0, 1, 2, 4, 7])[1 + r.k % 5];
    res := public.app_pm_maintenance_action('request_save', jsonb_build_object('pm_unit_id', r.id, 'category', cats[1 + ci], 'urgency', 'high',
      'title', titles[1 + ci], 'description', pg_temp.seed_note_ar(descs[1 + ci] || ' يمنع تأجير الوحدة حتى الإصلاح.'), 'source', 'staff',
      'assigned_to', mg[1 + r.k % cardinality(mg)], 'blocks_letting', true, 'due_by', pg_temp.seed_at(r.k % 10, 17),
      'request_key', pg_temp.seed_tag() || '-rb-' || r.k));
    PERFORM pg_temp.pm_seed_repair((res->>'id')::uuid, 1000 + r.k, r.id, 'high', NULL, pg_temp.pm_seed_owners(r.id), contractors, mg, cancels_, titles[1 + ci], true,
      pg_temp.pm_seed_money(r.k));
  END LOOP;
  -- A shared cost in every third building: last month's cleaning of the shared areas, split equally, posted and paid.
  FOR i IN 1..nb LOOP
    IF bidxs[i] % 3 <> 0 OR bidxs[i] % 8 = 2 THEN CONTINUE; END IF;
    SELECT coalesce(array_agg(u.id ORDER BY u.k), '{}') INTO bu FROM pg_temp.pm_seed_units() u WHERE u.building_id = blds[i] AND u.status = 'active';
    IF cardinality(bu) = 0 THEN CONTINUE; END IF;
    res := public.app_pm_finance_action('bill_save', jsonb_build_object('supplier_party_id', contractors[1 + 5 % cardinality(contractors)],
      'amount', 1200 + bidxs[i] * 50, 'bill_date', pg_temp.seed_day(-20), 'basis', 'equal', 'units', to_jsonb(bu), 'number', 'CLN-' || bidxs[i],
      'description', pg_temp.seed_note_ar('تنظيف المناطق المشتركة للشهر الماضي')));
    PERFORM public.app_pm_finance_action('bill_post', jsonb_build_object('id', res->>'id'));
    IF bidxs[i] % 2 = 0 THEN
      PERFORM public.app_pm_finance_action('bill_pay', jsonb_build_object('id', res->>'id', 'amount', 1200 + bidxs[i] * 50, 'paid_on', pg_temp.seed_day(-5),
        'reference', 'PAY-CLN-' || bidxs[i]));
    END IF;
  END LOOP;` : ''}
END $pm$;`;
}

/** Owners' money: statements issued, settlements paid from the company's bank, and balances carried over. */
function ownerMoneyPart(run) {
  return `DO $pm$
DECLARE owners uuid[] := pg_temp.pm_seed_money_owners(); q int; avail numeric; res jsonb; x int; f date; t date;
BEGIN
  t := (date_trunc('month', pg_temp.seed_day(0)) - interval '1 day')::date;
  f := (date_trunc('month', pg_temp.seed_day(0)) - interval '3 months')::date;
  FOR q IN 1..cardinality(owners) LOOP
    PERFORM public.app_pm_finance_action('statement_issue', jsonb_build_object('owner_party_id', owners[q], 'from', f, 'to', t));
    IF q % 3 = 0 THEN PERFORM public.app_pm_finance_action('statement_issue', jsonb_build_object('owner_party_id', owners[q], 'from', f, 'to', t)); END IF;
    avail := pg_temp.pm_seed_available(owners[q]);
    IF avail >= 100 THEN
      x := q % 10;
      res := public.app_pm_finance_action('settlement_propose', jsonb_build_object('owner_party_id', owners[q], 'amount', floor(avail * 0.8)));
      IF x < 8 THEN PERFORM public.app_pm_finance_action('settlement_approve', jsonb_build_object('id', res->>'id')); END IF;
      IF x < 6 THEN
        PERFORM public.app_pm_finance_action('settlement_record', jsonb_build_object('id', res->>'id', 'paid_on', pg_temp.seed_day(-1),
          'reference', 'TRF-${run}-' || q));
      ELSIF x = 9 THEN
        PERFORM public.app_pm_finance_action('settlement_cancel', jsonb_build_object('id', res->>'id', 'reason', 'طلب المالك تأجيل التحويل'));
      END IF;
    END IF;
    -- A balance owed to the owner from before the system: signed off for one owner, waiting for the next.
    IF q <= 2 THEN
      res := public.app_pm_finance_action('opening_add', jsonb_build_object('kind', 'owner_balance', 'party_id', owners[q], 'amount', 5000,
        'as_of', pg_temp.seed_day(-60), 'note', pg_temp.seed_note_ar('رصيد للمالك من النظام السابق')));
      IF q = 1 THEN PERFORM public.app_pm_finance_action('opening_signoff', jsonb_build_object('id', res->>'id')); END IF;
    END IF;
  END LOOP;
END $pm$;`;
}

/** The account `remove` closes the kept rows as (the one the parts act as). */
const ACTOR = 'Review · System owner';

/**
 * This run's rows: the same selections for count (as CTEs) and remove (as temp tables). `t(x)` names a set.
 * The k* sets are kept for good: every row a posted journal names (dues, receipts and their allocations
 * and fees, deposit settlements, openings, owner settlements, bills and their payments), and what such a
 * row needs (its lease, repair, inspection, agreement terms, unit, building and people).
 */
function selections(tag, run, t) {
  const note = `'%${tag})%'`;
  const lines = 'public.app_pm_journal_lines';
  const ids = (x) => `SELECT id FROM ${t(x)}`;
  return [
    ['p', `SELECT id FROM public.app_pm_parties WHERE email LIKE '%.${tag}@example.com' OR notes LIKE ${note}`],
    ['b', `SELECT id FROM public.app_pm_buildings WHERE notes LIKE ${note} OR id IN (SELECT entity_id FROM public.app_pm_request_keys WHERE action = 'building_save' AND key LIKE '${tag}-b-%')`],
    ['u', `SELECT id FROM public.app_pm_units WHERE building_id IN (${ids('b')}) OR id IN (SELECT entity_id FROM public.app_pm_request_keys WHERE action = 'unit_save' AND key LIKE '${tag}-u-%')`],
    ['a', `SELECT id FROM public.app_pm_agreements WHERE notes LIKE ${note} OR owner_party_id IN (${ids('p')}) OR id IN (SELECT agreement_id FROM public.app_pm_agreement_units WHERE pm_unit_id IN (${ids('u')}))`],
    ['e', `SELECT id FROM public.app_pm_enquiries WHERE notes LIKE ${note} OR party_id IN (${ids('p')}) OR pm_unit_id IN (${ids('u')})`],
    ['v', `SELECT id FROM public.app_pm_viewings WHERE enquiry_id IN (${ids('e')}) OR pm_unit_id IN (${ids('u')})`],
    ['ap', `SELECT id FROM public.app_pm_applications WHERE notes LIKE ${note} OR party_id IN (${ids('p')}) OR pm_unit_id IN (${ids('u')}) OR enquiry_id IN (${ids('e')})`],
    ['l', `SELECT id FROM public.app_pm_leases WHERE pm_unit_id IN (${ids('u')}) OR application_id IN (${ids('ap')}) OR id IN (SELECT lease_id FROM public.app_pm_lease_parties WHERE party_id IN (${ids('p')}))`],
    ['i', `SELECT id FROM public.app_pm_inspections WHERE notes LIKE ${note} OR pm_unit_id IN (${ids('u')}) OR lease_id IN (${ids('l')})`],
    ['r', `SELECT id FROM public.app_pm_requests WHERE request_key LIKE '${tag}-%' OR pm_unit_id IN (${ids('u')}) OR building_id IN (${ids('b')}) OR lease_id IN (${ids('l')}) OR inspection_id IN (${ids('i')})`],
    ['o', `SELECT id FROM public.app_pm_ownership WHERE pm_unit_id IN (${ids('u')}) OR party_id IN (${ids('p')})`],
    ['rc', `SELECT id FROM public.app_pm_receipts WHERE request_id LIKE '${tag}-%' OR lease_id IN (${ids('l')})`],
    ['du', `SELECT id FROM public.app_pm_dues WHERE lease_id IN (${ids('l')}) OR request_id IN (${ids('r')})`],
    ['bl', `SELECT id FROM public.app_pm_bills WHERE description LIKE ${note} OR request_id IN (${ids('r')}) OR supplier_party_id IN (${ids('p')}) OR id IN (SELECT bill_id FROM public.app_pm_bill_parts WHERE pm_unit_id IN (${ids('u')}))`],
    ['kj', `SELECT DISTINCT journal_id AS id FROM ${lines} WHERE party_id IN (${ids('p')}) OR pm_unit_id IN (${ids('u')}) OR lease_id IN (${ids('l')})`],
    // Rows a posted journal names.
    ['kdu', `SELECT x.id FROM public.app_pm_dues x WHERE x.id IN (${ids('du')}) AND x.posted_journal_id IS NOT NULL`],
    ['krc', `SELECT x.id FROM public.app_pm_receipts x WHERE x.id IN (${ids('rc')}) AND x.journal_id IS NOT NULL`],
    ['kds', `SELECT x.id FROM public.app_pm_deposit_settlements x WHERE x.lease_id IN (${ids('l')}) AND x.journal_id IS NOT NULL`],
    ['kop', `SELECT x.id FROM public.app_pm_openings x WHERE (x.note LIKE ${note} OR x.lease_id IN (${ids('l')}) OR x.party_id IN (${ids('p')})) AND x.journal_id IS NOT NULL`],
    ['kse', `SELECT x.id FROM public.app_pm_settlements x WHERE x.owner_party_id IN (${ids('p')}) AND x.journal_id IS NOT NULL`],
    ['kbl', `SELECT x.id FROM public.app_pm_bills x WHERE x.id IN (${ids('bl')}) AND (x.journal_id IS NOT NULL OR x.correction_journal_id IS NOT NULL)`],
    ['kfe', `SELECT x.id FROM public.app_pm_fees x WHERE x.receipt_id IN (${ids('krc')})`],
    ['kal', `SELECT x.id FROM public.app_pm_allocations x WHERE x.receipt_id IN (${ids('krc')}) OR x.due_id IN (${ids('kdu')})`],
    ['kbp', `SELECT x.id FROM public.app_pm_bill_payments x WHERE x.bill_id IN (${ids('kbl')})`],
    // What those rows need: the repair a tenant charge or a bill came from, its inspection, the lease, its application.
    ['kr', `SELECT id FROM ${t('r')} WHERE id IN (SELECT request_id FROM public.app_pm_dues WHERE id IN (${ids('kdu')}))
      OR id IN (SELECT request_id FROM public.app_pm_bills WHERE id IN (${ids('kbl')}))`],
    ['kl0', `SELECT id FROM ${t('l')} WHERE id IN (SELECT lease_id FROM ${lines} WHERE lease_id IS NOT NULL)
      OR id IN (SELECT lease_id FROM public.app_pm_dues WHERE id IN (${ids('kdu')})) OR id IN (SELECT lease_id FROM public.app_pm_receipts WHERE id IN (${ids('krc')}))
      OR id IN (SELECT lease_id FROM public.app_pm_deposit_settlements WHERE id IN (${ids('kds')})) OR id IN (SELECT lease_id FROM public.app_pm_openings WHERE id IN (${ids('kop')}))`],
    ['ki', `SELECT id FROM ${t('i')} WHERE id IN (SELECT inspection_id FROM public.app_pm_requests WHERE id IN (${ids('kr')}))
      OR id IN (SELECT x.id FROM public.app_pm_inspections x WHERE x.kind = 'move_out' AND x.status = 'completed' AND x.lease_id IN (${ids('kl0')}))`],
    ['kl', `SELECT id FROM ${t('l')} WHERE id IN (${ids('kl0')}) OR id IN (SELECT lease_id FROM public.app_pm_requests WHERE id IN (${ids('kr')}))
      OR id IN (SELECT lease_id FROM public.app_pm_inspections WHERE id IN (${ids('ki')}))`],
    ['kap', `SELECT id FROM ${t('ap')} WHERE id IN (SELECT application_id FROM public.app_pm_leases WHERE id IN (${ids('kl')}))`],
    ['ke', `SELECT id FROM ${t('e')} WHERE id IN (SELECT enquiry_id FROM public.app_pm_applications WHERE id IN (${ids('kap')}))`],
    ['kv', `SELECT id FROM public.app_pm_viewings WHERE id IN (${ids('v')}) AND enquiry_id IN (${ids('ke')})`],
    ['ku', `SELECT id FROM ${t('u')} WHERE id IN (SELECT pm_unit_id FROM ${lines} WHERE pm_unit_id IS NOT NULL)
      OR id IN (SELECT pm_unit_id FROM public.app_pm_leases WHERE id IN (${ids('kl')}))
      OR id IN (SELECT pm_unit_id FROM public.app_pm_applications WHERE id IN (${ids('kap')}))
      OR id IN (SELECT pm_unit_id FROM public.app_pm_enquiries WHERE id IN (${ids('ke')}))
      OR id IN (SELECT pm_unit_id FROM public.app_pm_viewings WHERE id IN (${ids('kv')}))
      OR id IN (SELECT pm_unit_id FROM public.app_pm_requests WHERE id IN (${ids('kr')}))
      OR id IN (SELECT pm_unit_id FROM public.app_pm_inspections WHERE id IN (${ids('ki')}))
      OR id IN (SELECT pm_unit_id FROM public.app_pm_bill_parts WHERE bill_id IN (${ids('kbl')}))`],
    ['kb', `SELECT id FROM ${t('b')} WHERE id IN (SELECT building_id FROM public.app_pm_units WHERE id IN (${ids('ku')}))
      OR id IN (SELECT building_id FROM public.app_pm_requests WHERE id IN (${ids('kr')}))`],
    ['kag', `SELECT id FROM ${t('a')} WHERE id IN (SELECT agreement_id FROM public.app_pm_agreement_terms WHERE id IN (SELECT terms_id FROM public.app_pm_fees WHERE id IN (${ids('kfe')})))`],
    ['kp', `SELECT id FROM ${t('p')} WHERE id IN (SELECT party_id FROM ${lines} WHERE party_id IS NOT NULL)
      OR id IN (SELECT party_id FROM public.app_pm_lease_parties WHERE lease_id IN (${ids('kl')}))
      OR id IN (SELECT party_id FROM public.app_pm_applications WHERE id IN (${ids('kap')}))
      OR id IN (SELECT party_id FROM public.app_pm_enquiries WHERE id IN (${ids('ke')}))
      OR id IN (SELECT contractor_party_id FROM public.app_pm_requests WHERE id IN (${ids('kr')}))
      OR id IN (SELECT reported_by_party_id FROM public.app_pm_requests WHERE id IN (${ids('kr')}))
      OR id IN (SELECT contractor_party_id FROM public.app_pm_quotes WHERE request_id IN (${ids('kr')}))
      OR id IN (SELECT approved_by_party_id FROM public.app_pm_quotes WHERE request_id IN (${ids('kr')}))
      OR id IN (SELECT contractor_party_id FROM public.app_pm_warranty_claims WHERE request_id IN (${ids('kr')}))
      OR id IN (SELECT supplier_party_id FROM public.app_pm_bills WHERE id IN (${ids('kbl')}))
      OR id IN (SELECT owner_party_id FROM public.app_pm_agreements WHERE id IN (${ids('kag')}))
      OR id IN (SELECT owner_party_id FROM public.app_pm_settlements WHERE id IN (${ids('kse')}))
      OR id IN (SELECT party_id FROM public.app_pm_openings WHERE id IN (${ids('kop')}))`],
    ['h', `SELECT id FROM public.app_handoffs WHERE (source_table = 'app_pm_requests' AND source_id IN (${ids('r')}))
      OR (source_table = 'app_pm_agreements' AND source_id IN (${ids('a')})) OR payload::text LIKE ${note}
      OR (type = 'pm_agreement_review' AND payload->>'number' LIKE 'MA-${run}-%') OR payload->>'unit_id' IN (SELECT id::text FROM ${t('u')})`],
    ['ids', `${ids('p')} UNION ${ids('b')} UNION ${ids('u')} UNION ${ids('a')} UNION ${ids('e')} UNION ${ids('v')} UNION ${ids('ap')} UNION ${ids('l')}
      UNION ${ids('i')} UNION ${ids('r')} UNION ${ids('o')} UNION ${ids('rc')} UNION ${ids('bl')}`],
    ['keep', `${ids('kp')} UNION ${ids('kb')} UNION ${ids('ku')} UNION ${ids('kl')} UNION ${ids('kap')} UNION ${ids('ke')} UNION ${ids('kv')}
      UNION ${ids('kr')} UNION ${ids('ki')} UNION ${ids('krc')} UNION ${ids('kbl')} UNION ${ids('kag')} UNION ${ids('kds')} UNION ${ids('kop')} UNION ${ids('kse')}`],
  ];
}

/**
 * Counts of this run. Plain keys are what `remove` deletes or must leave closed (all 0 afterwards);
 * kept_* keys are the rows the app never lets go (posted journals and what they name) and stay.
 */
function countSql(ctx) {
  const sets = selections(ctx.tag, runId(ctx), (x) => x);
  const minus = (a, b) => `(SELECT count(*) FROM (SELECT id FROM ${a} EXCEPT SELECT id FROM ${b}) z)`;
  const c = (sql) => `(SELECT count(*) FROM ${sql})`;
  const not = (set) => `id NOT IN (SELECT id FROM ${set})`;
  return `WITH ${sets.map(([n, sql]) => `${n} AS (${sql})`).join(',\n  ')}
SELECT jsonb_build_object(
  'people', ${minus('p', 'kp')}, 'buildings', ${minus('b', 'kb')}, 'units', ${minus('u', 'ku')}, 'ownership', ${c('o')},
  'agreements', ${minus('a', 'kag')}, 'agreement_terms', ${c('public.app_pm_agreement_terms WHERE agreement_id IN (SELECT id FROM a EXCEPT SELECT id FROM kag)')},
  'enquiries', ${minus('e', 'ke')}, 'viewings', ${minus('v', 'kv')}, 'applications', ${minus('ap', 'kap')}, 'leases', ${minus('l', 'kl')},
  'lease_versions', ${c('public.app_pm_lease_versions WHERE lease_id IN (SELECT id FROM l EXCEPT SELECT id FROM kl)')},
  'lease_parties', ${c('public.app_pm_lease_parties WHERE lease_id IN (SELECT id FROM l EXCEPT SELECT id FROM kl)')},
  'inspections', ${minus('i', 'ki')}, 'repairs', ${minus('r', 'kr')},
  'quotes', ${c('public.app_pm_quotes WHERE request_id IN (SELECT id FROM r EXCEPT SELECT id FROM kr)')},
  'warranty_claims', ${c('public.app_pm_warranty_claims WHERE request_id IN (SELECT id FROM r EXCEPT SELECT id FROM kr)')},
  'file_links', ${c('public.app_pm_files WHERE entity_id IN (SELECT id FROM ids EXCEPT SELECT id FROM keep)')},
  'request_keys', ${c(`public.app_pm_request_keys WHERE (key LIKE '${ctx.tag}-%' OR entity_id IN (SELECT id FROM ids)) AND coalesce(entity_id NOT IN (SELECT id FROM keep), true)`)}
  ) || jsonb_build_object(
  'dues', ${minus('du', 'kdu')}, 'receipts', ${minus('rc', 'krc')},
  'allocations', ${c(`public.app_pm_allocations WHERE (receipt_id IN (SELECT id FROM rc) OR due_id IN (SELECT id FROM du)) AND ${not('kal')}`)},
  'fees', ${c(`public.app_pm_fees WHERE receipt_id IN (SELECT id FROM rc) AND ${not('kfe')}`)},
  'promises', ${c('public.app_pm_promises WHERE lease_id IN (SELECT id FROM l)')},
  'disputes', ${c('public.app_pm_disputes WHERE lease_id IN (SELECT id FROM l) OR due_id IN (SELECT id FROM du)')},
  'deposit_settlements', ${c(`public.app_pm_deposit_settlements WHERE lease_id IN (SELECT id FROM l) AND ${not('kds')}`)},
  'openings', ${c(`public.app_pm_openings WHERE (note LIKE '%${ctx.tag})%' OR lease_id IN (SELECT id FROM l) OR party_id IN (SELECT id FROM p)) AND ${not('kop')}`)},
  'statements', ${c('public.app_pm_statements WHERE owner_party_id IN (SELECT id FROM p)')},
  'settlements', ${c(`public.app_pm_settlements WHERE owner_party_id IN (SELECT id FROM p) AND ${not('kse')}`)},
  'bills', ${minus('bl', 'kbl')}, 'bill_payments', ${c(`public.app_pm_bill_payments WHERE bill_id IN (SELECT id FROM bl) AND ${not('kbp')}`)}
  ) || jsonb_build_object(
  -- What remove leaves closed: no kept lease still running, and nothing open on the kept rows.
  'running_kept_leases', ${c("public.app_pm_leases WHERE id IN (SELECT id FROM kl) AND status IN ('draft', 'approved', 'active')")},
  'open_work_on_kept_rows', ${c("public.app_pm_viewings WHERE id IN (SELECT id FROM kv) AND status = 'booked'")}
    + ${c("public.app_pm_requests WHERE id IN (SELECT id FROM kr) AND status NOT IN ('completed', 'closed', 'cancelled')")}
    + ${c("public.app_pm_receipts WHERE lease_id IN (SELECT id FROM kl) AND status = 'pending'")}
    + ${c("public.app_pm_bills WHERE id IN (SELECT id FROM kbl) AND status = 'posted' AND corrected_at IS NULL")}
    + ${c("public.app_pm_agreements WHERE id IN (SELECT id FROM kag) AND status IN ('draft', 'active')")}
    + ${c("public.app_pm_units WHERE id IN (SELECT id FROM ku) AND status = 'active'")}
    + ${c("public.app_pm_buildings WHERE id IN (SELECT id FROM kb) AND status = 'active'")}
    + ${c("public.app_pm_parties WHERE id IN (SELECT id FROM kp) AND status = 'active'")}
    + ${c("public.app_pm_inspections WHERE id IN (SELECT id FROM ki) AND status NOT IN ('completed', 'cancelled')")}
    + ${c(`public.app_pm_leases x WHERE x.id IN (SELECT id FROM kl) AND x.status IN ('ended', 'terminated') AND x.moved_in_at IS NOT NULL
        AND (x.moved_out_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_inspections z WHERE z.lease_id = x.id AND z.kind = 'move_out' AND z.status = 'completed'))`)}
    + ${c("public.app_pm_leases x WHERE x.id IN (SELECT id FROM kl) AND (app_private.pm_lease_balance(x.id)->>'overdue')::numeric > 0")},
  'open_handoffs', ${c("public.app_handoffs WHERE id IN (SELECT id FROM h) AND status IN ('open', 'accepted')")}
  ) || jsonb_build_object(
  'kept_people', ${c('kp')}, 'kept_buildings', ${c('kb')}, 'kept_units', ${c('ku')}, 'kept_leases', ${c('kl')},
  'kept_ended_leases', ${c("public.app_pm_leases WHERE id IN (SELECT id FROM kl) AND status IN ('ended', 'terminated', 'cancelled')")},
  'kept_lease_versions', ${c('public.app_pm_lease_versions WHERE lease_id IN (SELECT id FROM kl)')},
  'kept_lease_parties', ${c('public.app_pm_lease_parties WHERE lease_id IN (SELECT id FROM kl)')},
  'kept_enquiries', ${c('ke')}, 'kept_viewings', ${c('kv')}, 'kept_applications', ${c('kap')}
  ) || jsonb_build_object(
  'kept_inspections', ${c('ki')}, 'kept_repairs', ${c('kr')}, 'kept_quotes', ${c('public.app_pm_quotes WHERE request_id IN (SELECT id FROM kr)')},
  'kept_warranty_claims', ${c('public.app_pm_warranty_claims WHERE request_id IN (SELECT id FROM kr)')},
  'kept_agreements', ${c('kag')}, 'kept_agreement_terms', ${c('public.app_pm_agreement_terms WHERE agreement_id IN (SELECT id FROM kag)')}
  ) || jsonb_build_object(
  'kept_dues', ${c('kdu')}, 'kept_receipts', ${c('krc')}, 'kept_allocations', ${c('kal')}, 'kept_fees', ${c('kfe')},
  'kept_deposit_settlements', ${c('kds')}, 'kept_openings', ${c('kop')}, 'kept_settlements', ${c('kse')},
  'kept_bills', ${c('kbl')}, 'kept_bill_payments', ${c('kbp')},
  'kept_file_links', ${c('public.app_pm_files WHERE entity_id IN (SELECT id FROM keep)')},
  'kept_request_keys', ${c('public.app_pm_request_keys WHERE entity_id IN (SELECT id FROM keep)')},
  'kept_journals', ${c('kj')}, 'kept_journal_lines', ${c('public.app_pm_journal_lines WHERE journal_id IN (SELECT id FROM kj)')},
  'kept_handoffs', ${c('h')}, 'kept_handoff_events', ${c('public.app_handoff_events WHERE handoff_id IN (SELECT id FROM h)')},
  'kept_handoff_files', ${c('public.app_handoff_files WHERE handoff_id IN (SELECT id FROM h)')},
  'kept_history', ${c('public.app_pm_log WHERE entity_id IN (SELECT id FROM ids) OR pm_unit_id IN (SELECT id FROM u)')})`;
}

/**
 * Takes this run out. Nothing here changes a trigger, the schema or a guard.
 * 1. As the acting Review account, through the app's own actions, the run is closed the way an office
 *    closes a portfolio: hand-offs still waiting are withdrawn, open repairs cancelled, receipts waiting
 *    verified, what kept leases still owe paid, posted bills paid, booked viewings cancelled, leases not
 *    started cancelled and running ones terminated, tenants moved out with a completed move-out
 *    inspection, the agreements a fee names ended, and the kept units archived.
 * 2. Everything a posted journal does not name is deleted (plain DELETEs, in foreign-key order).
 * 3. The kept buildings and people are archived. What stays is counted under kept_*.
 */
function removeSql(ctx) {
  const tag = ctx.tag;
  const pre = selections(tag, runId(ctx), (x) => `seed_pmx_${x}`);
  const sets = selections(tag, runId(ctx), (x) => `seed_pm_${x}`);
  const temp = (list, prefix) => list.map(([n, sql]) => `DROP TABLE IF EXISTS pg_temp.${prefix}${n};\nCREATE TEMP TABLE ${prefix}${n} ON COMMIT DROP AS ${sql};`).join('\n');
  const why = `'سُحبت بيانات الاختبار من النظام (بيانات تجريبية ${tag})'`;
  return `-- Property management: close this run through the app, then delete what no posted journal names.
RESET ROLE;
${temp(pre, 'seed_pmx_')}
-- Reads for the closing step (SECURITY DEFINER, as the connection's role: the pm tables have no grants).
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_today() RETURNS date LANGUAGE sql STABLE SECURITY DEFINER AS $f$ SELECT app_private.pm_today() $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_repairs() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_requests x WHERE x.id IN (SELECT id FROM seed_pmx_r) AND x.status NOT IN ('completed', 'closed', 'cancelled') ORDER BY x.id $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_handoffs() RETURNS TABLE(id uuid, source_table text, source_id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT h.id, h.source_table, h.source_id FROM public.app_handoffs h WHERE h.id IN (SELECT id FROM seed_pmx_h) AND h.status IN ('open', 'accepted')
     AND h.source_table IN ('app_pm_requests', 'app_pm_agreements') ORDER BY h.opened_at, h.id $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_pending() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_receipts x WHERE x.lease_id IN (SELECT id FROM seed_pmx_kl) AND x.status = 'pending' ORDER BY x.received_on, x.id $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_owing() RETURNS TABLE(id uuid, number text, open numeric, collect boolean) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT l.id, l.number, (SELECT sum(d.amount - d.allocated) FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.due_on <= app_private.pm_today()),
    coalesce((app_private.pm_unit_agreement(l.pm_unit_id, app_private.pm_today())->'terms'->>'can_collect_rent')::boolean, false)
    FROM public.app_pm_leases l WHERE l.id IN (SELECT id FROM seed_pmx_kl)
     AND EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.due_on <= app_private.pm_today() AND d.allocated < d.amount)
   ORDER BY l.number $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_bills() RETURNS TABLE(id uuid, number text, rest numeric) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id, x.number, x.amount - x.paid FROM public.app_pm_bills x WHERE x.id IN (SELECT id FROM seed_pmx_kbl) AND x.status = 'posted' AND x.corrected_at IS NULL
     AND x.amount > x.paid ORDER BY x.id $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_viewings() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_viewings x WHERE x.id IN (SELECT id FROM seed_pmx_kv) AND x.status = 'booked' ORDER BY x.id $f$;
-- Every lease of the run not started yet, and every kept one.
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_leases() RETURNS TABLE(id uuid, unit uuid, status text, kept boolean, moved_in boolean, moved_out boolean)
LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT l.id, l.pm_unit_id, l.status, l.id IN (SELECT id FROM seed_pmx_kl), l.moved_in_at IS NOT NULL, l.moved_out_at IS NOT NULL
    FROM public.app_pm_leases l WHERE l.id IN (SELECT id FROM seed_pmx_kl) OR (l.id IN (SELECT id FROM seed_pmx_l) AND l.status = 'approved') ORDER BY l.number $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_move_out(lease uuid) RETURNS TABLE(done boolean, open uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT EXISTS (SELECT 1 FROM public.app_pm_inspections i WHERE i.lease_id = lease AND i.kind = 'move_out' AND i.status = 'completed'),
    (SELECT i.id FROM public.app_pm_inspections i WHERE i.lease_id = lease AND i.kind = 'move_out' AND i.status = 'open' ORDER BY i.started_at DESC LIMIT 1) $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_items(iid uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT i.items FROM public.app_pm_inspections i WHERE i.id = iid $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_image() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT f.id FROM public.files f WHERE f.id = '${FILES.image[0]}' AND coalesce(f.status, 'active') = 'active' $f$;
-- Read when the agreements are ended, so it includes the fees charged on the receipts paid just before.
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_agreements() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_agreements x WHERE x.id IN (SELECT id FROM seed_pmx_a) AND x.status = 'active'
     AND x.id IN (SELECT t.agreement_id FROM public.app_pm_agreement_terms t JOIN public.app_pm_fees f ON f.terms_id = t.id
       JOIN public.app_pm_receipts r ON r.id = f.receipt_id WHERE r.lease_id IN (SELECT id FROM seed_pmx_l)) ORDER BY x.id $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_units() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_units x WHERE x.id IN (SELECT id FROM seed_pmx_ku) AND x.status = 'active' ORDER BY x.id $f$;
${switchActor(ACTOR)}
SET LOCAL ROLE authenticated;
DO $pm_close$
DECLARE x record; s record; res jsonb; iid uuid; it jsonb; results jsonb; n int; img uuid := pg_temp.pm_rm_image(); today date := pg_temp.pm_rm_today();
  why text := ${why};
BEGIN
  -- Repairs still open are cancelled (which withdraws what they sent to Procurement or Finance); other hand-offs still waiting are withdrawn.
  FOR x IN SELECT * FROM pg_temp.pm_rm_repairs() LOOP
    PERFORM public.app_pm_maintenance_action('cancel', jsonb_build_object('id', x.id, 'reason', why));
  END LOOP;
  FOR x IN SELECT * FROM pg_temp.pm_rm_handoffs() LOOP
    IF x.source_table = 'app_pm_requests' THEN
      PERFORM public.app_pm_route_action('withdraw', jsonb_build_object('request_id', x.source_id, 'handoff_id', x.id, 'reason', why));
    ELSE
      PERFORM public.app_pm_agreement_review_action('withdraw', jsonb_build_object('agreement_id', x.source_id, 'handoff_id', x.id, 'reason', why));
    END IF;
  END LOOP;
  -- Receipts waiting for verification are verified, and what a kept lease still owes is paid, so no kept tenant is left in arrears.
  FOR x IN SELECT * FROM pg_temp.pm_rm_pending() LOOP
    PERFORM public.app_pm_rent_action('receipt_verify', jsonb_build_object('id', x.id));
  END LOOP;
  FOR x IN SELECT * FROM pg_temp.pm_rm_owing() LOOP
    res := public.app_pm_rent_action('receipt_record', jsonb_build_object('lease_id', x.id, 'amount', x.open, 'received_on', today,
      'method', CASE WHEN x.collect THEN 'bank_transfer' ELSE 'owner_direct' END, 'reference', 'RM-' || x.number,
      'request_id', '${tag}-rm-' || x.number, 'evidence', '[]'::jsonb));
    PERFORM public.app_pm_rent_action('receipt_verify', jsonb_build_object('id', res->>'id'));
  END LOOP;
  -- Bills posted and still owed are paid.
  FOR x IN SELECT * FROM pg_temp.pm_rm_bills() LOOP
    PERFORM public.app_pm_finance_action('bill_pay', jsonb_build_object('id', x.id, 'amount', x.rest, 'paid_on', today, 'reference', 'RM-' || coalesce(x.number, x.id::text)));
  END LOOP;
  FOR x IN SELECT * FROM pg_temp.pm_rm_viewings() LOOP
    PERFORM public.app_pm_leasing_action('viewing_result', jsonb_build_object('id', x.id, 'status', 'cancelled', 'outcome', why));
  END LOOP;
  -- Leases: one not started is cancelled, a running one terminated today; a tenant who moved in moves out, with the move-out inspection done.
  FOR x IN SELECT * FROM pg_temp.pm_rm_leases() LOOP
    IF x.status = 'approved' AND NOT x.moved_in THEN
      PERFORM public.app_pm_leasing_action('cancel', jsonb_build_object('id', x.id, 'reason', why));
    ELSIF x.status = 'active' THEN
      PERFORM public.app_pm_leasing_action('terminate', jsonb_build_object('id', x.id, 'ended_on', today, 'reason', why));
    END IF;
    IF x.kept AND x.moved_in AND x.status IN ('active', 'ended', 'terminated') THEN
      IF NOT x.moved_out THEN PERFORM public.app_pm_leasing_action('move_out', jsonb_build_object('id', x.id, 'keys_returned', true)); END IF;
      SELECT * INTO s FROM pg_temp.pm_rm_move_out(x.id);
      IF NOT s.done AND img IS NOT NULL THEN
        iid := coalesce(s.open, (public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', x.unit, 'lease_id', x.id, 'kind', 'move_out'))->>'id')::uuid);
        results := '{}'::jsonb; n := 0;
        FOR it IN SELECT v FROM jsonb_array_elements(pg_temp.pm_rm_items(iid)) v LOOP
          n := n + 1;
          results := results || jsonb_build_object(it->>'key', jsonb_build_object('condition', 'good',
            'reading', CASE WHEN coalesce((it->>'reading')::boolean, false) THEN lpad((1000 + n * 137)::text, 5, '0') END));
          IF coalesce((it->>'photo_required')::boolean, false) THEN
            PERFORM public.app_pm_inspection_action('photo_link', jsonb_build_object('id', iid, 'item_key', it->>'key', 'file_id', img));
          END IF;
        END LOOP;
        PERFORM public.app_pm_inspection_action('save', jsonb_build_object('id', iid, 'results', results, 'keys_count', 2, 'notes', why));
        PERFORM public.app_pm_inspection_action('complete', jsonb_build_object('id', iid, 'outcome', 'ready'));
      END IF;
    END IF;
  END LOOP;
  -- The agreements a fee was charged under end today, and the kept units leave management.
  FOR x IN SELECT * FROM pg_temp.pm_rm_agreements() LOOP
    PERFORM public.app_pm_agreement_action('end', jsonb_build_object('id', x.id, 'ends_on', today, 'reason', why));
  END LOOP;
  FOR x IN SELECT * FROM pg_temp.pm_rm_units() LOOP
    PERFORM public.app_pm_property_action('unit_archive', jsonb_build_object('id', x.id, 'reason', why));
  END LOOP;
END
$pm_close$;
RESET ROLE;
-- Kept, because the app never deletes them: the change history, hand-offs and their events, posted journals, the rows
-- they name (dues, receipts, allocations, fees, deposit settlements, openings, owner settlements, bills, payments) and
-- what those rows need. Everything else of the run goes.
${temp(sets, 'seed_pm_')}
DELETE FROM public.app_pm_disputes WHERE lease_id IN (SELECT id FROM seed_pm_l) OR due_id IN (SELECT id FROM seed_pm_du);
DELETE FROM public.app_pm_promises WHERE lease_id IN (SELECT id FROM seed_pm_l);
DELETE FROM public.app_pm_allocations WHERE (receipt_id IN (SELECT id FROM seed_pm_rc) OR due_id IN (SELECT id FROM seed_pm_du)) AND id NOT IN (SELECT id FROM seed_pm_kal);
DELETE FROM public.app_pm_fees WHERE receipt_id IN (SELECT id FROM seed_pm_rc) AND id NOT IN (SELECT id FROM seed_pm_kfe);
DELETE FROM public.app_pm_deposit_settlements WHERE lease_id IN (SELECT id FROM seed_pm_l) AND id NOT IN (SELECT id FROM seed_pm_kds);
DELETE FROM public.app_pm_openings WHERE (note LIKE '%${tag})%' OR lease_id IN (SELECT id FROM seed_pm_l) OR party_id IN (SELECT id FROM seed_pm_p)) AND id NOT IN (SELECT id FROM seed_pm_kop);
DELETE FROM public.app_pm_statements WHERE owner_party_id IN (SELECT id FROM seed_pm_p);
DELETE FROM public.app_pm_settlements WHERE owner_party_id IN (SELECT id FROM seed_pm_p) AND id NOT IN (SELECT id FROM seed_pm_kse);
DELETE FROM public.app_pm_bill_payments WHERE bill_id IN (SELECT id FROM seed_pm_bl) AND id NOT IN (SELECT id FROM seed_pm_kbp);
DELETE FROM public.app_pm_bills WHERE id IN (SELECT id FROM seed_pm_bl EXCEPT SELECT id FROM seed_pm_kbl);
DELETE FROM public.app_pm_dues WHERE id IN (SELECT id FROM seed_pm_du EXCEPT SELECT id FROM seed_pm_kdu);
DELETE FROM public.app_pm_receipts WHERE id IN (SELECT id FROM seed_pm_rc EXCEPT SELECT id FROM seed_pm_krc);
DELETE FROM public.app_pm_request_keys WHERE (key LIKE '${tag}-%' OR entity_id IN (SELECT id FROM seed_pm_ids)) AND coalesce(entity_id NOT IN (SELECT id FROM seed_pm_keep), true);
DELETE FROM public.app_pm_files WHERE entity_id IN (SELECT id FROM seed_pm_ids EXCEPT SELECT id FROM seed_pm_keep);
DELETE FROM public.app_pm_warranty_claims WHERE request_id IN (SELECT id FROM seed_pm_r EXCEPT SELECT id FROM seed_pm_kr);
DELETE FROM public.app_pm_quotes WHERE request_id IN (SELECT id FROM seed_pm_r EXCEPT SELECT id FROM seed_pm_kr);
DELETE FROM public.app_pm_requests WHERE id IN (SELECT id FROM seed_pm_r EXCEPT SELECT id FROM seed_pm_kr);
DELETE FROM public.app_pm_inspections WHERE id IN (SELECT id FROM seed_pm_i EXCEPT SELECT id FROM seed_pm_ki);
DELETE FROM public.app_pm_leases WHERE id IN (SELECT id FROM seed_pm_l EXCEPT SELECT id FROM seed_pm_kl);
DELETE FROM public.app_pm_viewings WHERE id IN (SELECT id FROM seed_pm_v EXCEPT SELECT id FROM seed_pm_kv);
DELETE FROM public.app_pm_applications WHERE id IN (SELECT id FROM seed_pm_ap EXCEPT SELECT id FROM seed_pm_kap);
DELETE FROM public.app_pm_enquiries WHERE id IN (SELECT id FROM seed_pm_e EXCEPT SELECT id FROM seed_pm_ke);
DELETE FROM public.app_pm_agreement_units WHERE agreement_id IN (SELECT id FROM seed_pm_kag) AND pm_unit_id NOT IN (SELECT id FROM seed_pm_ku);
DELETE FROM public.app_pm_agreements WHERE id IN (SELECT id FROM seed_pm_a EXCEPT SELECT id FROM seed_pm_kag);
DELETE FROM public.app_pm_ownership WHERE id IN (SELECT id FROM seed_pm_o);
DELETE FROM public.app_pm_units WHERE id IN (SELECT id FROM seed_pm_u EXCEPT SELECT id FROM seed_pm_ku);
DELETE FROM public.app_pm_buildings WHERE id IN (SELECT id FROM seed_pm_b EXCEPT SELECT id FROM seed_pm_kb);
DELETE FROM public.app_pm_parties WHERE id IN (SELECT id FROM seed_pm_p EXCEPT SELECT id FROM seed_pm_kp);
-- The kept buildings and people leave the lists too.
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_buildings() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_buildings x WHERE x.id IN (SELECT id FROM seed_pm_kb) AND x.status = 'active' ORDER BY x.id $f$;
CREATE OR REPLACE FUNCTION pg_temp.pm_rm_parties() RETURNS TABLE(id uuid) LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT x.id FROM public.app_pm_parties x WHERE x.id IN (SELECT id FROM seed_pm_kp) AND x.status = 'active' ORDER BY x.id $f$;
SET LOCAL ROLE authenticated;
DO $pm_close_people$
DECLARE x record; why text := ${why};
BEGIN
  FOR x IN SELECT * FROM pg_temp.pm_rm_buildings() LOOP
    PERFORM public.app_pm_property_action('building_archive', jsonb_build_object('id', x.id, 'reason', why));
  END LOOP;
  FOR x IN SELECT * FROM pg_temp.pm_rm_parties() LOOP
    PERFORM public.app_pm_party_action('archive', jsonb_build_object('id', x.id, 'reason', why));
  END LOOP;
END
$pm_close_people$;
RESET ROLE;`;
}

export default {
  name: 'property',
  workspace: 'property',
  order: 50,
  phoneBase: BASE,
  plan: (ctx) => {
    const s = sizes(ctx);
    return `${s.nC + s.nO + s.nT + s.nG + s.nA} people + up to ${s.nBuy} Sales buyers (${s.nO} owners, ${s.nT} tenants, ${s.nG} guarantors, ${s.nA} applicants, `
      + `${s.nC} contractors), ${s.nB + 1} buildings, ${s.nU} units with ownership, an agreement per owner (draft, active, renewed, ended, cancelled; `
      + `fee changes; Legal reviews), leases through move-in and move-out with their inspections and versions, ${s.nE} enquiries with viewings and `
      + `applications, unit states and marketing, ${s.nR}+ repairs (quotes, pictures, completion, warranty, bills, hand-offs), and in every `
      + `building but the newly handed-over ones (every eighth, the developer's empty inventory units) rent schedules, receipts (about one running `
      + `lease in eight behind), promises, disputes, deposits, openings, bills, owner statements and settlements. remove keeps what posted journals `
      + `name and closes it: leases terminated, tenants moved out, units, buildings and people archived.`;
  },
  parts: (ctx) => {
    const s = sizes(ctx);
    const code = runCode(ctx);
    const run = runId(ctx);
    const summary = `SELECT (${countSql(ctx)})`;
    const out = [
      { label: 'people: contractors and owners', body: head(s, partiesOwners(s)) },
      { label: 'people: tenants and guarantors', body: head(s, partiesTenants(s)) },
      { label: 'people: applicants and Sales buyers', body: head(s, partiesApplicantsBuyers(s)) },
      { label: 'buildings', body: head(s, buildingsPart(s, code)) },
    ];
    const unitParts = ranges(s.nU, 90).length;
    const bStep = Math.ceil(s.nB / unitParts);
    for (let p = 0; p < unitParts; p += 1) {
      out.push({ label: `units and ownership ${p + 1}`, body: head(s, unitsPart(s, p * bStep, Math.min(s.nB, (p + 1) * bStep), p === 0)) });
    }
    out.push({ label: 'management agreements', body: head(s, agreementsPart(s, run)) });
    ranges(s.nU, 60).forEach(([k0, k1], p) => out.push({ label: `leases ${p + 1}`, body: head(s, leasesPart(s, run, k0, k1)) }));
    ranges(s.nU, 90).forEach(([k0, k1], p) => out.push({ label: `rent ${p + 1}`, body: head(s, rentPart(s, k0, k1)) }));
    ranges(s.nE, 80).forEach(([e0, e1], p) => out.push({ label: `enquiries, viewings and applications ${p + 1}`, body: head(s, pipelinePart(s, run, e0, e1)) }));
    out.push({ label: 'unit states and marketing', body: head(s, statesPart(s, run)) });
    out.push({ label: 'inspections', body: head(s, inspectionsPart()) });
    ranges(s.nR, 80).forEach(([i0, i1], p) => out.push({ label: `repairs ${p + 1}`, body: head(s, maintenancePart(s, i0, i1, p === 0)) }));
    out.push({ label: 'owner statements and settlements', body: head(s, ownerMoneyPart(run)) });
    return out.map((part) => ({ ...part, summary }));
  },
  remove: (ctx) => removeSql(ctx),
  count: (ctx) => `SELECT (${countSql(ctx)})`,
};
