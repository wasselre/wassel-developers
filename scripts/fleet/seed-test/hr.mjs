/**
 * HR («الموارد البشرية», docs/hr.md): employee records (never sign-in accounts), their fake pay and
 * identity details, jobs and their approval, joining / leaving / change checklists, building (or
 * project) assignments, leave in every status with balance movements, adjustments and cover, time
 * with corrections and their decisions, and frozen pay-input packs, all through HR's own checked
 * functions as the browser calls them (src/lib/hr/api.ts).
 *
 * People: the acting system owner enters records, time and leave; the "Review · hr Line manager"
 * signs in as one seeded department head (its existing sign-in linked to that record, so the people
 * reporting to that head are their team) and approves their team's leave, time and time corrections,
 * and proposes jobs; the "Review · hr HR custodian" decides jobs, checks and cancels leave, adjusts
 * balances, plans cover and freezes packs. Nobody decides their own leave or time, a job's proposer
 * never decides it, and a correction is decided by someone other than who asked for it.
 *
 * Marker: every employee's e-mail ends with `.<tag>@example.com` and its notes carry the marker;
 * jobs, checklists, assignments, leave and packs carry `<tag>:` request keys, and their notes,
 * justifications and reasons the marker. Employee numbers are `S<RUN>-0001`, so a run never takes
 * another's numbers. Children (periods, items, cover, time, rows) are found through their employee,
 * checklist, leave or pack.
 *
 * Kept after `remove`, by design (count: kept_*): balance movements (approved annual leave, its
 * reversals, adjustments) are append-only with a foreign key to the employee and the leave, so those
 * employees (with their line managers, up the line) and that leave stay; so does the change history
 * (app_hr_log). Everything else about this run's employees is removed, theirs included, and the line
 * manager's sign-in is unlinked again even when the head it was linked to stays (count: linked_signins).
 *
 * Not seeded:
 * - Anything needing a paper: HR takes only a file uploaded as a named (restricted) file and keeps
 *   it, and the TEST sample files are not restricted (file_not_restricted). So no employment terms,
 *   no checklist evidence (items needing a paper stay open and no checklist completes: no one
 *   reaches "left"), no Legal review of terms, no pack export, so no pack receipt.
 * - Leave types (the policy table is a setting); Team & Access sign-in requests (`hr_access`).
 * Packs are frozen only while every employee on the payroll in those months is this run's.
 */
import { text } from './sql.mjs';
import { FEMALE } from './fake.mjs';

const PHONE_BASE = 3800;
const arr = (list) => `ARRAY[${list.map(text).join(',')}]::text[]`;
const pick = (list) => `pg_temp.seed_pick(${arr(list)})`;
const json = (value) => `${text(JSON.stringify(value))}::jsonb`;
function chunks(total, size) {
  const out = [];
  for (let from = 1; from <= total; from += size) out.push({ from, to: Math.min(total, from + size - 1) });
  return out;
}

const DEPARTMENTS = [
  ['المبيعات', 'مدير المبيعات', ['مسؤول مبيعات', 'مستشار عقاري', 'منسق مبيعات']],
  ['التسويق', 'مدير التسويق', ['أخصائي تسويق رقمي', 'مصمم جرافيك', 'منسق حملات']],
  ['المشاريع', 'مدير المشاريع', ['مهندس موقع', 'مشرف تنفيذ', 'مراقب جودة']],
  ['الهندسة', 'مدير الهندسة', ['مهندس مدني', 'مهندس كهرباء', 'رسام هندسي']],
  ['المالية', 'المدير المالي', ['محاسب', 'محاسب عام', 'أخصائي تحصيل']],
  ['الموارد البشرية', 'مدير الموارد البشرية', ['أخصائي موارد بشرية', 'منسق شؤون الموظفين']],
  ['الشؤون القانونية', 'مدير الشؤون القانونية', ['مستشار قانوني', 'باحث قانوني']],
  ['خدمة العملاء', 'مدير خدمة العملاء', ['ممثل خدمة عملاء', 'منسق علاقات العملاء']],
  ['إدارة الأملاك', 'مدير إدارة الأملاك', ['مسؤول إدارة أملاك', 'فني صيانة', 'مشرف مرافق']],
  ['المشتريات', 'مدير المشتريات', ['أخصائي مشتريات', 'أمين مستودع']],
];
const DEPTS = json(DEPARTMENTS.map(([name, manager, titles]) => ({ name, manager, titles })));
const EMPLOYERS = ['الشركة الأم', 'شركة التشغيل والصيانة'];
const NATIONALITIES = ['مصري', 'أردني', 'هندي', 'باكستاني', 'فلبيني', 'سوداني', 'يمني'];
const EMP_NOTES = ['انضم من خلال التوظيف المباشر.', 'لديه خبرة سابقة في مشاريع سكنية.', 'يعمل بدوام كامل.', 'منقول من فرع آخر.'];
const JUSTIFICATIONS = ['توسع الفريق للمشروع الجديد.', 'بديل لموظف مغادر.', 'متطلبات التشغيل للمبنى.', 'زيادة حجم العمل في الموقع.'];
const JOB_REJECT = ['الميزانية أعلى من المعتمد.', 'يرجى توضيح الحاجة.'];
const JOB_CLOSE = ['اكتمل التعيين.', 'أُلغيت الحاجة.'];
const CASE_NOTES = ['التنسيق مع المدير المباشر.', 'متابعة الأوراق مع الموظف.', 'الموعد متفق عليه.'];
const CASE_CANCEL = ['عدل المرشح عن الانضمام.', 'تراجع الموظف عن الاستقالة.', 'أُلغي التغيير.'];
const TASK_NOTES = ['تم.', 'أُنجز مع المدير المباشر.', 'تم في الموعد.'];
const NOT_NEEDED = ['لا ينطبق على هذه الوظيفة.', 'تم مسبقاً.'];
const EXTRA_TASKS = [['تسليم بطاقة الدخول', 'Access card handed over'], ['إضافة الموظف إلى مجموعة الفريق', 'Added to the team group'],
  ['تحديث الهيكل التنظيمي', 'Organisation chart updated']];
const ROLES = ['مهندس موقع', 'مشرف تنفيذ', 'منسق المشروع', 'فني صيانة', 'مسؤول السلامة', 'مدير المبنى'];
const ASSIGN_END = ['انتهت مهمته في المبنى.', 'نُقل إلى موقع آخر.'];
const ASSIGN_CANCEL = ['أُدخل بالخطأ.', 'تغيرت الخطة.'];
const LEAVE_REASONS = ['إجازة عائلية', 'سفر', 'مراجعة طبية', 'ظرف خاص', 'مناسبة عائلية'];
const LEAVE_REJECT = ['تعارض مع تسليم المشروع.', 'لا يوجد بديل في هذه الفترة.', 'يرجى اختيار موعد آخر.'];
const LEAVE_CANCEL = ['ألغى الموظف الإجازة.', 'تغيرت الخطة.', 'طُلب الموظف للعمل.'];
const COVER_NOTES = ['يغطي خلال فترة الإجازة.', 'يحتاج بديلاً من فريق آخر.'];
const TIME_NOTES = ['عمل في الموقع', 'اجتماع مع المقاول', 'زيارة عميل'];
const TIME_REJECT = ['لا يطابق سجل الحضور.', 'غير معتمد من المشرف.'];
const CORRECTIONS = ['نسيت تسجيل الخروج.', 'امتد العمل بعد الدوام.', 'تصحيح وقت الحضور.'];
const TODAY = `(now() AT TIME ZONE 'Asia/Riyadh')::date`;
// The female first names seed_person draws from (HR stores no gender; leave for a birth follows it).
const FEMALE_FIRST_NAMES = `ARRAY[${FEMALE.map(([ar]) => text(ar)).join(', ')}]::text[]`;

const DECLARE = `self_claims text := current_setting('request.jwt.claims', true);
  me uuid; tag text := pg_temp.seed_tag(); today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  emps jsonb; e jsonb; j jsonb; p float8; i integer; k integer; ver integer; emp uuid; num text; ss date;
  lm jsonb; cu jsonb; lm_emp text;`;
/**
 * The acting account, HR's second people ("Review · hr Line manager", whose sign-in is linked to one
 * seeded department head so the people reporting to that head are their team, and "Review · hr HR
 * custodian"), and this run's employees (their e-mail carries the marker) in number order.
 */
const OPEN = `SELECT u.id INTO me FROM public.users u WHERE u.auth_uid = (self_claims::jsonb ->> 'sub')::uuid;
  IF me IS NULL THEN RAISE EXCEPTION 'seed-test hr: no acting account'; END IF;
  SELECT jsonb_build_object('id', u.id, 'auth', u.auth_uid) INTO lm FROM public.users u WHERE u.name_en = 'Review · hr Line manager' AND u.is_active AND u.auth_uid IS NOT NULL;
  SELECT jsonb_build_object('id', u.id, 'auth', u.auth_uid) INTO cu FROM public.users u WHERE u.name_en = 'Review · hr HR custodian' AND u.is_active AND u.auth_uid IS NOT NULL;
  cu := coalesce(cu, jsonb_build_object('id', me, 'auth', self_claims::jsonb ->> 'sub'));
  SELECT x->>'employee_id' INTO lm_emp FROM jsonb_array_elements(public.app_hr_staff()) x WHERE x->>'id' = lm->>'id';
  SELECT coalesce(jsonb_agg(pp ORDER BY pp->>'employee_number'), '[]'::jsonb) INTO emps
    FROM jsonb_array_elements(public.app_hr_people(jsonb_build_object('q', tag, 'include_left', true))->'people') pp
   WHERE pp->>'email' LIKE '%.' || tag || '@example.com';`;
/** This part's share of the working employees (active or leaving): alternate ones, so two parts split them. */
const WORKING = (half) => `SELECT a.x FROM jsonb_array_elements(emps) WITH ORDINALITY a(x, n)
     WHERE a.x->>'status' IN ('active', 'leaving')${half ? ` AND a.n % 2 = ${half - 1}` : ''}`;
/** Continues as one of the people ({id, auth}) for the next calls; AS_ME goes back to the acting account. */
const AS = (who) => `PERFORM set_config('request.jwt.claims', json_build_object('sub', ${who}->>'auth', 'role', 'authenticated')::text, true);`;
const AS_ME = `PERFORM set_config('request.jwt.claims', self_claims, true);`;
/** Is this employee in the line manager's team (reports to the head linked to their sign-in)? */
const IN_TEAM = `(lm IS NOT NULL AND lm_emp IS NOT NULL AND e->'manager'->>'id' = lm_emp)`;

function peopleBody({ from, to }) {
  const managers = Math.max(2, Math.round((to - from + 1) / 10));
  return `DO $seed_hr_people$
DECLARE ${DECLARE} depts jsonb := ${DEPTS}; d jsonb; pr jsonb; st text; starts date; sal numeric; citizen boolean;
  is_manager boolean; heads jsonb := '{}'::jsonb; link boolean;
BEGIN
  ${OPEN}
  FOR i IN ${from}..${to} LOOP
    pr := pg_temp.seed_person(${PHONE_BASE} + i);
    num := 'S' || upper(replace(tag, 'seed-', '')) || '-' || lpad(i::text, 4, '0');
    -- The first people of each part head a department; the others report to their department's head,
    -- about a third to the head the line manager signs in as (unless that sign-in is already linked).
    is_manager := i - ${from} < ${managers};
    link := i = ${from} AND lm IS NOT NULL AND lm_emp IS NULL;
    d := depts -> CASE WHEN is_manager THEN (i - ${from}) % jsonb_array_length(depts) ELSE pg_temp.seed_int(0, jsonb_array_length(depts) - 1) END;
    st := CASE WHEN is_manager OR pg_temp.seed_chance(0.8) THEN 'active' ELSE 'joining' END;
    starts := CASE WHEN st = 'active' THEN pg_temp.seed_day(-pg_temp.seed_int(60, 3000)) END;
    j := public.app_hr_person_save(NULL, NULL, jsonb_build_object('employee_number', num, 'name_ar', pr->>'name_ar', 'name_en', pr->>'name_en',
        'job_title', CASE WHEN is_manager THEN d->>'manager' ELSE (d->'titles')->>pg_temp.seed_int(0, jsonb_array_length(d->'titles') - 1) END,
        'department', d->>'name', 'email', pr->>'email', 'phone', pr->>'phone', 'status', st,
        'notes', pg_temp.seed_note_ar(${pick(EMP_NOTES)}))
      || CASE WHEN pg_temp.seed_chance(0.7) THEN jsonb_build_object('employer', ${pick(EMPLOYERS)}) ELSE '{}'::jsonb END
      || CASE WHEN st = 'active' THEN jsonb_build_object('starts_on', starts::text) ELSE '{}'::jsonb END
      || CASE WHEN link THEN jsonb_build_object('user_id', lm->>'id') ELSE '{}'::jsonb END
      || CASE WHEN NOT is_manager AND lm_emp IS NOT NULL AND pg_temp.seed_chance(0.35) THEN jsonb_build_object('manager_id', lm_emp)
              WHEN NOT is_manager AND heads ? (d->>'name') THEN jsonb_build_object('manager_id', heads->>(d->>'name'))
              WHEN NOT is_manager AND heads <> '{}'::jsonb THEN jsonb_build_object('manager_id', (SELECT h.head FROM jsonb_each_text(heads) h(dept, head) ORDER BY h.dept LIMIT 1))
              ELSE '{}'::jsonb END,
      tag || ':emp:' || i);
    emp := (j->>'id')::uuid;
    IF link THEN lm_emp := emp::text; END IF;
    IF is_manager AND NOT heads ? (d->>'name') THEN heads := heads || jsonb_build_object(d->>'name', emp); END IF;
    -- Pay and identity, fake values only and never a bank account, through HR's own sensitive save.
    IF st = 'active' AND pg_temp.seed_chance(0.85) THEN
      citizen := pg_temp.seed_chance(0.65); sal := pg_temp.seed_amount(4000, 45000, 500);
      PERFORM public.app_hr_sensitive_save(emp, 0, jsonb_build_object('basic_salary', sal::text,
        'allowances', jsonb_build_array(jsonb_build_object('name_ar', 'بدل سكن', 'name_en', 'Housing', 'amount', round(sal * 0.25, 2)::text),
                                        jsonb_build_object('name_ar', 'بدل نقل', 'name_en', 'Transport', 'amount', pg_temp.seed_amount(500, 1500, 100)::text)),
        'id_type', CASE WHEN citizen THEN 'national_id' ELSE 'iqama' END, 'id_number', pg_temp.seed_national_id(citizen),
        'id_expiry', pg_temp.seed_day(pg_temp.seed_int(30, 1500))::text,
        'nationality', CASE WHEN citizen THEN 'سعودي' ELSE ${pick(NATIONALITIES)} END));
    END IF;
  END LOOP;
END
$seed_hr_people$;`;
}

/**
 * Works a checklist's items: owners and dates; items needing no paper done (by their owner when it is
 * someone else) or marked not needed. Items needing a paper stay open: HR takes only a file uploaded as
 * a named (restricted) file, and the sample files on TEST are not.
 */
const TASKS = `FOR t IN SELECT x FROM jsonb_array_elements(c->'tasks') x WHERE x->>'link' = 'none' LOOP
      who := NULL;
      IF jsonb_array_length(owners) > 0 AND pg_temp.seed_chance(0.6) THEN
        who := owners -> pg_temp.seed_int(0, jsonb_array_length(owners) - 1);
        PERFORM public.app_hr_case_action('task_assign', jsonb_build_object('task_id', t->>'id', 'owner_user_id', who->>'id',
          'due_on', ((c->>'target_date')::date - pg_temp.seed_int(0, 7))::text));
      END IF;
      CONTINUE WHEN (t->>'needs_evidence')::boolean;
      p := random();
      IF p < 0.55 THEN
        IF who IS NOT NULL THEN ${AS('who')} END IF;
        PERFORM public.app_hr_case_action('task_done', jsonb_build_object('task_id', t->>'id', 'note', ${pick(TASK_NOTES)}));
        ${AS_ME}
      ELSIF p < 0.75 AND NOT (t->>'required')::boolean THEN
        PERFORM public.app_hr_case_action('task_not_needed', jsonb_build_object('task_id', t->>'id', 'note', ${pick(NOT_NEEDED)}));
      END IF;
    END LOOP;
    IF pg_temp.seed_chance(0.2) THEN
      k := pg_temp.seed_int(1, ${EXTRA_TASKS.length});
      PERFORM public.app_hr_case_action('task_add', jsonb_build_object('case_id', c->>'id', 'required', false,
        'title_ar', (${arr(EXTRA_TASKS.map(([ar]) => ar))})[k], 'title_en', (${arr(EXTRA_TASKS.map(([, en]) => en))})[k]));
    END IF;`;

function jobsBody(nJobs) {
  return `DO $seed_hr_jobs$
DECLARE ${DECLARE} depts jsonb := ${DEPTS}; d jsonb; places jsonb; owners jsonb; jobs jsonb := '[]'::jsonb; c jsonb; t jsonb; jid text; who jsonb; asker jsonb;
BEGIN
  ${OPEN}
  places := public.app_hr_places();
  -- Checklist items go to people HR's own picker says will see them: the acting account and HR's test accounts.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'auth', u.auth_uid) ORDER BY u.id), '[]'::jsonb) INTO owners
    FROM jsonb_array_elements(public.app_hr_staff()) x JOIN public.users u ON u.id = (x->>'id')::uuid AND u.auth_uid IS NOT NULL
   WHERE (x->>'sees_items')::boolean AND (u.id = me OR u.id = ANY (pg_temp.seed_members('hr')));
  FOR i IN 1..${nJobs} LOOP
    d := depts -> pg_temp.seed_int(0, jsonb_array_length(depts) - 1);
    -- Proposed by the line manager or the acting account; the HR custodian decides (never its proposer).
    asker := CASE WHEN lm IS NOT NULL AND pg_temp.seed_chance(0.5) THEN lm ELSE jsonb_build_object('id', me, 'auth', self_claims::jsonb ->> 'sub') END;
    ${AS('asker')}
    j := public.app_hr_job_action('save', jsonb_build_object('request_key', tag || ':job:' || i,
        'title_ar', (d->'titles')->>pg_temp.seed_int(0, jsonb_array_length(d->'titles') - 1), 'department', d->>'name',
        'start_date', pg_temp.seed_day(pg_temp.seed_int(-120, 90))::text, 'headcount', pg_temp.seed_int(1, 5),
        'budget', pg_temp.seed_amount(60000, 600000, 1000)::text, 'justification', pg_temp.seed_note_ar(${pick(JUSTIFICATIONS)}))
      || CASE WHEN jsonb_array_length(places->'projects') > 0 AND pg_temp.seed_chance(0.6)
              THEN jsonb_build_object('project_id', (places->'projects'->pg_temp.seed_int(0, jsonb_array_length(places->'projects') - 1))->>'id')
              ELSE '{}'::jsonb END);
    -- Draft (15%), submitted (20%), returned (10%), approved and closed (8%), approved (47%).
    p := random();
    IF p >= 0.15 THEN j := public.app_hr_job_action('submit', jsonb_build_object('id', j->>'id', 'version', j->>'version')); END IF;
    ${AS('cu')}
    IF p >= 0.35 AND p < 0.45 THEN
      PERFORM public.app_hr_job_action('reject', jsonb_build_object('id', j->>'id', 'version', j->>'version', 'note', ${pick(JOB_REJECT)}));
    ELSIF p >= 0.45 THEN
      j := public.app_hr_job_action('approve', jsonb_build_object('id', j->>'id', 'version', j->>'version'));
      IF p < 0.53 THEN
        PERFORM public.app_hr_job_action('close', jsonb_build_object('id', j->>'id', 'version', j->>'version', 'note', ${pick(JOB_CLOSE)}));
      ELSE
        jobs := jobs || jsonb_build_array(jsonb_build_object('id', j->>'id', 'room', (j->>'headcount')::int));
      END IF;
    END IF;
    ${AS_ME}
  END LOOP;
  -- Joining checklists for everyone still joining, each on an approved job with a free place.
  FOR e IN SELECT x FROM jsonb_array_elements(emps) x WHERE x->>'status' = 'joining' LOOP
    SELECT x->>'id' INTO jid FROM jsonb_array_elements(jobs) x WHERE (x->>'room')::int > 0 ORDER BY random() LIMIT 1;
    EXIT WHEN jid IS NULL;
    jobs := (SELECT jsonb_agg(CASE WHEN x->>'id' = jid THEN jsonb_set(x, '{room}', to_jsonb((x->>'room')::int - 1)) ELSE x END) FROM jsonb_array_elements(jobs) x);
    c := public.app_hr_case_action('open', jsonb_build_object('request_key', tag || ':case:' || (e->>'employee_number'), 'kind', 'joining',
      'employee_id', e->>'id', 'job_id', jid, 'target_date', pg_temp.seed_day(pg_temp.seed_int(-10, 45))::text, 'note', pg_temp.seed_note_ar(${pick(CASE_NOTES)})));
    ${TASKS}
    IF pg_temp.seed_chance(0.1) THEN
      PERFORM public.app_hr_case_action('cancel', jsonb_build_object('case_id', c->>'id', 'note', ${pick(CASE_CANCEL)}));
    END IF;
  END LOOP;
  -- Leaving (10%) and change (5%) checklists for working people (never the head the line manager signs in as).
  FOR e IN ${WORKING(0)} LOOP
    p := random();
    CONTINUE WHEN p >= 0.15 OR e->>'id' = lm_emp;
    c := public.app_hr_case_action('open', jsonb_build_object('request_key', tag || ':case:' || (e->>'employee_number'),
      'kind', CASE WHEN p < 0.10 THEN 'leaving' ELSE 'change' END, 'employee_id', e->>'id',
      'reason', CASE WHEN p < 0.10 THEN pg_temp.seed_pick(ARRAY['resignation', 'resignation', 'termination', 'end_of_contract', 'retirement', 'other'])
                     ELSE pg_temp.seed_pick(ARRAY['terms_change', 'employer_change', 'other']) END,
      'contested', p < 0.10 AND pg_temp.seed_chance(0.1),
      'target_date', pg_temp.seed_day(pg_temp.seed_int(-5, 60))::text, 'note', pg_temp.seed_note_ar(${pick(CASE_NOTES)})));
    ${TASKS}
    IF pg_temp.seed_chance(0.15) THEN
      PERFORM public.app_hr_case_action('cancel', jsonb_build_object('case_id', c->>'id', 'note', ${pick(CASE_CANCEL)}));
    END IF;
  END LOOP;
END
$seed_hr_jobs$;`;
}

function assignmentsBody() {
  return `DO $seed_hr_assignments$
DECLARE ${DECLARE} places jsonb; place jsonb;
BEGIN
  ${OPEN}
  places := public.app_hr_places();
  IF jsonb_array_length(places->'projects') + jsonb_array_length(places->'buildings') = 0 THEN
    RAISE NOTICE 'seed-test hr: no project or building to assign people to';
    RETURN;
  END IF;
  FOR e IN ${WORKING(0)} LOOP
    CONTINUE WHEN NOT pg_temp.seed_chance(0.7);
    FOR k IN 1..(CASE WHEN pg_temp.seed_chance(0.25) THEN 2 ELSE 1 END) LOOP
      place := CASE WHEN jsonb_array_length(places->'projects') > 0 AND (jsonb_array_length(places->'buildings') = 0 OR pg_temp.seed_chance(0.5))
        THEN jsonb_build_object('project_id', (places->'projects'->pg_temp.seed_int(0, jsonb_array_length(places->'projects') - 1))->>'id')
        ELSE jsonb_build_object('building_id', (places->'buildings'->pg_temp.seed_int(0, jsonb_array_length(places->'buildings') - 1))->>'id') END;
      j := public.app_hr_assignment_action('save', jsonb_build_object('request_key', tag || ':asg:' || (e->>'employee_number') || ':' || k,
          'employee_id', e->>'id', 'role', ${pick(ROLES)}, 'note', pg_temp.seed_note_ar(NULL),
          'from_date', greatest((e->>'service_start')::date, pg_temp.seed_day(-pg_temp.seed_int(30, 300)))::text,
          'to_date', CASE WHEN pg_temp.seed_chance(0.4) THEN pg_temp.seed_day(pg_temp.seed_int(30, 200))::text END) || place);
      p := random();
      IF p < 0.10 THEN
        PERFORM public.app_hr_assignment_action('end', jsonb_build_object('id', j->>'id', 'version', j->>'version', 'reason', ${pick(ASSIGN_END)}));
      ELSIF p < 0.15 THEN
        PERFORM public.app_hr_assignment_action('cancel', jsonb_build_object('id', j->>'id', 'version', j->>'version', 'reason', ${pick(ASSIGN_CANCEL)}));
      END IF;
    END LOOP;
  END LOOP;
END
$seed_hr_assignments$;`;
}

/**
 * Leave: HR enters it (the acting account or the HR custodian); the line manager approves their team's
 * and the acting account everyone else's; the HR custodian checks it against the policy, refuses what
 * is already approved, cancels and adjusts balances. Approving annual leave writes a balance movement,
 * which HR keeps for good (and so the employee and the leave too).
 */
function leaveBody(half) {
  return `DO $seed_hr_leave$
DECLARE ${DECLARE} working uuid[]; s date; fin date; typ text; annual integer; st text; cv jsonb; lid text; approver jsonb; asker jsonb; female boolean;
BEGIN
  ${OPEN}
  SELECT array_agg((x->>'id')::uuid ORDER BY x->>'employee_number') INTO working FROM jsonb_array_elements(emps) x WHERE x->>'status' IN ('active', 'leaving');
  FOR e IN ${WORKING(half)} LOOP
    CONTINUE WHEN NOT pg_temp.seed_chance(0.8);
    emp := (e->>'id')::uuid; ss := (e->>'service_start')::date; annual := 0;
    -- HR keeps no gender: a woman is known by her first name, which came from the female name pool.
    female := split_part(e->>'name_ar', ' ', 1) = ANY (${FEMALE_FIRST_NAMES});
    approver := CASE WHEN ${IN_TEAM} THEN lm ELSE jsonb_build_object('id', me, 'auth', self_claims::jsonb ->> 'sub') END;
    -- Up to three leaves in slots far enough apart never to overlap, from about a year ago to two months ahead.
    FOR k IN 0..2 LOOP
      CONTINUE WHEN k > 0 AND NOT pg_temp.seed_chance(0.55);
      s := pg_temp.seed_day(-330 + k * 140 + pg_temp.seed_int(0, 100));
      CONTINUE WHEN ss IS NULL OR s < ss + 14;
      typ := CASE WHEN annual < 2 AND pg_temp.seed_chance(0.55) THEN 'annual'
        -- A birth gives a father paternity leave and a mother maternity leave.
        ELSE pg_temp.seed_pick(ARRAY['sick', 'sick', 'unpaid', 'exams', 'marriage', 'bereavement_close', 'bereavement_sibling',
          CASE WHEN female THEN 'maternity' ELSE 'paternity' END, 'hajj']) END;
      IF typ = 'hajj' AND s - ss < 760 THEN typ := 'sick'; END IF;
      IF typ = 'annual' THEN annual := annual + 1; END IF;
      fin := CASE typ WHEN 'annual' THEN s + pg_temp.seed_int(2, 9) WHEN 'unpaid' THEN s + pg_temp.seed_int(2, 9)
        WHEN 'sick' THEN s + pg_temp.seed_int(0, 4) WHEN 'exams' THEN s + pg_temp.seed_int(0, 2) END;
      asker := CASE WHEN pg_temp.seed_chance(0.5) THEN cu ELSE jsonb_build_object('id', me, 'auth', self_claims::jsonb ->> 'sub') END;
      ${AS('asker')}
      j := public.app_hr_leave_action('request', jsonb_build_object('request_key', tag || ':leave:' || (e->>'employee_number') || ':' || k,
        'employee_id', emp, 'type', typ, 'starts_on', s::text, 'ends_on', fin::text,
        'event_date', CASE WHEN typ IN ('marriage', 'bereavement_close', 'bereavement_sibling', 'paternity', 'maternity') THEN s::text END,
        'reason', pg_temp.seed_note_ar(${pick(LEAVE_REASONS)})));
      ${AS_ME}
      lid := j->>'id'; fin := (j->>'ends_on')::date; p := random();
      -- Leave that is over has been decided and checked; only leave from the last three weeks may still
      -- wait for the manager (requested) or for HR's check (approved). Leave still running that began
      -- more than three weeks ago (a long maternity leave) has at least been approved.
      st := CASE WHEN fin < today
        THEN CASE WHEN p < 0.60 THEN 'validated' WHEN p < 0.75 THEN CASE WHEN s >= today - 21 THEN 'approved' ELSE 'validated' END
                  WHEN p < 0.85 THEN 'rejected' WHEN p < 0.95 THEN 'cancelled' ELSE CASE WHEN s >= today - 21 THEN 'requested' ELSE 'rejected' END END
        ELSE CASE WHEN p < 0.45 THEN CASE WHEN s >= today - 21 THEN 'requested' ELSE 'approved' END
                  WHEN p < 0.75 THEN 'approved' WHEN p < 0.85 THEN 'validated' WHEN p < 0.93 THEN 'rejected' ELSE 'cancelled' END END;
      IF st IN ('approved', 'validated') OR (st IN ('cancelled', 'rejected') AND pg_temp.seed_chance(0.5)) THEN
        ${AS('approver')}
        j := public.app_hr_leave_action('approve', jsonb_build_object('id', lid, 'version', j->>'version'));
        -- The project teams plan cover for the days away (the HR custodian plans it); cover for leave that
        -- is over has always been settled.
        ${AS('cu')}
        FOR cv IN SELECT x FROM jsonb_array_elements(public.app_hr_availability(s, s)->'cover') x
                   WHERE x->'employee'->>'id' = emp::text AND x->>'status' = 'needed' LOOP
          p := CASE WHEN fin < today THEN random() * 0.65 ELSE random() END;
          IF p < 0.45 AND cardinality(working) > 1 THEN
            PERFORM public.app_hr_cover_decide((cv->>'id')::uuid, (cv->>'version')::int, 'accepted',
              (SELECT w FROM unnest(working) w WHERE w <> emp ORDER BY random() LIMIT 1), ${pick(COVER_NOTES)});
          ELSIF p < 0.65 THEN
            PERFORM public.app_hr_cover_decide((cv->>'id')::uuid, (cv->>'version')::int, 'replacement_needed', NULL, ${pick(COVER_NOTES)});
          END IF;
        END LOOP;
      ELSIF st = 'rejected' THEN
        ${AS('approver')}
      ELSE
        ${AS('cu')}
      END IF;
      -- The HR custodian checks approved leave, refuses what is already approved, and cancels.
      IF st = 'validated' THEN ${AS('cu')}
        PERFORM public.app_hr_leave_action('validate', jsonb_build_object('id', lid, 'version', j->>'version'));
      ELSIF st = 'rejected' THEN
        IF j->>'status' = 'approved' THEN ${AS('cu')} END IF;
        PERFORM public.app_hr_leave_action('reject', jsonb_build_object('id', lid, 'version', j->>'version', 'reason', ${pick(LEAVE_REJECT)}));
      ELSIF st = 'cancelled' THEN ${AS('cu')}
        PERFORM public.app_hr_leave_action('cancel', jsonb_build_object('id', lid, 'version', j->>'version', 'reason', ${pick(LEAVE_CANCEL)}));
      END IF;
      ${AS_ME}
      -- Maternity leave (84 days) is longer than the gap to the next slot: it is that year's last leave.
      EXIT WHEN typ = 'maternity';
    END LOOP;
    -- A carry-over agreed with the employer, adjusted by the HR custodian (a balance movement, kept for good).
    IF pg_temp.seed_chance(0.1) THEN
      ${AS('cu')}
      PERFORM public.app_hr_leave_action('adjust', jsonb_build_object('employee_id', emp, 'days', pg_temp.seed_int(2, 5),
        'reason', pg_temp.seed_note_ar('ترحيل رصيد من السنة السابقة بموافقة صاحب العمل')));
      ${AS_ME}
    END IF;
  END LOOP;
END
$seed_hr_leave$;`;
}

/**
 * Time: recorded by the acting account; approved by the line manager for their team and by the acting
 * account for everyone else; a correction is asked for by the acting account in the line manager's team
 * and decided by the line manager (someone other than who asked), or withdrawn. Only the last month's
 * days and corrections may still be waiting.
 */
function timeBody(half) {
  return `DO $seed_hr_time$
DECLARE ${DECLARE} d date; used date[]; te jsonb; cid text; approver jsonb; team boolean;
BEGIN
  ${OPEN}
  FOR e IN ${WORKING(half)} LOOP
    CONTINUE WHEN NOT pg_temp.seed_chance(0.7);
    emp := (e->>'id')::uuid; ss := (e->>'service_start')::date; used := '{}';
    team := ${IN_TEAM};
    approver := CASE WHEN team THEN lm ELSE jsonb_build_object('id', me, 'auth', self_claims::jsonb ->> 'sub') END;
    FOR k IN 1..pg_temp.seed_int(2, 5) LOOP
      d := least(pg_temp.seed_day(-pg_temp.seed_int(1, 75)), today);
      CONTINUE WHEN d < ss OR d = ANY (used);
      used := used || d;
      te := public.app_hr_time_action('record', jsonb_build_object('employee_id', emp, 'work_date', d::text, 'kind', 'work',
        'minutes', pg_temp.seed_int(36, 54) * 10, 'note', CASE WHEN pg_temp.seed_chance(0.3) THEN pg_temp.seed_note_ar(${pick(TIME_NOTES)}) END));
      -- A day more than a month back has been approved or rejected; only recent days may still wait.
      p := CASE WHEN d < today - 30 THEN random() * 0.68 ELSE random() END;
      ${AS('approver')}
      IF p < 0.60 THEN
        te := public.app_hr_time_action('approve', jsonb_build_object('id', te->>'id', 'version', te->>'version'));
      ELSIF p < 0.68 THEN
        te := public.app_hr_time_action('reject', jsonb_build_object('id', te->>'id', 'version', te->>'version', 'reason', ${pick(TIME_REJECT)}));
      END IF;
      ${AS_ME}
      -- Only the line manager may decide a correction the acting account asked for, so corrections are
      -- asked for in that team only; an old day's correction has been decided, a recent one may wait.
      IF team AND pg_temp.seed_chance(0.3) THEN
        te := public.app_hr_time_action('correct', jsonb_build_object('id', te->>'id', 'to_minutes', (te->>'minutes')::int + pg_temp.seed_int(1, 6) * 10,
          'reason', pg_temp.seed_note_ar(${pick(CORRECTIONS)})));
        SELECT x->>'id' INTO cid FROM jsonb_array_elements(te->'corrections') x WHERE x->>'status' = 'requested' LIMIT 1;
        p := random();
        IF p >= 0.90 AND d < today - 30 THEN p := 0; END IF;
        IF p < 0.55 THEN
          ${AS('lm')}
          PERFORM public.app_hr_time_action('correction_approve', jsonb_build_object('id', cid));
          ${AS_ME}
        ELSIF p < 0.80 THEN
          ${AS('lm')}
          PERFORM public.app_hr_time_action('correction_reject', jsonb_build_object('id', cid, 'reason', ${pick(TIME_REJECT)}));
          ${AS_ME}
        ELSIF p < 0.90 THEN
          PERFORM public.app_hr_time_action('correction_withdraw', jsonb_build_object('id', cid));
        END IF;
      END IF;
      IF pg_temp.seed_chance(0.2) THEN
        te := public.app_hr_time_action('record', jsonb_build_object('employee_id', emp, 'work_date', d::text, 'kind', 'overtime',
          'minutes', pg_temp.seed_int(6, 18) * 10));
        IF d < today - 30 OR pg_temp.seed_chance(0.5) THEN
          ${AS('approver')}
          PERFORM public.app_hr_time_action('approve', jsonb_build_object('id', te->>'id', 'version', te->>'version'));
          ${AS_ME}
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END
$seed_hr_time$;`;
}

/**
 * Pay-input packs, frozen by the HR custodian. A receipt needs the pack's export, a file HR takes only
 * when uploaded as a named (restricted) file, which no sample file on TEST is: packs stay frozen (or
 * superseded). A pack carries everyone employed in its month, so it is frozen only while every such
 * person is this run's.
 */
function packsBody() {
  return `DO $seed_hr_packs$
DECLARE ${DECLARE} period text; ps date; prefix text; m integer; entry jsonb;
BEGIN
  ${OPEN}
  prefix := 'S' || upper(replace(tag, 'seed-', '')) || '-';
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.app_hr_people(jsonb_build_object('include_left', true))->'people') y
              WHERE coalesce(y->>'email', '') NOT LIKE '%.' || tag || '@example.com'
                AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.app_hr_person((y->>'id')::uuid)->'periods') pp
                             WHERE coalesce((pp->>'ends_on')::date, today) >= (date_trunc('month', today) - interval '3 months')::date)) THEN
    RAISE NOTICE 'seed-test hr: other employees are on the payroll; no pay pack frozen';
    RETURN;
  END IF;
  ${AS('cu')}
  FOR m IN REVERSE 3..1 LOOP
    ps := (date_trunc('month', today) - make_interval(months => m))::date; period := to_char(ps, 'YYYY-MM');
    CONTINUE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(public.app_hr_packs()->'packs') y WHERE y->>'period' = period);
    j := public.app_hr_pack_freeze(period, tag || ':pack:' || period || ':1');
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.app_hr_pack((j->>'id')::uuid)->'rows') y WHERE NOT (y->>'employee_number') LIKE prefix || '%') THEN
      RAISE EXCEPTION 'seed-test hr: the % pack carries an employee from outside this run', period;
    END IF;
    -- The latest month changes after freezing (a waiting day approved), so it is frozen again: the first revision is superseded.
    IF m = 1 THEN
      ${AS_ME}
      SELECT y INTO entry FROM jsonb_array_elements(public.app_hr_time(jsonb_build_object('from', ps::text, 'to', ((ps + interval '1 month')::date - 1)::text,
          'status', 'recorded'))->'entries') y
       WHERE (y->'employee'->>'employee_number') LIKE prefix || '%' ORDER BY y->>'id' LIMIT 1;
      IF entry IS NOT NULL THEN
        PERFORM public.app_hr_time_action('approve', jsonb_build_object('id', entry->>'id', 'version', entry->>'version'));
        ${AS('cu')}
        PERFORM public.app_hr_pack_freeze(period, tag || ':pack:' || period || ':2');
      END IF;
    END IF;
  END LOOP;
  ${AS_ME}
END
$seed_hr_packs$;`;
}

const keyed = (tag, column = 'request_key') => `${column} LIKE '${tag}:%'`;
const marked = (tag, column) => `${column} LIKE '%${tag})%'`;
const mailed = (tag) => `email LIKE '%.${tag}@example.com'`;
const ids = (kind) => `(SELECT id FROM seed_rm_hr WHERE kind = '${kind}')`;
function summaryOf(tag, entries) {
  return `SELECT ${entries.map(([label, from, column]) => `jsonb_build_object('${label}', (SELECT coalesce(jsonb_object_agg(s, n), '{}'::jsonb) FROM (SELECT ${column} AS s, count(*) AS n
    FROM ${from} GROUP BY 1) x))`).join(' || ')}`;
}
const EMPLOYEES = (tag) => `(SELECT id FROM public.app_hr_employees WHERE ${keyed(tag)} OR ${mailed(tag)})`;
/**
 * This run's employees HR keeps for good: any with a balance movement (movements are never deleted),
 * any another person's row still points at (a report's line manager, someone else's pay pack or
 * cover), and up the line from them (their line manager stays too). Their movements' leave stays.
 */
const KEPT = (t) => `e AS (SELECT id, manager_id FROM public.app_hr_employees WHERE ${keyed(t)} OR ${mailed(t)}),
  ke AS (WITH RECURSIVE up(id) AS (
      SELECT employee_id FROM public.app_hr_leave_movements WHERE employee_id IN (SELECT id FROM e)
      UNION SELECT manager_id FROM public.app_hr_employees WHERE manager_id IN (SELECT id FROM e) AND id NOT IN (SELECT id FROM e)
      UNION SELECT r.employee_id FROM public.app_hr_pay_pack_rows r JOIN public.app_hr_pay_packs pk ON pk.id = r.pack_id
        WHERE r.employee_id IN (SELECT id FROM e) AND NOT (pk.${keyed(t)})
      UNION SELECT v.cover_employee_id FROM public.app_hr_cover v JOIN public.app_hr_leave_requests l ON l.id = v.leave_request_id
        WHERE v.cover_employee_id IN (SELECT id FROM e) AND l.employee_id NOT IN (SELECT id FROM e)
      UNION SELECT x.manager_id FROM e x JOIN up ON up.id = x.id WHERE x.manager_id IN (SELECT id FROM e))
    SELECT id FROM up),
  kl AS (SELECT DISTINCT request_id AS id FROM public.app_hr_leave_movements WHERE employee_id IN (SELECT id FROM e) AND request_id IS NOT NULL),
  kj AS (SELECT id FROM public.app_hr_jobs j WHERE ${keyed(t, 'j.request_key')} AND (
      EXISTS (SELECT 1 FROM public.app_hr_cases c WHERE c.job_id = j.id AND c.employee_id NOT IN (SELECT id FROM e))
      OR EXISTS (SELECT 1 FROM public.app_hr_employment_periods pp WHERE pp.job_id = j.id AND pp.employee_id NOT IN (SELECT id FROM e))))`;

export default {
  name: 'hr',
  workspace: 'hr',
  order: 90,
  phoneBase: PHONE_BASE,
  plan: (ctx) => `${ctx.n(200)} employees (about 80% active with fake pay and identity, the rest joining) with managers and a line manager's team, `
    + `${ctx.n(40)} jobs (draft, submitted, returned, approved, closed) decided by the HR custodian, joining / leaving / change checklists, `
    + 'assignments, leave in every status (annual leave with balance movements and adjustments, kept for good) with cover, '
    + 'time with corrections decided by the line manager, frozen pay packs; no papers, terms, sign-in requests or pack receipts',
  parts: (ctx) => {
    const t = ctx.tag;
    const parts = chunks(ctx.n(200), 100).map((c, index) => ({ label: `employees ${index + 1}`, body: peopleBody(c),
      summary: summaryOf(t, [['employees', `public.app_hr_employees WHERE ${keyed(t)} OR ${mailed(t)}`, "status || ' ' || CASE WHEN EXISTS (SELECT 1 FROM public.app_hr_sensitive s WHERE s.employee_id = app_hr_employees.id) THEN 'with pay' ELSE 'no pay' END"]]) }));
    parts.push({ label: 'jobs and checklists', body: jobsBody(ctx.n(40)), summary: summaryOf(t, [['jobs', `public.app_hr_jobs WHERE ${keyed(t)}`, 'status'],
      ['checklists', `public.app_hr_cases WHERE employee_id IN ${EMPLOYEES(t)}`, "kind || ':' || status"],
      ['items', `public.app_hr_case_tasks WHERE case_id IN (SELECT id FROM public.app_hr_cases WHERE employee_id IN ${EMPLOYEES(t)})`, 'status']]) });
    parts.push({ label: 'assignments', body: assignmentsBody(), summary: summaryOf(t, [['assignments', `public.app_hr_assignments WHERE employee_id IN ${EMPLOYEES(t)}`, 'status']]) });
    [1, 2].forEach((half) => parts.push({ label: `leave ${half}`, body: leaveBody(half), summary: summaryOf(t, [
      ['leave', `public.app_hr_leave_requests WHERE employee_id IN ${EMPLOYEES(t)}`, "type_key || ':' || status"],
      ['movements', `public.app_hr_leave_movements WHERE employee_id IN ${EMPLOYEES(t)}`, 'kind'],
      ['cover', `public.app_hr_cover WHERE assignment_id IN (SELECT id FROM public.app_hr_assignments WHERE employee_id IN ${EMPLOYEES(t)})`, 'status']]) }));
    [1, 2].forEach((half) => parts.push({ label: `time ${half}`, body: timeBody(half), summary: summaryOf(t, [
      ['time', `public.app_hr_time_entries WHERE employee_id IN ${EMPLOYEES(t)}`, "kind || ':' || status"],
      ['corrections', `public.app_hr_time_corrections WHERE entry_id IN (SELECT id FROM public.app_hr_time_entries WHERE employee_id IN ${EMPLOYEES(t)})`, 'status']]) }));
    parts.push({ label: 'pay packs', body: packsBody(), summary: summaryOf(t, [['packs', `public.app_hr_pay_packs WHERE ${keyed(t)}`, "to_char(period_start, 'YYYY-MM') || ':' || status"]]) });
    return parts;
  },
  remove: (ctx) => {
    const t = ctx.tag;
    return `-- What HR never lets go of stays, with whatever it holds on to (count reports it as kept_*): balance
-- movements, so the employees they belong to (and their line managers) and the leave they record, and
-- the change history. Everything else about this run's employees goes, theirs included.
CREATE TEMP TABLE seed_rm_hr (kind text NOT NULL, id uuid NOT NULL) ON COMMIT DROP;
INSERT INTO seed_rm_hr WITH ${KEPT(t)}
  SELECT 'all_employee', id FROM e UNION ALL SELECT 'employee', id FROM e WHERE id NOT IN (SELECT id FROM ke)
  UNION ALL SELECT 'job', id FROM public.app_hr_jobs WHERE ${keyed(t)} AND id NOT IN (SELECT id FROM kj)
  UNION ALL SELECT 'leave', id FROM public.app_hr_leave_requests WHERE employee_id IN (SELECT id FROM e) AND id NOT IN (SELECT id FROM kl)
  UNION ALL SELECT 'all_leave', id FROM public.app_hr_leave_requests WHERE employee_id IN (SELECT id FROM e);
INSERT INTO seed_rm_hr SELECT 'case', id FROM public.app_hr_cases WHERE employee_id IN ${ids('all_employee')};
INSERT INTO seed_rm_hr SELECT 'task', id FROM public.app_hr_case_tasks WHERE case_id IN ${ids('case')};
INSERT INTO seed_rm_hr SELECT 'assignment', id FROM public.app_hr_assignments WHERE employee_id IN ${ids('all_employee')};
INSERT INTO seed_rm_hr SELECT 'time', id FROM public.app_hr_time_entries WHERE employee_id IN ${ids('all_employee')};
INSERT INTO seed_rm_hr SELECT 'pack', id FROM public.app_hr_pay_packs WHERE ${keyed(t)};
DELETE FROM public.app_hr_files WHERE employee_id IN ${ids('all_employee')};
DELETE FROM public.app_hr_pay_pack_rows WHERE pack_id IN ${ids('pack')};
DELETE FROM public.app_hr_pay_packs WHERE id IN ${ids('pack')};
DELETE FROM public.app_hr_cover WHERE leave_request_id IN ${ids('all_leave')} OR assignment_id IN ${ids('assignment')};
DELETE FROM public.app_hr_time_corrections WHERE entry_id IN ${ids('time')};
DELETE FROM public.app_hr_time_entries WHERE id IN ${ids('time')};
DELETE FROM public.app_member_absences WHERE id IN (SELECT sales_absence_id FROM public.app_hr_leave_requests WHERE id IN ${ids('all_leave')});
DELETE FROM public.app_hr_leave_requests WHERE id IN ${ids('leave')};
DELETE FROM public.app_hr_assignments WHERE id IN ${ids('assignment')};
DELETE FROM public.app_hr_terms WHERE employee_id IN ${ids('all_employee')};
DELETE FROM public.app_hr_employment_periods WHERE employee_id IN ${ids('all_employee')};
DELETE FROM public.app_hr_case_tasks WHERE id IN ${ids('task')};
DELETE FROM public.app_hr_cases WHERE id IN ${ids('case')};
DELETE FROM public.app_hr_sensitive WHERE employee_id IN ${ids('all_employee')};
-- The line manager's sign-in goes back to being nobody's, also when the head it was linked to stays.
UPDATE public.app_hr_employees SET user_id = NULL WHERE id IN ${ids('all_employee')} AND user_id IS NOT NULL;
DELETE FROM public.app_hr_employees WHERE id IN ${ids('employee')};
DELETE FROM public.app_hr_jobs WHERE id IN ${ids('job')};`;
  },
  count: (ctx) => {
    const t = ctx.tag;
    return `WITH ${KEPT(t)},
  c AS (SELECT id FROM public.app_hr_cases WHERE employee_id IN (SELECT id FROM e)),
  s AS (SELECT id FROM e UNION ALL SELECT id FROM public.app_hr_jobs WHERE ${keyed(t)} UNION ALL SELECT id FROM c
    UNION ALL SELECT id FROM public.app_hr_pay_packs WHERE ${keyed(t)})
SELECT jsonb_build_object(
  'employees', (SELECT count(*) FROM e WHERE id NOT IN (SELECT id FROM ke)),
  'periods', (SELECT count(*) FROM public.app_hr_employment_periods WHERE employee_id IN (SELECT id FROM e)),
  'sensitive', (SELECT count(*) FROM public.app_hr_sensitive WHERE employee_id IN (SELECT id FROM e)),
  'linked_signins', (SELECT count(*) FROM public.app_hr_employees WHERE id IN (SELECT id FROM e) AND user_id IS NOT NULL),
  'jobs', (SELECT count(*) FROM public.app_hr_jobs WHERE (${keyed(t)} OR ${marked(t, 'justification')}) AND id NOT IN (SELECT id FROM kj)),
  'checklists', (SELECT count(*) FROM public.app_hr_cases WHERE id IN (SELECT id FROM c) OR ${keyed(t)} OR ${marked(t, 'note')}),
  'items', (SELECT count(*) FROM public.app_hr_case_tasks WHERE case_id IN (SELECT id FROM c)),
  'assignments', (SELECT count(*) FROM public.app_hr_assignments WHERE ${keyed(t)} OR ${marked(t, 'note')}),
  'leave', (SELECT count(*) FROM public.app_hr_leave_requests WHERE (${keyed(t)} OR ${marked(t, 'reason')}) AND id NOT IN (SELECT id FROM kl)),
  'cover', (SELECT count(*) FROM public.app_hr_cover v JOIN public.app_hr_leave_requests r ON r.id = v.leave_request_id WHERE r.${keyed(t)}),
  'time', (SELECT count(*) FROM public.app_hr_time_entries WHERE employee_id IN (SELECT id FROM e)),
  'corrections', (SELECT count(*) FROM public.app_hr_time_corrections WHERE ${marked(t, 'reason')}),
  'packs', (SELECT count(*) FROM public.app_hr_pay_packs WHERE ${keyed(t)}),
  'pack_rows', (SELECT count(*) FROM public.app_hr_pay_pack_rows WHERE pack_id IN (SELECT id FROM public.app_hr_pay_packs WHERE ${keyed(t)})),
  -- Waiting items too old to be plausible (0 also while seeded): leave that is over and began more than
  -- three weeks ago still waiting for the manager or HR, days more than a month back still waiting or
  -- with a correction waiting, and cover still needed for leave that is over.
  'stale_waiting', (SELECT count(*) FROM public.app_hr_leave_requests WHERE employee_id IN (SELECT id FROM e) AND status IN ('requested', 'approved')
      AND ends_on < ${TODAY} AND starts_on < ${TODAY} - 21)
    + (SELECT count(*) FROM public.app_hr_time_entries WHERE employee_id IN (SELECT id FROM e) AND status = 'recorded' AND work_date < ${TODAY} - 30)
    + (SELECT count(*) FROM public.app_hr_time_corrections c JOIN public.app_hr_time_entries te ON te.id = c.entry_id
        WHERE te.employee_id IN (SELECT id FROM e) AND c.status = 'requested' AND te.work_date < ${TODAY} - 30)
    + (SELECT count(*) FROM public.app_hr_cover v JOIN public.app_hr_leave_requests r ON r.id = v.leave_request_id
        WHERE r.employee_id IN (SELECT id FROM e) AND v.status = 'needed' AND r.ends_on < ${TODAY}),
  -- Leave for a birth: maternity for women, paternity for men (wrong_gender is 0 also while seeded).
  'maternity_leave', (SELECT count(*) FROM public.app_hr_leave_requests WHERE employee_id IN (SELECT id FROM e) AND type_key = 'maternity'),
  'birth_leave_wrong_gender', (SELECT count(*) FROM public.app_hr_leave_requests l JOIN public.app_hr_employees x ON x.id = l.employee_id
      WHERE l.employee_id IN (SELECT id FROM e) AND l.type_key IN ('maternity', 'paternity')
        AND (l.type_key = 'maternity') IS DISTINCT FROM (split_part(x.name_ar, ' ', 1) = ANY (${FEMALE_FIRST_NAMES}))),
  -- Kept by design (append-only, and what it holds on to), found through the marker:
  'kept_employees', (SELECT count(*) FROM ke),
  'kept_leave', (SELECT count(*) FROM kl),
  'kept_movements', (SELECT count(*) FROM public.app_hr_leave_movements WHERE employee_id IN (SELECT id FROM e)),
  'kept_jobs', (SELECT count(*) FROM kj),
  -- History of this run's records, kept while they exist and afterwards as history of records that
  -- no longer exist (which also takes in any earlier removed run's).
  'kept_log', (SELECT count(*) FROM public.app_hr_log l WHERE l.employee_id IN (SELECT id FROM e) OR l.entity_id IN (SELECT id FROM s)
    OR (l.employee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_hr_employees x WHERE x.id = l.employee_id))
    OR (l.entity = 'job' AND NOT EXISTS (SELECT 1 FROM public.app_hr_jobs x WHERE x.id = l.entity_id))
    OR (l.entity = 'pack' AND NOT EXISTS (SELECT 1 FROM public.app_hr_pay_packs x WHERE x.id = l.entity_id))))`;
  },
};
