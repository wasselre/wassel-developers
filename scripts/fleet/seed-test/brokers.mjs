/**
 * The Brokers workspace («الوسطاء», docs/sales/brokers-and-collections.md, docs/sales/broker-portal.md).
 *
 * Everything goes through the app's own functions as the browser calls them
 * (src/lib/commerce/brokers.ts, brokerPortal.ts): app_broker_action (broker_save,
 * registration_save, registration_end), app_broker_review_action (request_file,
 * request_approve, request_reject), app_broker_portal_action (mandate_save, mandate_revoke,
 * link_issue, link_revoke). Requests are filed by the acting account and reviewed as
 * "Review · Sales manager", who also grants the mandates.
 *
 * Marker: a broker's FAL licence is `<tag>-0001` (the table has no notes field). Every other
 * row is a child of those brokers. Phones: seed_phone(1200 + i), passing over a number another
 * live run's broker holds (phones are unique per workspace).
 *
 * The functions stamp now(); two service parts move the run's own rows back in time so the
 * registrations, mandates and links have every state (live, expired, ended, replaced,
 * withdrawn) and a year of history.
 *
 * Not seeded:
 * - portal-origin requests and portal events: only the public portal writes them, it needs a
 *   broker's link token, and its events are append-only with a key on the broker, so a run
 *   that had them could not be removed. Requests here are staff-filed («request_file»).
 * - commissions, unless the company has a reservation signature: a commission is made only by
 *   confirming a reservation for a registered client (a trigger on records). The last part takes
 *   a few of this run's open reservation requests (Sales module, on this run's units), registers
 *   their clients with this run's brokers and confirms them through app_inventory_action, with an
 *   existing TEST PDF as the signed form and as the payment evidence (attach only links a file
 *   that exists; nothing is uploaded or sent). confirm_reservation signs for the company from
 *   Sales settings → Reservation form; while that has no signatory and signature (TEST today)
 *   the part writes nothing and its summary says why. Each reservation is its own
 *   subtransaction, and the part fails if any outbound or AI queue row was written.
 * - files approved for brokers: they approve the company's existing project files and have
 *   no field for a marker.
 * - rules (registration days, one broker per client, default percent): a setting.
 *
 * Kept after remove (count's kept_ keys): the app_commerce_log rows these functions write are
 * append-only by design (trigger app_commerce_log_immutable), and the app_access_audit rows for
 * mandates and links are the access audit. remove leaves both, as the shared rules require; no
 * key on them points at the removed rows. Reservations this run confirmed, and their company
 * signatures and inventory events, can never be deleted either; their commissions are.
 */
import { switchActor, text } from './sql.mjs';

const OWNER = 'Review · System owner';
const REVIEWER = 'Review · Sales manager';
const PHONE_BASE = 1200;
const PHONE_SPAN = 400; // the next module's numbers start at 1600
const FICTION = "'^(447700900[0-9]{3}|1[0-9]{3}5550[0-9]{3})$'";

const arr = (list) => `ARRAY[${list.map(text).join(', ')}]`;
/** Continue as another existing reviewer account (the role stays authenticated). */
const actAs = (name) => `RESET ROLE;\n${switchActor(name)}\nSET LOCAL ROLE authenticated;`;

const REG_NOTES = ['أحضر العميل لزيارة المشروع', 'تواصل عبر واتساب', 'عميل من معرض العقار', 'مهتم بفيلا', 'يبحث عن شقة ثلاث غرف', 'عميل مستثمر'];
const END_REASONS = ['طلب الوسيط إنهاء التسجيل', 'العميل تعامل مباشرة مع الشركة', 'تسجيل مكرر بالخطأ', 'انتهى التعاون مع الوسيط'];
const FILE_REASONS = ['الوسيط يقول إن العميل تواصل معه أولاً', 'العميل طلب التعامل مع هذا الوسيط', 'الوسيط قدّم إثبات زيارة للمشروع', 'التسجيل السابق لم يعد فعّالاً'];
const APPROVE_REASONS = ['تحققنا من إثبات الوسيط', 'العميل أكد التعامل مع الوسيط الجديد', 'الوسيط الأول لم يتابع العميل'];
const REJECT_REASONS = ['العميل مسجل مع وسيط آخر ولا يوجد إثبات', 'رقم الجوال لا يطابق العميل', 'طلب مكرر'];
const MANDATE_NOTES = ['تفويض تسويق حصري للمرحلة الأولى', 'تفويض غير حصري', 'يشمل الفلل فقط', 'تفويض لمدة المعرض'];
const MANDATE_REVOKE = ['انتهى الاتفاق مع المكتب', 'مخالفة سياسة التسويق', 'طلب الوسيط إيقاف التسويق'];
const LINK_LABELS = ['رابط واتساب', 'معرض العقار', 'مكتب الوسيط', 'حملة الصيف', 'رابط مؤقت', 'Broker office', 'Expo stand'];
const LINK_REVOKE = ['تغيّر رقم الوسيط', 'أُصدر رابط جديد', 'انتهى التعاون'];

const ours = (T) => `(SELECT id FROM public.app_brokers WHERE fal_licence LIKE '${T}-%')`;

/** Existing TEST PDFs the owner allowed as evidence (ROUND2 §1): the signed form first, then samples. */
const EVIDENCE = ['e3af7730-dcf2-44b2-bb54-1b38741fffdf', '0304d5cf-b6b8-434c-9d43-ed8075185f23', '452c3e07-cdd4-45f3-b136-7f4e4d354d6a',
  'ec2a3b0c-fe64-4e0e-ab21-dd2a016655f1', '10ab72b1-bb59-4ce7-b842-ace4680158c6'];
const evidence = `ARRAY[${EVIDENCE.map(text).join(', ')}]`;
const mineSql = (T, alias) => `(${alias}.data::text ~ '${T}([^a-z0-9]|$)')`;
/** Reservations this run confirmed (permanent): a this-run client and one of the evidence PDFs. */
const keptReservations = (T) => `(SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
    JOIN public.records c ON c.id::text = coalesce(r.data->'client_id'->>0, r.data->>'client_id') AND ${mineSql(T, 'c')}
   WHERE r.data->>'reservation_status' IN ('confirmed', 'sold') AND r.data->>'payment_evidence_file_id' = ANY (${evidence}))`;

/**
 * Read-only lookups of this run's rows and of reference rows. The tables are closed to
 * browsers, so these run as the connection's role (like the prelude's seed_members); every
 * write still goes through the app's functions as the acting account.
 */
function readers(T, names) {
  const mine = `(r.data::text ~ '${T}([^a-z0-9]|$)')`;
  const fn = (name, returns, body, how = 'sql STABLE SECURITY DEFINER') => `CREATE OR REPLACE FUNCTION pg_temp.${name} RETURNS ${returns} LANGUAGE ${how} AS $f$ ${body} $f$;`;
  const all = {
    rows: fn('brk_rows()', 'SETOF public.app_brokers', `SELECT * FROM public.app_brokers WHERE fal_licence LIKE '${T}-%' ORDER BY fal_licence`),
    active: fn('brk_active()', 'uuid[]', `SELECT coalesce(array_agg(id ORDER BY fal_licence), '{}') FROM public.app_brokers WHERE fal_licence LIKE '${T}-%' AND status = 'active'`),
    regs: fn('brk_regs()', 'SETOF public.app_broker_registrations', `SELECT * FROM public.app_broker_registrations WHERE broker_id IN ${ours(T)} ORDER BY registered_at, id`),
    requests: fn('brk_requests()', 'SETOF public.app_broker_registration_requests', `SELECT * FROM public.app_broker_registration_requests WHERE broker_id IN ${ours(T)} ORDER BY created_at, id`),
    // Clients a broker may still take: not retired, no live registration with anyone; this run's first.
    free: fn('brk_free_clients(lim int)', 'SETOF uuid', `SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'
  WHERE coalesce(r.data->>'is_retired', 'false') <> 'true'
    AND NOT EXISTS (SELECT 1 FROM public.app_broker_registrations g WHERE g.client_id = r.id AND g.status = 'active' AND g.expires_at > now())
  ORDER BY ${mine} DESC, r.created_at, r.id LIMIT lim`),
    // A request copies the client's phone: only clients whose number is reserved for fiction.
    fiction: fn('brk_fiction(c uuid)', 'boolean', `SELECT coalesce((SELECT public.ksa_phone_canon(coalesce(r.data->>'phone_number', r.data->>'client_phone', r.data->>'phone', r.data->>'mobile')) ~ ${FICTION}
  FROM public.records r WHERE r.id = c), false)`),
    // Projects: this run's (the inventory module) when there are a few, otherwise every project.
    projects: fn('brk_projects()', 'uuid[]', `WITH p AS (SELECT r.id, r.created_at, ${mine} AS mine FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects')
  SELECT coalesce(array_agg(id ORDER BY created_at, id), '{}') FROM p WHERE mine OR (SELECT count(*) FROM p WHERE mine) < 3`),
    // confirm_reservation signs for the company from Sales settings → Reservation form.
    gate: fn('brk_sign_ready()', 'boolean', `SELECT coalesce((SELECT nullif(f->>'signature_image', '') IS NOT NULL AND nullif(btrim(f->'signatory'->>'name'), '') IS NOT NULL
  FROM (SELECT (app_private.reservation_form()).form AS f) x), false)`),
    pdfs: fn('brk_pdfs()', 'uuid[]', `SELECT coalesce(array_agg(id ORDER BY array_position(${evidence}::uuid[], id)), '{}') FROM public.files
  WHERE id = ANY (${evidence}::uuid[]) AND mime_type = 'application/pdf'`),
    // This run's open reservation requests (Sales module) on this run's units, one per unit.
    drafts: fn('brk_drafts(lim int)', 'TABLE(tx uuid, unit uuid, client uuid, project uuid, requested_at timestamptz)', `SELECT x.tx, x.unit, x.client, x.project, x.created_at FROM (
  SELECT DISTINCT ON (u.id) r.id AS tx, u.id AS unit, c.id AS client, r.created_at,
    coalesce(app_private.inventory_id(r.data->'project_master_id'), app_private.inventory_id(r.data->'project_id'), app_private.inventory_id(u.data->'project_id')) AS project
    FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
    JOIN public.records c ON c.id = app_private.inventory_id(r.data->'client_id') AND ${mineSql(T, 'c')}
    JOIN public.records u ON u.id = app_private.inventory_id(r.data->'unit_id') AND ${mineSql(T, 'u')}
   WHERE r.data->>'reservation_status' = 'draft' AND (r.data->>'expires_at')::timestamptz > now()
     AND u.data->>'unit_status' IN ('available', 'under_offer', 'requested_reservation')
   ORDER BY u.id, r.created_at, r.id) x WHERE x.project IS NOT NULL ORDER BY x.created_at, x.tx LIMIT lim`),
    // A live registration with a broker that is not this run's (that client is left alone).
    otherLive: fn('brk_other_live(c uuid)', 'boolean', `SELECT EXISTS (SELECT 1 FROM public.app_broker_registrations g WHERE g.client_id = c AND g.status = 'active'
  AND g.expires_at > now() AND g.broker_id NOT IN ${ours(T)})`),
    oursLive: fn('brk_ours_live(c uuid)', 'TABLE(broker uuid, project uuid, active boolean)', `SELECT g.broker_id, g.project_id, b.status = 'active'
  FROM public.app_broker_registrations g JOIN public.app_brokers b ON b.id = g.broker_id AND b.fal_licence LIKE '${T}-%'
  WHERE g.client_id = c AND g.status = 'active' AND g.expires_at > now()`),
    commission: fn('brk_commission(t uuid)', 'uuid', `SELECT id FROM public.app_commissions WHERE reservation_id = t`),
    // The commission's registration was made after the reservation request (the basis warning).
    late: fn('brk_late(cm uuid)', 'boolean', `SELECT coalesce((SELECT g.registered_at > t.created_at FROM public.app_commissions c
  JOIN public.app_broker_registrations g ON g.id = c.registration_id JOIN public.records t ON t.id = c.reservation_id WHERE c.id = cm), true)`),
    // A broker registers a client before the client asks to reserve (what the commission basis
    // checks). The app stamps now(), so this run's own registration is moved to before the request.
    regBefore: fn('brk_reg_before(c uuid, p uuid, t timestamptz)', 'void', `UPDATE public.app_broker_registrations g
  SET registered_at = x.at, expires_at = (((x.at AT TIME ZONE 'Asia/Riyadh')::date + 91)::timestamp AT TIME ZONE 'Asia/Riyadh')
  FROM (SELECT id, t - make_interval(days => 1 + floor(random() * 20)::int, hours => floor(random() * 8)::int) AS at FROM public.app_broker_registrations
         WHERE client_id = c AND project_id = p AND status = 'active' AND registered_at >= t AND broker_id IN ${ours(T)}) x
  WHERE g.id = x.id`, 'sql VOLATILE SECURITY DEFINER'),
    // The broker has a mandate open today (what link_issue asks for).
    live: fn('brk_live(b uuid)', 'boolean', `SELECT EXISTS (SELECT 1 FROM public.app_broker_mandates m WHERE m.broker_id = b AND m.status = 'active'
  AND app_private.broker_project_terms(b, m.project_id) IS NOT NULL)`),
  };
  return `RESET ROLE;\n${names.map((n) => all[n]).join('\n')}\nSET LOCAL ROLE authenticated;`;
}

/** A refusal the rules may give on some data (WS409) skips that row; anything else stops. */
const skip = (what) => `EXCEPTION WHEN SQLSTATE 'WS409' THEN skipped := skipped + 1; RAISE NOTICE 'seed-test brokers: % skipped: %', ${text(what)}, SQLERRM;`;
const report = (key) => `PERFORM set_config('seed.brk_${key}', skipped::text, true);`;

function brokersPart(T, from, to) {
  return `RESET ROLE;
CREATE OR REPLACE FUNCTION pg_temp.brk_phone_taken(ph text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $f$ SELECT EXISTS (SELECT 1 FROM public.app_brokers WHERE phone = ph) $f$;
SET LOCAL ROLE authenticated;
DO $brk$
DECLARE i int; k int := ${from - 1}; p jsonb; w jsonb; office boolean; english boolean; company text; pct text;
BEGIN
  FOR i IN ${from}..${to} LOOP
    -- A broker's phone is unique, so a number another run still holds is passed over (the
    -- module's own range only).
    k := k + 1;
    WHILE pg_temp.brk_phone_taken(pg_temp.seed_phone(${PHONE_BASE} + k)) LOOP k := k + 1; END LOOP;
    IF k >= ${PHONE_SPAN} THEN RAISE EXCEPTION 'seed-test brokers: no free phone left in this module''s range'; END IF;
    p := pg_temp.seed_person(${PHONE_BASE} + k);
    office := pg_temp.seed_chance(0.4);
    english := pg_temp.seed_chance(0.2);
    company := '';
    IF office THEN
      w := pg_temp.seed_pool('company_word');
      company := CASE WHEN english THEN (w->>'en') || ' Real Estate' ELSE 'مكتب ' || (w->>'ar') || ' العقاري' END;
    END IF;
    pct := CASE WHEN pg_temp.seed_chance(0.5) THEN '' ELSE pg_temp.seed_pick(ARRAY['1.5', '2', '2', '2.5', '3', '3.5']) END;
    PERFORM public.app_broker_action('broker_save', jsonb_build_object(
      'name', CASE WHEN english THEN p->>'name_en' ELSE p->>'name_ar' END,
      'company', company, 'phone', p->>'phone',
      'fal_licence', '${T}-' || lpad(i::text, 4, '0'),
      'status', 'active', 'commission_percent', pct));
  END LOOP;
END $brk$;`;
}

function registrationsPart(T, count) {
  return `${readers(T, ['active', 'projects', 'free'])}
DO $reg$
DECLARE brokers uuid[] := pg_temp.brk_active(); projects uuid[] := pg_temp.brk_projects(); c uuid; b uuid; pr uuid; skipped int := 0;
BEGIN
  IF cardinality(brokers) = 0 OR cardinality(projects) = 0 THEN RETURN; END IF;
  FOR c IN SELECT * FROM pg_temp.brk_free_clients(${count}) LOOP
    b := pg_temp.seed_pick(brokers);
    pr := pg_temp.seed_pick(projects);
    BEGIN
      PERFORM public.app_broker_action('registration_save', jsonb_build_object('broker_id', b, 'client_id', c, 'project_id', pr,
        'note', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(REG_NOTES)}))));
      -- The same broker may hold the client for a second project.
      IF cardinality(projects) > 1 AND pg_temp.seed_chance(0.3) THEN
        PERFORM public.app_broker_action('registration_save', jsonb_build_object('broker_id', b, 'client_id', c,
          'project_id', pg_temp.seed_pick(array_remove(projects, pr)), 'note', pg_temp.seed_note_ar(NULL)));
      END IF;
    ${skip('registration')}
    END;
  END LOOP;
  ${report('registrations')}
END $reg$;`;
}

/** Service part: the first registrations spread over the last year; about a third has run out. */
function registrationDates(T) {
  return `WITH x AS (
  SELECT r.id, least(now() - interval '1 day', CASE WHEN random() < 0.3 THEN pg_temp.seed_at(-pg_temp.seed_int(100, 330), pg_temp.seed_int(9, 21))
                    ELSE pg_temp.seed_at(-pg_temp.seed_int(9, 85), pg_temp.seed_int(9, 21)) END) AS at
    FROM public.app_broker_registrations r JOIN public.app_brokers b ON b.id = r.broker_id
   WHERE b.fal_licence LIKE '${T}-%' AND r.registered_at > now() - interval '12 hours')
UPDATE public.app_broker_registrations r SET registered_at = x.at,
  expires_at = (((x.at AT TIME ZONE 'Asia/Riyadh')::date + 91)::timestamp AT TIME ZONE 'Asia/Riyadh')
  FROM x WHERE r.id = x.id;`;
}

function secondWavePart(T) {
  return `${readers(T, ['active', 'regs'])}
DO $wave$
DECLARE brokers uuid[] := pg_temp.brk_active(); r record; nb uuid; skipped int := 0;
BEGIN
  -- A client whose registration ran out is registered again, with another broker.
  FOR r IN SELECT DISTINCT ON (x.client_id) x.* FROM pg_temp.brk_regs() x
            WHERE x.status = 'active' AND x.expires_at <= now()
              AND NOT EXISTS (SELECT 1 FROM pg_temp.brk_regs() y WHERE y.client_id = x.client_id AND y.status = 'active' AND y.expires_at > now())
            ORDER BY x.client_id, x.registered_at LOOP
    CONTINUE WHEN NOT pg_temp.seed_chance(0.5);
    nb := pg_temp.seed_pick(array_remove(brokers, r.broker_id));
    CONTINUE WHEN nb IS NULL;
    BEGIN
      PERFORM public.app_broker_action('registration_save', jsonb_build_object('broker_id', nb, 'client_id', r.client_id, 'project_id', r.project_id,
        'note', pg_temp.seed_note_ar('سُجّل من جديد بعد انتهاء التسجيل السابق')));
    ${skip('second registration')}
    END;
  END LOOP;
  -- Some live registrations are ended by hand, with a reason.
  FOR r IN SELECT x.* FROM pg_temp.brk_regs() x WHERE x.status = 'active' AND x.expires_at > now() AND x.registered_at < now() - interval '12 hours' LOOP
    CONTINUE WHEN NOT pg_temp.seed_chance(0.18);
    PERFORM public.app_broker_action('registration_end', jsonb_build_object('id', r.id, 'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(END_REASONS)}))));
  END LOOP;
  ${report('second_wave')}
END $wave$;`;
}

function requestsPart(T, count) {
  return `${readers(T, ['active', 'projects', 'regs', 'requests', 'fiction'])}
DO $req$
DECLARE brokers uuid[] := pg_temp.brk_active(); projects uuid[] := pg_temp.brk_projects(); r record; nb uuid; k int := 0; skipped int := 0;
BEGIN
  -- Another broker says the client is theirs: a person files it for review.
  FOR r IN SELECT DISTINCT ON (x.client_id) x.* FROM pg_temp.brk_regs() x
            WHERE x.status = 'active' AND x.expires_at > now() AND pg_temp.brk_fiction(x.client_id)
            ORDER BY x.client_id, x.registered_at LOOP
    EXIT WHEN k >= ${count};
    nb := pg_temp.seed_pick(array_remove(brokers, r.broker_id));
    CONTINUE WHEN nb IS NULL;
    BEGIN
      PERFORM public.app_broker_review_action('request_file', jsonb_build_object('broker_id', nb, 'client_id', r.client_id,
        'project_id', CASE WHEN pg_temp.seed_chance(0.75) THEN r.project_id ELSE pg_temp.seed_pick(projects) END,
        'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(FILE_REASONS)}))));
      k := k + 1;
    ${skip('request')}
    END;
  END LOOP;
  ${report('requests')}
END $req$;
${actAs(REVIEWER)}
DO $rev$
DECLARE q record; roll float8; skipped int := 0;
BEGIN
  -- The reviewer approves some (replacing the first broker), rejects some and leaves the rest waiting.
  FOR q IN SELECT * FROM pg_temp.brk_requests() WHERE status = 'pending' LOOP
    roll := random();
    BEGIN
      IF roll < 0.35 THEN
        PERFORM public.app_broker_review_action('request_approve', jsonb_build_object('id', q.id, 'resolution', 'replace',
          'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(APPROVE_REASONS)}))));
      ELSIF roll < 0.65 THEN
        PERFORM public.app_broker_review_action('request_reject', jsonb_build_object('id', q.id,
          'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(REJECT_REASONS)}))));
      END IF;
    ${skip('review')}
    END;
  END LOOP;
  ${report('reviews')}
END $rev$;
${actAs(OWNER)}`;
}

function mandatesPart(T, half) {
  return `${readers(T, ['active', 'projects'])}
${actAs(REVIEWER)}
DO $man$
DECLARE all_b uuid[] := pg_temp.brk_active(); b uuid; projects uuid[] := pg_temp.brk_projects(); ps uuid[]; pr uuid; j int; n int;
  today date := pg_temp.seed_day(0); s date; e date; shown boolean; until date; res jsonb;
BEGIN
  IF cardinality(projects) = 0 THEN RETURN; END IF;
  FOR n IN 1..cardinality(all_b) LOOP
    CONTINUE WHEN n % 2 <> ${half};
    b := all_b[n];
    CONTINUE WHEN NOT pg_temp.seed_chance(0.85);
    ps := ARRAY(SELECT x FROM unnest(projects) x ORDER BY random());
    FOR j IN 1..least(cardinality(ps), pg_temp.seed_int(1, 3)) LOOP
      pr := ps[j];
      -- Most started within the past year; a few start soon.
      s := CASE WHEN pg_temp.seed_chance(0.1) THEN today + pg_temp.seed_int(5, 45) ELSE today - pg_temp.seed_int(0, 300) END;
      e := least(greatest(today + pg_temp.seed_int(10, 360), s + 30), s + 730);
      shown := pg_temp.seed_chance(0.6);
      until := CASE WHEN shown AND pg_temp.seed_chance(0.4) THEN s + floor((e - s) * random())::int END;
      res := public.app_broker_portal_action('mandate_save', jsonb_build_object('broker_id', b, 'project_id', pr, 'starts_on', s, 'ends_on', e,
        'show_prices', shown, 'prices_valid_until', until,
        'note', CASE WHEN pg_temp.seed_chance(0.5) THEN pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(MANDATE_NOTES)})) END));
      IF pg_temp.seed_chance(0.2) THEN
        -- New terms: the old mandate stays as "replaced by new terms".
        PERFORM public.app_broker_portal_action('mandate_save', jsonb_build_object('broker_id', b, 'project_id', pr, 'starts_on', s,
          'ends_on', least(e + pg_temp.seed_int(30, 180), s + 730), 'show_prices', NOT shown, 'prices_valid_until', NULL,
          'note', pg_temp.seed_note_ar('شروط جديدة')));
      ELSIF pg_temp.seed_chance(0.12) THEN
        PERFORM public.app_broker_portal_action('mandate_revoke', jsonb_build_object('id', res->>'id',
          'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(MANDATE_REVOKE)}))));
      END IF;
    END LOOP;
  END LOOP;
END $man$;
${actAs(OWNER)}`;
}

function linksPart(T) {
  return `${readers(T, ['active', 'live'])}
DO $lnk$
DECLARE b uuid; j int; res jsonb;
BEGIN
  FOREACH b IN ARRAY pg_temp.brk_active() LOOP
    CONTINUE WHEN NOT pg_temp.brk_live(b);
    FOR j IN 1..pg_temp.seed_pick(ARRAY[0, 1, 1, 1, 2, 2, 3]) LOOP
      -- The token comes back once; it is not kept or sent anywhere (portal sending is off).
      res := public.app_broker_portal_action('link_issue', jsonb_build_object('broker_id', b,
        'valid_days', pg_temp.seed_pick(ARRAY[30, 60, 90, 90, 180, 365]), 'label', pg_temp.seed_pick(${arr(LINK_LABELS)})));
      IF pg_temp.seed_chance(0.15) THEN
        PERFORM public.app_broker_portal_action('link_revoke', jsonb_build_object('id', res->>'id', 'reason', pg_temp.seed_pick(${arr(LINK_REVOKE)})));
      END IF;
    END LOOP;
  END LOOP;
END $lnk$;`;
}

function statusPart(T) {
  return `${readers(T, ['rows'])}
DO $sts$
DECLARE b public.app_brokers; roll float8; st text; pct text;
BEGIN
  FOR b IN SELECT * FROM pg_temp.brk_rows() LOOP
    roll := random();
    st := CASE WHEN roll < 0.12 THEN 'suspended' WHEN roll < 0.2 THEN 'inactive' ELSE 'active' END;
    pct := coalesce(b.commission_percent::text, '');
    IF st = 'active' THEN
      CONTINUE WHEN NOT pg_temp.seed_chance(0.1);
      pct := pg_temp.seed_pick(ARRAY['2', '2.5', '3']);
    END IF;
    PERFORM public.app_broker_action('broker_save', jsonb_build_object('id', b.id, 'name', b.name, 'company', coalesce(b.company, ''),
      'phone', b.phone, 'fal_licence', b.fal_licence, 'status', st, 'commission_percent', pct, 'expected_version', b.version));
  END LOOP;
END $sts$;`;
}

const BASIS_REASONS = ['تحققنا من أن تسجيل الوسيط سابق لطلب الحجز', 'تسجيل الوسيط ساري وقت طلب الحجز'];
const LATE_REASON = 'سُجّل العميل بعد طلب الحجز؛ تنتظر قرار المدير ولا تُعتمد';

/**
 * The last part: a handful of this run's open reservation requests are confirmed for clients of
 * this run's brokers, so the Commissions tab has pending, reviewed, approved, paid and cancelled
 * rows. Only while the company signature exists (see the top); each reservation is all or nothing.
 * The broker's registration is dated before the client's reservation request, as a real broker
 * registers a client first; one commission at most (with three or more) keeps a registration made
 * after the request, so the basis review shows that warning, and it is never approved.
 */
function commissionsPart(T, count) {
  return `${readers(T, ['active', 'gate', 'pdfs', 'drafts', 'otherLive', 'oursLive', 'commission', 'late', 'regBefore'])}
DO $com$
DECLARE r record; pdfs uuid[] := pg_temp.brk_pdfs(); brokers uuid[] := pg_temp.brk_active(); b uuid; cm uuid; roll float8;
  done int := 0; skipped int := 0; passed int := 0; note text; waiting int := (SELECT count(*) FROM pg_temp.brk_drafts(${count})); late boolean; late_left boolean := waiting >= 3;
BEGIN
  IF NOT pg_temp.brk_sign_ready() THEN
    note := 'no reservation confirmed (' || waiting || ' open requests of this run): Sales settings > Reservation form has no company signatory and signature';
  ELSIF cardinality(pdfs) = 0 THEN
    note := 'no reservation confirmed: none of the allowed evidence PDFs exists';
  ELSIF cardinality(brokers) > 0 THEN
    -- A few spare requests, so a client the app would refuse does not cost a commission.
    FOR r IN SELECT * FROM pg_temp.brk_drafts(${count} + 3) LOOP
      EXIT WHEN done >= ${count};
      -- A client whose broker is suspended or inactive cannot be confirmed with a broker's
      -- commission (one broker per client), so that request stays open.
      IF EXISTS (SELECT 1 FROM pg_temp.brk_ours_live(r.client) o WHERE NOT o.active) THEN passed := passed + 1; CONTINUE; END IF;
      BEGIN
        IF pg_temp.brk_other_live(r.client) THEN RAISE EXCEPTION 'client registered with a broker outside this run'; END IF;
        -- The client's broker for this project; otherwise an active broker of theirs, or any active one.
        SELECT o.broker INTO b FROM pg_temp.brk_ours_live(r.client) o WHERE o.project = r.project ORDER BY o.active DESC LIMIT 1;
        IF b IS NULL THEN SELECT o.broker INTO b FROM pg_temp.brk_ours_live(r.client) o WHERE o.active LIMIT 1; END IF;
        IF b IS NULL THEN b := pg_temp.seed_pick(brokers); END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_temp.brk_ours_live(r.client) o WHERE o.broker = b AND o.project = r.project) THEN
          PERFORM public.app_broker_action('registration_save', jsonb_build_object('broker_id', b, 'client_id', r.client, 'project_id', r.project,
            'note', pg_temp.seed_note_ar('وسيط الحجز')));
        END IF;
        late := late_left;
        IF NOT late THEN PERFORM pg_temp.brk_reg_before(r.client, r.project, r.requested_at); END IF;
        -- The reservation steps as the deal panel takes them: handed over in person, the signed
        -- form and the payment evidence attached (existing files), then the payment confirmed.
        PERFORM public.app_inventory_action('mark_reservation_sent', r.unit, r.tx, jsonb_build_object('channel', 'in_person'));
        PERFORM public.app_inventory_action('attach_reservation_file', r.unit, r.tx, jsonb_build_object('kind', 'signed_document', 'file_id', pdfs[1]));
        PERFORM public.app_inventory_action('attach_reservation_file', r.unit, r.tx, jsonb_build_object('kind', 'payment_evidence', 'file_id', pdfs[least(2, cardinality(pdfs))]));
        -- Confirming freezes the reservation document, so it needs the template the deal panel
        -- passes (as the Sales module does); an empty payload is refused.
        PERFORM public.app_inventory_action('confirm_reservation', r.unit, r.tx, jsonb_build_object('language', 'ar', 'template_json',
          jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object('type', 'paragraph',
            'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', pg_temp.seed_note_ar('نموذج حجز'))))))));
        cm := pg_temp.brk_commission(r.tx);
        IF cm IS NULL THEN RAISE EXCEPTION 'the confirmation made no commission'; END IF;
        -- The basis read from the commission itself: a registration after the request (the one
        -- deliberate case, or a back-date that did not apply) is reviewed with the warning spelled
        -- out and left pending, never approved; a later candidate keeps the case if this one predated.
        IF pg_temp.brk_late(cm) THEN
          PERFORM public.app_commission_review_action('basis_confirm', cm, jsonb_build_object('reason', pg_temp.seed_note_ar(${text(LATE_REASON)})));
          late_left := false;
        ELSE
          -- pending (25%), basis reviewed (20%), approved (25%), paid (20%), cancelled (10%).
          roll := random();
          IF roll >= 0.25 AND roll < 0.9 THEN
            PERFORM public.app_commission_review_action('basis_confirm', cm, jsonb_build_object('reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(BASIS_REASONS)}))));
          END IF;
          IF roll >= 0.45 AND roll < 0.9 THEN PERFORM public.app_commission_action('approve', cm, '{}'::jsonb); END IF;
          IF roll >= 0.7 AND roll < 0.9 THEN
            PERFORM public.app_commission_action('pay', cm, jsonb_build_object('paid_on', least(current_date, pg_temp.seed_day(-pg_temp.seed_int(0, 20))),
              'reference', 'REF-' || lpad(pg_temp.seed_int(1, 999999)::text, 6, '0')));
          END IF;
          IF roll >= 0.9 THEN
            PERFORM public.app_commission_action('cancel', cm, jsonb_build_object('reason', pg_temp.seed_note_ar('اتفاق مع الوسيط على إلغاء العمولة')));
          END IF;
        END IF;
        done := done + 1;
      EXCEPTION WHEN OTHERS THEN
        skipped := skipped + 1; note := left('reservation skipped: ' || SQLERRM, 300);
        RAISE NOTICE 'seed-test brokers: %', note;
      END;
    END LOOP;
  END IF;
  PERFORM set_config('seed.brk_commissions_note', coalesce(note, '') || ' (confirmed ' || done || ', skipped ' || skipped
    || ', passed over ' || passed || ': client with an inactive broker)', true);
END $com$;
RESET ROLE;
DO $brk_quiet$
DECLARE bad text;
BEGIN
  SELECT string_agg(relname || '=' || n_tup_ins, ', ') INTO bad FROM pg_stat_xact_user_tables
   WHERE n_tup_ins > 0 AND relname ~ '(outbox|deliver|webhook|_jobs$|transcription|capture_queue|suggestion|http_request|translation_units)';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'seed-test brokers: outbound or AI queue rows were written: %', bad; END IF;
END $brk_quiet$;
SET LOCAL ROLE authenticated;`;
}

/** Service part: the rest of the history (second wave, requests, endings, mandates, links, brokers). */
function historyDates(T) {
  const recent = "> now() - interval '12 hours'";
  return `DO $hist$
DECLARE ids uuid[] := ARRAY(SELECT id FROM public.app_brokers WHERE fal_licence LIKE '${T}-%'); today date := pg_temp.seed_day(0); m record; nxt timestamptz;
BEGIN
  -- Second registrations: after the first one ran out (those all ended 9 or more days ago).
  UPDATE public.app_broker_registrations r SET registered_at = x.at,
    expires_at = (((x.at AT TIME ZONE 'Asia/Riyadh')::date + 91)::timestamp AT TIME ZONE 'Asia/Riyadh')
    FROM (SELECT id, least(now() - interval '2 hours', pg_temp.seed_at(-pg_temp.seed_int(1, 8), pg_temp.seed_int(9, 20))) AS at
            FROM public.app_broker_registrations WHERE broker_id = ANY(ids) AND request_id IS NULL AND registered_at ${recent}) x
   WHERE r.id = x.id;
  -- Requests: filed after the client's latest registration, decided hours or days later.
  UPDATE public.app_broker_registration_requests q SET created_at = x.at
    FROM (SELECT q2.id, least(now() - interval '3 hours', greatest(pg_temp.seed_at(-pg_temp.seed_int(2, 60), pg_temp.seed_int(9, 21)),
            coalesce((SELECT max(r.registered_at) + interval '1 hour' FROM public.app_broker_registrations r
                       WHERE r.client_id = q2.client_id AND r.registered_at < now() - interval '12 hours'), '-infinity'))) AS at
            FROM public.app_broker_registration_requests q2 WHERE q2.broker_id = ANY(ids) AND q2.created_at ${recent}) x
   WHERE q.id = x.id;
  UPDATE public.app_broker_registration_requests SET reviewed_at = least(now() - interval '1 hour', created_at + make_interval(hours => pg_temp.seed_int(2, 96)))
   WHERE broker_id = ANY(ids) AND reviewed_at ${recent};
  UPDATE public.app_broker_registrations r SET registered_at = q.reviewed_at,
    expires_at = (((q.reviewed_at AT TIME ZONE 'Asia/Riyadh')::date + 91)::timestamp AT TIME ZONE 'Asia/Riyadh')
    FROM public.app_broker_registration_requests q WHERE q.id = r.request_id AND r.broker_id = ANY(ids) AND r.registered_at ${recent};
  -- Endings: a replaced registration ends when the request replacing it was approved.
  UPDATE public.app_broker_registrations r SET ended_at = coalesce((SELECT max(q.reviewed_at) FROM public.app_broker_registration_requests q
      WHERE q.client_id = r.client_id AND q.status = 'approved' AND q.broker_id <> r.broker_id), now() - interval '1 hour')
   WHERE r.broker_id = ANY(ids) AND r.status = 'ended' AND r.ended_at ${recent} AND r.end_reason LIKE 'Replaced after review:%';
  UPDATE public.app_broker_registrations SET ended_at = least(now() - interval '1 hour', registered_at + (now() - registered_at) * (0.2 + random() * 0.7))
   WHERE broker_id = ANY(ids) AND status = 'ended' AND ended_at ${recent};

  -- Mandates: about a fifth of the older ones have run out; each was granted around its first day.
  UPDATE public.app_broker_mandates t SET ends_on = x.e, starts_on = least(t.starts_on, x.e - 60),
    prices_valid_until = CASE WHEN t.prices_valid_until > x.e THEN x.e
      WHEN t.prices_valid_until < least(t.starts_on, x.e - 60) THEN least(t.starts_on, x.e - 60) ELSE t.prices_valid_until END
    FROM (SELECT id, today - pg_temp.seed_int(2, 60) AS e FROM public.app_broker_mandates
           WHERE broker_id = ANY(ids) AND status = 'active' AND starts_on <= today - 30 AND granted_at ${recent} AND random() < 0.2) x
   WHERE t.id = x.id;
  UPDATE public.app_broker_mandates SET granted_at = least(now() - interval '2 hours',
      ((starts_on - pg_temp.seed_int(0, 7))::timestamp + make_interval(hours => pg_temp.seed_int(9, 17))) AT TIME ZONE 'Asia/Riyadh')
   WHERE broker_id = ANY(ids) AND granted_at ${recent};
  -- New terms come after the old ones; the old mandate ends as the new one is granted.
  FOR m IN SELECT * FROM public.app_broker_mandates WHERE broker_id = ANY(ids) AND status = 'replaced' AND ended_at ${recent} ORDER BY granted_at, id LOOP
    nxt := least(now() - interval '1 hour', m.granted_at + make_interval(days => pg_temp.seed_int(3, 60)));
    UPDATE public.app_broker_mandates SET granted_at = nxt
     WHERE id = (SELECT n.id FROM public.app_broker_mandates n WHERE n.broker_id = m.broker_id AND n.project_id = m.project_id AND n.id <> m.id
                  AND n.status <> 'replaced' ORDER BY n.granted_at DESC LIMIT 1);
    UPDATE public.app_broker_mandates SET ended_at = nxt WHERE id = m.id;
  END LOOP;
  UPDATE public.app_broker_mandates SET ended_at = least(now() - interval '1 hour', granted_at + (now() - granted_at) * (0.3 + random() * 0.6))
   WHERE broker_id = ANY(ids) AND status = 'revoked' AND ended_at ${recent};

  -- Portal links: issued after the broker's first mandate; with 30 to 365 days, older ones ran out.
  UPDATE public.app_broker_portal_links l SET created_at = x.at, expires_at = x.at + (l.expires_at - l.created_at),
    revoked_at = CASE WHEN l.revoked_at IS NOT NULL THEN least(now() - interval '1 hour', x.at + (least(now(), x.at + (l.expires_at - l.created_at)) - x.at) * random()) END
    FROM (SELECT l2.id, least(now() - interval '2 hours', greatest(pg_temp.seed_at(-pg_temp.seed_int(1, 240), pg_temp.seed_int(9, 20)),
            coalesce((SELECT min(g.granted_at) FROM public.app_broker_mandates g WHERE g.broker_id = l2.broker_id), '-infinity'))) AS at
            FROM public.app_broker_portal_links l2 WHERE l2.broker_id = ANY(ids) AND l2.created_at ${recent}) x
   WHERE l.id = x.id;

  -- Brokers joined before anything they did.
  UPDATE public.app_brokers b SET created_at = x.at,
    updated_at = CASE WHEN b.version > 1 THEN x.at + (now() - x.at) * (0.5 + random() * 0.5) ELSE x.at END
    FROM (SELECT b2.id, least(pg_temp.seed_at(-pg_temp.seed_int(30, 420), pg_temp.seed_int(9, 18)),
            coalesce((SELECT min(r.registered_at) FROM public.app_broker_registrations r WHERE r.broker_id = b2.id), 'infinity') - interval '1 day',
            coalesce((SELECT min(g.granted_at) FROM public.app_broker_mandates g WHERE g.broker_id = b2.id), 'infinity') - interval '1 day') AS at
            FROM public.app_brokers b2 WHERE b2.id = ANY(ids) AND b2.created_at ${recent}) x
   WHERE b.id = x.id;
END $hist$;`;
}

/**
 * This run's broker ids as the append-only log recorded them (broker_created keeps the whole
 * row, FAL licence included), so the kept history is still found after the brokers are gone.
 */
const logged = (T) => `(SELECT DISTINCT g.details->>'id' FROM public.app_commerce_log g WHERE g.entity = 'broker' AND g.details->>'fal_licence' LIKE '${T}-%')`;

function counts(T) {
  const b = ours(T);
  return `jsonb_build_object(
  'brokers', (SELECT count(*) FROM public.app_brokers WHERE fal_licence LIKE '${T}-%'),
  'registrations', (SELECT count(*) FROM public.app_broker_registrations WHERE broker_id IN ${b}),
  'registration_requests', (SELECT count(*) FROM public.app_broker_registration_requests WHERE broker_id IN ${b}),
  'mandates', (SELECT count(*) FROM public.app_broker_mandates WHERE broker_id IN ${b}),
  'portal_links', (SELECT count(*) FROM public.app_broker_portal_links WHERE broker_id IN ${b}),
  'portal_events', (SELECT count(*) FROM public.app_broker_portal_events WHERE broker_id IN ${b}),
  'commissions', (SELECT count(*) FROM public.app_commissions WHERE broker_id IN ${b}),
  'tracked_links', (SELECT count(*) FROM public.tracked_links WHERE broker_id IN ${b}),
  'kept_commerce_log', (SELECT count(*) FROM public.app_commerce_log l WHERE (l.entity = 'broker' AND l.entity_id::text IN ${logged(T)})
     OR l.details->>'broker_id' IN ${logged(T)} OR l.details::text ~ '${T}([^a-z0-9]|$)' OR l.reservation_id IN ${keptReservations(T)}),
  'kept_confirmed_reservations', (SELECT count(*) FROM ${keptReservations(T)} k),
  'kept_reservation_signatures', (SELECT count(*) FROM public.app_reservation_signatures s WHERE s.party = 'company' AND s.transaction_id IN ${keptReservations(T)}),
  'kept_access_audit', (SELECT count(*) FROM public.app_access_audit a WHERE a.action LIKE 'broker\\_%' AND a.payload->>'broker_id' IN ${logged(T)}))`;
}

/** What the run holds so far, grouped as the Brokers screens group it. */
function summary(T) {
  const b = ours(T);
  const group = (sql) => `(SELECT coalesce(jsonb_object_agg(st, n), '{}') FROM (${sql}) s)`;
  return `SELECT ${counts(T)} || jsonb_build_object(
  'broker_status', ${group(`SELECT status AS st, count(*) n FROM public.app_brokers WHERE fal_licence LIKE '${T}-%' GROUP BY 1`)},
  'registration_state', ${group(`SELECT CASE WHEN status = 'ended' THEN 'ended' WHEN expires_at <= now() THEN 'expired' ELSE 'active' END AS st, count(*) n
     FROM public.app_broker_registrations WHERE broker_id IN ${b} GROUP BY 1`)},
  'request_status', ${group(`SELECT status AS st, count(*) n FROM public.app_broker_registration_requests WHERE broker_id IN ${b} GROUP BY 1`)},
  'mandate_state', ${group(`SELECT CASE WHEN status <> 'active' THEN status WHEN ends_on < current_date THEN 'expired'
     WHEN starts_on > current_date THEN 'upcoming' ELSE 'live' END AS st, count(*) n FROM public.app_broker_mandates WHERE broker_id IN ${b} GROUP BY 1`)},
  'link_state', ${group(`SELECT CASE WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at <= now() THEN 'expired' ELSE 'live' END AS st, count(*) n
     FROM public.app_broker_portal_links WHERE broker_id IN ${b} GROUP BY 1`)},
  'commission_status', ${group(`SELECT status AS st, count(*) n FROM public.app_commissions WHERE broker_id IN ${b} GROUP BY 1`)},
  'commissions_note', current_setting('seed.brk_commissions_note', true),
  -- Commissions whose broker registered the client after the reservation request (the basis
  -- review's warning), and how many of those were approved or paid (should stay 0).
  'commissions_registered_after_request', (SELECT count(*) FROM public.app_commissions c JOIN public.app_broker_registrations g ON g.id = c.registration_id
     JOIN public.records t ON t.id = c.reservation_id WHERE c.broker_id IN ${b} AND g.registered_at > t.created_at),
  'registered_after_approved_or_paid', (SELECT count(*) FROM public.app_commissions c JOIN public.app_broker_registrations g ON g.id = c.registration_id
     JOIN public.records t ON t.id = c.reservation_id WHERE c.broker_id IN ${b} AND g.registered_at > t.created_at AND c.status IN ('approved', 'paid')),
  'skipped', (SELECT coalesce(sum(nullif(current_setting('seed.brk_' || k, true), '')::int), 0)
     FROM unnest(ARRAY['registrations', 'second_wave', 'requests', 'reviews']) k))`;
}

export default {
  name: 'brokers',
  workspace: 'brokers',
  order: 30,
  phoneBase: PHONE_BASE,
  plan: (ctx) => `${Math.min(ctx.n(200), 599)} brokers (individuals and offices; active, suspended, inactive), registrations for up to ${ctx.n(220)} clients `
    + `(live, expired, ended, replaced), up to ${ctx.n(150)} staff-filed registration requests (pending, approved, rejected), `
    + 'mandates per broker and project (live, upcoming, expired, replaced, withdrawn) and portal links (live, expired, withdrawn). '
    + `Up to ${ctx.n(12)} of this run's reservation requests confirmed for commissions (only where the company reservation signature is set). `
    + 'No portal events, broker files or rule changes.',
  parts: (ctx) => {
    const T = ctx.tag;
    const brokers = Math.min(ctx.n(200), 599);
    const half = Math.ceil(brokers / 2);
    const clients = ctx.n(220);
    return [
      { label: 'brokers 1', body: brokersPart(T, 1, half), summary: `SELECT ${counts(T)}` },
      { label: 'brokers 2', body: brokersPart(T, half + 1, brokers), summary: `SELECT ${counts(T)}` },
      { label: 'registrations 1', body: registrationsPart(T, Math.ceil(clients / 2)), summary: summary(T) },
      { label: 'registrations 2', body: registrationsPart(T, Math.floor(clients / 2)), summary: summary(T) },
      { label: 'registration history', asService: true, body: registrationDates(T), summary: summary(T) },
      { label: 'second registrations and endings', body: secondWavePart(T), summary: summary(T) },
      { label: 'registration requests', body: requestsPart(T, ctx.n(150)), summary: summary(T) },
      { label: 'mandates 1', body: mandatesPart(T, 1), summary: summary(T) },
      { label: 'mandates 2', body: mandatesPart(T, 0), summary: summary(T) },
      { label: 'portal links', body: linksPart(T), summary: summary(T) },
      { label: 'broker status', body: statusPart(T), summary: summary(T) },
      { label: 'history', asService: true, body: historyDates(T), summary: summary(T) },
      { label: 'commissions', body: commissionsPart(T, ctx.n(12)), summary: summary(T) },
    ];
  },
  remove: (ctx) => {
    const T = ctx.tag;
    const b = ours(T);
    return `-- A registration and the request it came from point at each other: unhook first.
UPDATE public.app_broker_registration_requests SET registration_id = NULL WHERE broker_id IN ${b} AND registration_id IS NOT NULL;
DELETE FROM public.tracked_links WHERE broker_id IN ${b};
DELETE FROM public.app_commissions WHERE broker_id IN ${b}
   OR registration_id IN (SELECT id FROM public.app_broker_registrations WHERE broker_id IN ${b});
DELETE FROM public.app_broker_registrations WHERE broker_id IN ${b};
DELETE FROM public.app_broker_registration_requests WHERE broker_id IN ${b};
DELETE FROM public.app_broker_portal_links WHERE broker_id IN ${b};
DELETE FROM public.app_broker_mandates WHERE broker_id IN ${b};
DELETE FROM public.app_brokers WHERE fal_licence LIKE '${T}-%';`;
  },
  count: (ctx) => `SELECT ${counts(ctx.tag)}`,
};
