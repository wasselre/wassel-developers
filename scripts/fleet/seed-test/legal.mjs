/**
 * Legal («الشؤون القانونية», docs/legal.md): requests across every status; agreements through every
 * stage (draft, in review, changes required, cleared, refused, executed, signed, cancelled) with
 * versions, redlines, annexes, clause issues, clearances, business and Finance decisions, the
 * signatory's decision and signed copies and their checks, and amendments; restricted matters with
 * their people and notes; duties; legal holds with lifts; standard purchase terms. All through Legal's
 * own checked functions as the browser calls them (src/lib/legal/api.ts).
 *
 * People: requests are asked by the "Review · …" accounts (Legal's default role lets everyone ask);
 * the acting system owner is Legal's lead (triage, clearances, copy checks, standard terms); the
 * "Review · legal Legal reviewer" raises clause issues, records the decisions and uploads the signed
 * copy; the "Review · legal Signatory" decides to sign. Nobody signs what they cleared or recorded,
 * and a signed copy is checked by someone other than its uploader, as the app requires.
 *
 * Files (owner decision, round 2): only existing TEST sample PDFs are linked, never uploaded; Legal
 * neither re-labels nor keeps them (they were not uploaded for Legal). Their stand-in fingerprints:
 * see fp().
 *
 * Marker: every top-level row's request key starts with `<tag>:` (requests, agreements, matters,
 * duties, holds, standard terms), and its visible text carries the marker too (the question, the
 * matter summary, the duty's detail, the hold's reason, every private note). Agreements and matters
 * name this run's Procurement suppliers (their e-mail ends `.<tag>@example.com`) or a typed other
 * side, never an existing supplier; agreements that go through Legal always name a typed one.
 *
 * Kept after `remove`, by design (count: kept_*): an agreement with a version, with its versions,
 * clearances, decisions, signatures, signed copies and file links, and the request it came from;
 * standard terms; private notes and the change history; the Finance hand-offs of holds and their
 * events (remove first lifts any hold still on, through Legal's own function, so Finance stops
 * holding the supplier, then deletes the hold rows). The sample files they link can then no longer
 * be deleted. Everything else is removed.
 */
import { text } from './sql.mjs';

const PHONE_BASE = 3600;
const arr = (list) => `ARRAY[${list.map(text).join(',')}]::text[]`;
const pick = (list) => `pg_temp.seed_pick(${arr(list)})`;
function chunks(total, size) {
  const out = [];
  for (let from = 1; from <= total; from += size) out.push({ from, to: Math.min(total, from + size - 1) });
  return out;
}

const SUBJECTS = {
  advice: ['استفسار عن شرط الغرامة في عقد المقاول', 'استشارة حول متطلبات البيع على الخارطة', 'استفسار عن صلاحيات الوكالة الشرعية للعميل',
    'رأي قانوني في تمديد مدة التسليم', 'استفسار عن نقل ملكية وحدة لورثة', 'استشارة حول شرط التحكيم في العقود', 'استفسار عن ضريبة التصرفات العقارية',
    'رأي في صياغة إشعار الإخلاء', 'استفسار عن حقوق اتحاد الملاك', 'استشارة حول ضمان العيوب الخفية'],
  agreement_review: ['مراجعة عقد توريد مواد بناء', 'مراجعة عقد إدارة أملاك', 'مراجعة اتفاقية عدم إفصاح مع مسوّق', 'مراجعة عقد صيانة المصاعد',
    'مراجعة عقد خدمات الحراسة', 'مراجعة نموذج عقد الحجز', 'مراجعة اتفاقية وساطة عقارية', 'مراجعة عقد مقاول الباطن', 'مراجعة عقد التصميم الهندسي',
    'مراجعة عقد تأجير معرض المبيعات'],
  dispute: ['خلاف مع مقاول الباطن حول المستخلص', 'مطالبة عميل باسترداد دفعة الحجز', 'خلاف مع مستأجر حول الإصلاحات', 'تأخر المورد عن التوريد',
    'اعتراض جار على أعمال الحفر', 'نزاع حول حدود قطعة الأرض'],
  other: ['تحديث نماذج العقود المعتمدة', 'تسجيل العلامة التجارية للمشروع', 'متطلبات حماية البيانات في نموذج التسجيل', 'تجديد ترخيص البيع على الخارطة'],
};
const DETAILS = ['نحتاج الرد قبل اجتماع اللجنة.', 'الطرف الآخر ينتظر ملاحظاتنا هذا الأسبوع.', 'كتبنا الملخص في الطلب ونحتاج رأيكم.',
  'الموضوع يخص أحد المشاريع القائمة.', 'هل يلزم إشعار الطرف الآخر كتابياً؟', 'نرجو توضيح المخاطر قبل التوقيع.'];
const INFO_QUESTIONS = ['نحتاج نسخة العقد الموقعة السابقة.', 'ما قيمة العقد التقريبية ومدته؟', 'من الطرف المتعاقد بالضبط وما رقم سجله؟',
  'هل سبق إرسال إشعار للطرف الآخر؟', 'متى تاريخ التسليم المتفق عليه؟'];
const REPLIES = ['كتبنا التفاصيل المطلوبة في الطلب.', 'القيمة نحو ٢٫٤ مليون ريال لمدة سنتين.', 'الطرف هو المورد الرئيسي للمشروع.',
  'لم يُرسل أي إشعار حتى الآن.', 'التسليم المتفق عليه نهاية الربع القادم.'];
const SUMMARIES = ['لا مانع قانوني مع تعديل بند الغرامة كما في الملاحظات.', 'يمكن المضي بشرط الحصول على ضمان بنكي.',
  'ننصح بعدم التوقيع قبل تعديل مدة الإشعار.', 'الإجراء سليم ويلزم توثيقه كتابياً.', 'يُرسل إشعار رسمي للطرف الآخر خلال أسبوع.'];
const CLOSE_REASONS = ['تمت معالجته خارج الطلب.', 'طلب مكرر.', 'لم يعد مطلوباً بعد تغيير الخطة.', 'اكتمل الرد وأُغلق.'];
const WITHDRAW_REASONS = ['لم نعد بحاجة للمراجعة.', 'أُرسل بالخطأ.', 'سنعيد إرساله بتفاصيل أكمل.'];
const NOTES = ['ملاحظة داخلية: مراجعة البند ٧ مع الإدارة.', 'تواصلنا مع الطرف الآخر هاتفياً.', 'ننتظر رأي المالية في الضمانات.',
  'يحتاج مقارنة بنموذج العقد المعتمد.', 'تمت مناقشته في اجتماع الفريق.'];

const AGREEMENT_KINDS = ['supplier_agreement', 'supplier_agreement', 'management_agreement', 'service', 'service', 'nda', 'order_terms', 'employment_terms', 'other'];
const AGREEMENT_TITLES = {
  supplier_agreement: ['اتفاقية توريد حديد التسليح', 'اتفاقية توريد الخرسانة الجاهزة', 'اتفاقية توريد الألمنيوم والزجاج', 'اتفاقية توريد الأدوات الصحية'],
  management_agreement: ['اتفاقية إدارة أملاك', 'اتفاقية تشغيل وصيانة المرافق', 'اتفاقية إدارة اتحاد الملاك'],
  service: ['عقد خدمات الحراسة', 'عقد صيانة المصاعد', 'عقد خدمات النظافة', 'عقد التصميم الداخلي', 'عقد الإشراف الهندسي'],
  nda: ['اتفاقية عدم إفصاح مع مسوّق', 'اتفاقية عدم إفصاح مع شريك استثمار', 'اتفاقية سرية مع مكتب استشاري'],
  order_terms: ['شروط أمر شراء معدات السلامة', 'شروط أمر شراء الأثاث', 'شروط أمر شراء الإنارة'],
  employment_terms: ['شروط توظيف مدير مشروع', 'شروط توظيف مهندس موقع', 'شروط توظيف مسؤول مبيعات'],
  other: ['مذكرة تفاهم مع جهة تمويل', 'اتفاقية تسوية مع مقاول', 'خطاب نوايا لشراكة'],
};
const CANCEL_REASONS = ['أُلغي المشروع المرتبط.', 'اختير مورد آخر.', 'استُبدلت باتفاقية أشمل.', 'لم يتفق الطرفان على الشروط.'];
const OBLIGATIONS = ['تجديد الضمان البنكي', 'تسليم تقرير ربع سنوي للمالك', 'إشعار عدم التجديد قبل ٦٠ يوماً', 'سداد الدفعة الثانية',
  'تقديم شهادة التأمين', 'مراجعة الأسعار السنوية', 'إرسال إخطار الإنهاء', 'تسليم المخططات المعتمدة', 'تجديد ترخيص الدفاع المدني', 'استلام كشف الحساب الختامي'];
const OBLIGATION_DETAILS = ['حسب البند الخاص بالمدد في العقد.', 'يُرفع الإثبات عند الإنجاز.', 'التذكير يظهر في صفحة اليوم.', 'بالتنسيق مع صاحب العلاقة.'];
const WAIVE_REASONS = ['تنازل الطرف الآخر عن هذا الالتزام كتابياً.', 'لم يعد منطبقاً بعد تعديل النطاق.', 'دُمج مع التزام آخر.'];
const DONE_NOTES = ['تم وفق المطلوب.', 'أُرسل وتأكد الاستلام.', 'أنجز قبل الموعد.'];
const MATTER_KINDS = ['dispute', 'dispute', 'claim', 'claim', 'investigation', 'regulatory', 'other'];
const MATTER_TITLES = {
  dispute: ['نزاع مع مقاول حول التأخير', 'نزاع مع مورد حول المواصفات', 'خلاف مع مالك وحدة حول التسليم'],
  claim: ['مطالبة مشترٍ بالتعويض', 'مطالبة مقاول بمستحقات إضافية', 'مطالبة تأمينية عن أضرار الموقع'],
  investigation: ['تحقيق داخلي في مخالفة إجراءات الشراء', 'تحقيق في شكوى عميل'],
  regulatory: ['متطلبات ترخيص البيع على الخارطة', 'ملاحظات جهة رقابية على الإعلانات'],
  other: ['متابعة قضية تنفيذ سند لأمر', 'تسوية ودية مع جار المشروع'],
};
const MATTER_SUMMARIES = ['الملف سري ويقتصر على المسمّين.', 'جلسة الصلح الأولى بعد أسبوعين.', 'نجمع المستندات من المشروع.', 'التقييم الأولي: مخاطر متوسطة.'];
const MATTER_NOTES = ['تم إعداد مذكرة الدفاع الأولية.', 'تواصل المحامي الخارجي معنا.', 'نحتاج شهادة مهندس الموقع.', 'عُقد اجتماع مع الطرف الآخر.'];
const MATTER_CLOSE = ['انتهى بتسوية ودية.', 'صدر قرار نهائي.', 'سُحبت المطالبة.'];

const caseOf = (variable, table) => `CASE ${variable} ${Object.entries(table).map(([k, list]) => `WHEN ${text(k)} THEN ${pick(list)}`).join(' ')} END`;

/** Declarations every part shares: the acting account, the people Legal works with, this run's suppliers. */
function declare(extra = '') {
  return `self_claims text := current_setting('request.jwt.claims', true);
  me uuid; tag text := pg_temp.seed_tag(); today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  people jsonb; reviewers uuid[]; parties uuid[]; p float8; i integer; k integer; j jsonb; who jsonb; ver integer; due integer; ${extra}`;
}
const OPEN = `SELECT u.id INTO me FROM public.users u WHERE u.auth_uid = (self_claims::jsonb ->> 'sub')::uuid;
  -- The "Review · …" accounts: they ask Legal, own agreements and duties, and are named on matters.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'auth', u.auth_uid) ORDER BY u.name_en), '[]'::jsonb) INTO people
    FROM public.users u WHERE u.is_active AND u.auth_uid IS NOT NULL AND u.name_en LIKE 'Review · %';
  SELECT array_agg(x.id ORDER BY x.id) INTO reviewers FROM jsonb_to_recordset(public.app_legal_people('reviewer')) x(id uuid)
   WHERE x.id = me OR x.id = ANY (pg_temp.seed_members('legal'));
  IF me IS NULL OR jsonb_array_length(people) = 0 OR coalesce(cardinality(reviewers), 0) = 0 THEN
    RAISE EXCEPTION 'seed-test legal: no acting account, reviewer accounts or Legal reviewers';
  END IF;
  -- Suppliers this run's Procurement module made (their e-mail carries the marker).
  SELECT array_agg((x->>'id')::uuid ORDER BY x->>'id') INTO parties FROM jsonb_array_elements(public.app_parties_list(NULL, false, 500)->'parties') x
   WHERE x->>'email' LIKE '%.' || tag || '@example.com';`;
/** Continues as one of the people ({id, auth}) for the next calls; AS_ME goes back to the acting account. */
const AS = (who) => `PERFORM set_config('request.jwt.claims', json_build_object('sub', ${who}->>'auth', 'role', 'authenticated')::text, true);`;
const AS_ME = `PERFORM set_config('request.jwt.claims', self_claims, true);`;
const PERSON = `people -> pg_temp.seed_int(0, jsonb_array_length(people) - 1)`;

function requestsBody({ from, to }) {
  return `DO $seed_legal_requests$
DECLARE ${declare(`kind text; subj text; rid uuid; asker jsonb; rv uuid; asked boolean;`)}
BEGIN
  ${OPEN}
  FOR i IN ${from}..${to} LOOP
    kind := pg_temp.seed_pick(ARRAY['advice', 'advice', 'agreement_review', 'agreement_review', 'agreement_review', 'dispute', 'other']);
    subj := ${caseOf('kind', SUBJECTS)};
    asker := ${PERSON};
    ${AS('asker')}
    j := public.app_legal_request_submit(jsonb_build_object('kind', kind, 'subject', subj,
      'question', pg_temp.seed_note_ar(subj || '. ' || ${pick(DETAILS)}),
      'due_on', CASE WHEN pg_temp.seed_chance(0.55) THEN greatest(pg_temp.seed_day(pg_temp.seed_int(2, 45)), today)::text END), tag || ':req:' || i);
    ${AS_ME}
    rid := (j->>'id')::uuid; ver := (j->>'version')::int; p := random();
    -- Withdrawn by whoever asked (6%), or still new with nobody on it (16%).
    IF p < 0.06 THEN
      ${AS('asker')}
      j := public.app_legal_request_act(rid, ver, 'withdraw', jsonb_build_object('reason', ${pick(WITHDRAW_REASONS)}));
      ${AS_ME}
      CONTINUE;
    ELSIF p < 0.22 THEN
      CONTINUE;
    END IF;
    rv := reviewers[pg_temp.seed_int(1, cardinality(reviewers))];
    j := public.app_legal_request_act(rid, ver, 'assign', jsonb_build_object('reviewer_id', rv)); ver := (j->>'version')::int;
    -- Needs info (12%), info given and back in review (10%), or asked on the way to an answer.
    asked := p < 0.44 OR (p >= 0.60 AND pg_temp.seed_chance(0.3));
    IF asked THEN
      j := public.app_legal_request_act(rid, ver, 'ask_info', jsonb_build_object('question', ${pick(INFO_QUESTIONS)})); ver := (j->>'version')::int;
      IF p >= 0.34 THEN
        ${AS('asker')}
        j := public.app_legal_request_act(rid, ver, 'reply', jsonb_build_object('reply', ${pick(REPLIES)})); ver := (j->>'version')::int;
        ${AS_ME}
      END IF;
    END IF;
    IF pg_temp.seed_chance(0.4) THEN PERFORM public.app_legal_note_add('request', rid, pg_temp.seed_note_ar(${pick(NOTES)})); END IF;
    -- An agreement to review gets its agreement, made from the request.
    IF kind = 'agreement_review' AND p < 0.86 AND pg_temp.seed_chance(0.75) THEN
      PERFORM public.app_legal_agreement_save(NULL, NULL, jsonb_build_object('title', subj,
          'kind', pg_temp.seed_pick(ARRAY['supplier_agreement', 'management_agreement', 'service', 'nda', 'other']), 'request_id', rid)
        || CASE WHEN parties IS NOT NULL AND pg_temp.seed_chance(0.6) THEN jsonb_build_object('party_id', pg_temp.seed_pick(parties))
                ELSE jsonb_build_object('counterparty', pg_temp.seed_company(${PHONE_BASE} + i)->>'name_ar') END,
        tag || ':agr-r:' || i);
      ver := (public.app_legal_request_get(rid)->>'version')::int;
    END IF;
    -- In review (16%), answered (26%), closed (14%, half of them after an answer).
    IF p >= 0.60 AND p < 0.86 THEN
      j := public.app_legal_request_act(rid, ver, 'release', jsonb_build_object('summary', ${pick(SUMMARIES)}));
    ELSIF p >= 0.86 THEN
      IF pg_temp.seed_chance(0.5) THEN
        j := public.app_legal_request_act(rid, ver, 'release', jsonb_build_object('summary', ${pick(SUMMARIES)})); ver := (j->>'version')::int;
      END IF;
      j := public.app_legal_request_act(rid, ver, 'close', jsonb_build_object('reason', ${pick(CLOSE_REASONS)}));
    END IF;
  END LOOP;
END
$seed_legal_requests$;`;
}

/**
 * A duty on an agreement or a matter; its owner closes some, whoever runs duties waives some. A duty more
 * than a month past its date has been dealt with (done or waived): only the last month's are still open
 * and late, so Today and the duty lists lead with plausible items.
 */
function obligationSql({ ownerCloses, key, link }) {
  return `due := pg_temp.seed_int(-150, 90);
      j := public.app_legal_obligation_save(NULL, NULL, jsonb_build_object('title', ${pick(OBLIGATIONS)},
        'detail', pg_temp.seed_note_ar(${pick(OBLIGATION_DETAILS)}), 'owner_id', who->>'id',
        'due_on', pg_temp.seed_day(due)::text) || ${link}, ${key});
      p := CASE WHEN pg_temp.seed_day(due) < today - 30 THEN random() * 0.40 ELSE random() END;
      IF p < 0.30 THEN
        ${ownerCloses ? AS('who') : ''}
        PERFORM public.app_legal_obligation_close((j->>'id')::uuid, (j->>'version')::int, 'done', ${pick(DONE_NOTES)}, NULL);
        ${ownerCloses ? AS_ME : ''}
      ELSIF p < 0.40 THEN
        PERFORM public.app_legal_obligation_close((j->>'id')::uuid, (j->>'version')::int, 'waived', ${pick(WAIVE_REASONS)}, NULL);
      END IF;`;
}

const HOLD_REASONS = ['نزاع قائم على جودة التوريد.', 'مطالبة مالية قيد المراجعة.', 'مستندات ناقصة في ملف المورد.', 'تحقيق داخلي جارٍ.'];
const LIFT_REASONS = ['سُوّي الخلاف.', 'اكتملت المستندات.', 'انتهى التحقيق دون ملاحظات.'];
const VERSION_NOTES = ['النسخة كما وصلت من الطرف الآخر.', 'نسخة معدلة بعد ملاحظات الشؤون القانونية.'];
const CLAUSES = ['البند ٤ – الغرامات', 'البند ٧ – مدة التنفيذ', 'البند ٩ – الضمانات', 'البند ١٢ – الإنهاء', 'البند ١٥ – تسوية النزاعات', 'الملحق أ – المواصفات'];
const ISSUES = ['سقف الغرامة غير محدد.', 'مدة الإشعار قصيرة جداً.', 'لا يوجد ضمان بنكي للأداء.', 'شرط الإنهاء لصالح الطرف الآخر وحده.',
  'التحكيم خارج المملكة.', 'المواصفات غير مرفقة بالعقد.'];
const RESOLUTIONS = ['عُدّل البند في النسخة المتفق عليها.', 'قبلت الإدارة المخاطرة بعد المراجعة.', 'أضاف الطرف الآخر الضمان المطلوب.'];
const CHANGES = ['يلزم تحديد سقف لبند الغرامة.', 'يلزم إضافة ضمان بنكي للأداء.', 'يلزم تعديل مدة الإشعار إلى ٦٠ يوماً.'];
const CONDITIONS = ['بشرط تقديم الضمان البنكي قبل التوقيع.', 'بشرط اعتماد المواصفات النهائية من المهندس.', 'بشرط تعديل مدة السداد في أمر الشراء.'];
const DECIDERS = ['مدير المشروع', 'المدير التنفيذي', 'المدير المالي', 'لجنة المشتريات'];
const LINK_NOTES = ['اطلع على النسخة المعتمدة ووافق عليها.', 'وافقت المالية على القيمة والتدفق النقدي.'];
const REFUSALS = ['القيمة أعلى من المعتمد في الميزانية.', 'نحتاج موافقة مجلس الإدارة أولاً.'];
const INCOMPLETE = ['ينقص توقيع الطرف الآخر على الصفحة الأخيرة.', 'الملحق غير مختوم.'];
const COPY_REJECT = ['النسخة المرفوعة لا تطابق النسخة المعتمدة.'];
/** Existing TEST sample PDFs (owner decision, round 2): linked through Legal's own functions, never uploaded. */
const SAMPLE_PDFS = ['10ab72b1-bb59-4ce7-b842-ace4680158c6', '0304d5cf-b6b8-434c-9d43-ed8075185f23', '452c3e07-cdd4-45f3-b136-7f4e4d354d6a',
  'ec2a3b0c-fe64-4e0e-ab21-dd2a016655f1'];
/**
 * The SHA-256 Legal records for a file is worked out on the uploader's device; these files carry no
 * checksum on TEST, so the seed records a stand-in fingerprint per file (what its bytes would be
 * hashed to is not knowable in SQL).
 */
const fp = (file, salt = '') => `encode(sha256(convert_to('seed-test fingerprint ${salt}' || (${file})::text, 'UTF8')), 'hex')`;

/** Legal's second people and the sample files, for the parts that need them. */
const OPEN_FLOW = `SELECT jsonb_build_object('id', u.id, 'auth', u.auth_uid) INTO rev FROM public.users u
   WHERE u.name_en = 'Review · legal Legal reviewer' AND u.is_active AND u.auth_uid IS NOT NULL AND u.id = ANY (reviewers);
  SELECT jsonb_build_object('id', u.id, 'auth', u.auth_uid) INTO sig FROM public.users u
   WHERE u.name_en = 'Review · legal Signatory' AND u.is_active AND u.auth_uid IS NOT NULL;
  SELECT array_agg(f.id ORDER BY f.id) INTO pdfs FROM public.files f WHERE f.id = ANY (${arr(SAMPLE_PDFS)}::uuid[]) AND f.mime_type = 'application/pdf';
  IF rev IS NULL OR sig IS NULL OR coalesce(cardinality(pdfs), 0) < 2 THEN
    RAISE NOTICE 'seed-test legal: no Legal reviewer, signatory or sample PDFs; agreements stay drafts';
  END IF;`;

const HOLD_LIFT = (chance) => `IF pg_temp.seed_chance(${chance}) THEN
        PERFORM public.app_legal_hold_lift((hold->>'id')::uuid, (hold->>'version')::int, pg_temp.seed_note_ar(${pick(LIFT_REASONS)}));
      END IF;`;

/**
 * An agreement through Legal: versions (and a redline), annexes and clause issues, Legal's clearance,
 * the business and Finance decisions, the signatory's decision and the signed copy and its check. Each
 * step by the person the app wants: the system owner as Legal's lead (versions and annexes of files
 * only it may open, clearances, copy checks), the Legal reviewer (issues, decisions, the signed copy,
 * once the version has made the file theirs to see), the signatory (the decision to sign).
 */
const FLOW = `f1 := pdfs[pg_temp.seed_int(1, cardinality(pdfs))];
      f2 := (SELECT x FROM unnest(pdfs) x WHERE x <> f1 ORDER BY random() LIMIT 1);
      j := public.app_legal_version_add(aid, ver, jsonb_build_object('file_id', f1, 'sha256', ${fp('f1')}, 'note', pg_temp.seed_note_ar(${pick(VERSION_NOTES)}))
        || CASE WHEN kind IN ('supplier_agreement', 'service', 'order_terms') THEN (SELECT jsonb_build_object('amounts', jsonb_build_object('before_vat', b::text,
             'vat_rate', '15', 'vat', round(b * 0.15, 2)::text, 'total', (b + round(b * 0.15, 2))::text)) FROM (SELECT pg_temp.seed_amount(20000, 2500000, 500) b) x)
           ELSE '{}'::jsonb END);
      ver := (j->>'version')::int;
      IF pg_temp.seed_chance(0.3) THEN j := public.app_legal_annex_set(aid, ver, f2, ${fp('f2', 'annex ')}, false); ver := (j->>'version')::int; END IF;
      ${AS('rev')}
      FOR k IN 1..pg_temp.seed_int(0, 3) LOOP
        j := public.app_legal_issue_save(aid, ver, NULL, jsonb_build_object('clause', ${pick(CLAUSES)}, 'issue', ${pick(ISSUES)},
          'severity', pg_temp.seed_pick(ARRAY['low', 'medium', 'medium', 'high']))); ver := (j->>'version')::int;
      END LOOP;
      FOR iss IN SELECT x FROM jsonb_array_elements(j->'issues') x WHERE x->>'status' = 'open' LOOP
        CONTINUE WHEN NOT pg_temp.seed_chance(0.5);
        j := public.app_legal_issue_save(aid, ver, (iss->>'id')::uuid, jsonb_build_object('status', pg_temp.seed_pick(ARRAY['resolved', 'resolved', 'accepted_risk']),
          'resolution', ${pick(RESOLUTIONS)}, 'severity', iss->>'severity')); ver := (j->>'version')::int;
      END LOOP;
      ${AS_ME}
      p := random();
      IF p < 0.15 THEN
        NULL; -- In review: Legal has not decided yet.
      ELSIF p < 0.27 THEN
        j := public.app_legal_clear(aid, ver, j->>'pack_sha256', 'changes_required', NULL, ${pick(CHANGES)}); ver := (j->>'version')::int;
        IF pg_temp.seed_chance(0.4) THEN
          -- The other side sends a corrected version (a redline of the first): back in review.
          j := public.app_legal_version_add(aid, ver, jsonb_build_object('file_id', f2, 'sha256', ${fp('f2')}, 'base_version_no', 1,
            'note', pg_temp.seed_note_ar(${pick(VERSION_NOTES)}))); ver := (j->>'version')::int;
        END IF;
      ELSE
        dec := CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(j->'issues') x WHERE x->>'status' = 'open') OR pg_temp.seed_chance(0.3)
          THEN 'cleared_with_conditions' ELSE 'cleared' END;
        j := public.app_legal_clear(aid, ver, j->>'pack_sha256', dec, CASE WHEN dec = 'cleared_with_conditions' THEN ${pick(CONDITIONS)} END, NULL);
        ver := (j->>'version')::int;
        IF (j->>'execution_required')::boolean AND pg_temp.seed_chance(0.85) THEN
          ${AS('rev')}
          j := public.app_legal_decision_link_add(aid, ver, jsonb_build_object('kind', 'business', 'source', 'manual', 'decided_by_name', ${pick(DECIDERS)},
            'decided_on', (today - pg_temp.seed_int(1, 30))::text, 'note', pg_temp.seed_note_ar(${pick(LINK_NOTES)}))); ver := (j->>'version')::int;
          j := public.app_legal_decision_link_add(aid, ver, jsonb_build_object('kind', 'finance', 'source', 'manual', 'decided_by_name', 'المدير المالي',
            'decided_on', (today - pg_temp.seed_int(1, 30))::text, 'note', pg_temp.seed_note_ar(${pick(LINK_NOTES)}))); ver := (j->>'version')::int;
          IF pg_temp.seed_chance(0.85) THEN
            ${AS('sig')}
            IF pg_temp.seed_chance(0.12) THEN
              j := public.app_legal_execution_decide(aid, ver, j->>'pack_sha256', 'refused', ${pick(REFUSALS)}); ver := (j->>'version')::int;
            ELSE
              j := public.app_legal_execution_decide(aid, ver, j->>'pack_sha256', 'accepted', NULL); ver := (j->>'version')::int;
              IF pg_temp.seed_chance(0.8) THEN
                ${AS('rev')}
                j := public.app_legal_signed_copy_add(aid, ver, jsonb_build_object('file_id', f1, 'sha256', ${fp('f1', 'signed ')},
                  'note', pg_temp.seed_note_ar('النسخة الموقعة من الطرفين.'))); ver := (j->>'version')::int;
                SELECT x INTO cp FROM jsonb_array_elements(j->'signed_copies') x WHERE x->>'status' = 'reconciliation' LIMIT 1;
                ${AS_ME}
                p := random();
                IF p < 0.65 THEN
                  j := public.app_legal_signed_copy_check((cp->>'id')::uuid, (cp->>'version')::int, 'verify',
                    jsonb_build_object('complete', true, 'signatures', true, 'matches_version', true), 'تمت مطابقة الصفحات والتوقيعات.');
                  IF pg_temp.seed_chance(0.2) THEN
                    -- A change to a signed agreement is an amendment: a new agreement naming it.
                    PERFORM public.app_legal_agreement_save(NULL, NULL, jsonb_build_object('title', 'تعديل – ' || title, 'amends_id', aid), tag || ':amd:' || i);
                  END IF;
                ELSIF p < 0.80 THEN
                  PERFORM public.app_legal_signed_copy_check((cp->>'id')::uuid, (cp->>'version')::int, 'incomplete',
                    jsonb_build_object('complete', false, 'signatures', true, 'matches_version', true), ${pick(INCOMPLETE)});
                ELSIF p < 0.90 THEN
                  PERFORM public.app_legal_signed_copy_check((cp->>'id')::uuid, (cp->>'version')::int, 'reject', '{}'::jsonb, ${pick(COPY_REJECT)});
                END IF;
              END IF;
            END IF;
          END IF;
        END IF;
      END IF;
      ${AS_ME}`;

function agreementsBody({ from, to }) {
  return `DO $seed_legal_agreements$
DECLARE ${declare(`kind text; title text; aid uuid; rv uuid; party uuid; owner jsonb; hold jsonb; rev jsonb; sig jsonb; pdfs uuid[]; flow boolean;
  f1 uuid; f2 uuid; dec text; iss jsonb; cp jsonb;`)}
BEGIN
  ${OPEN}
  ${OPEN_FLOW}
  FOR i IN ${from}..${to} LOOP
    kind := ${pick(AGREEMENT_KINDS)};
    -- About half go through Legal to a decision. Legal keeps their versions and decisions for good, so
    -- they name a typed other side: a kept agreement never holds on to this run's suppliers.
    flow := coalesce(rev IS NOT NULL AND sig IS NOT NULL AND cardinality(pdfs) >= 2, false) AND pg_temp.seed_chance(0.5);
    party := CASE WHEN NOT flow AND parties IS NOT NULL AND pg_temp.seed_chance(0.6) THEN pg_temp.seed_pick(parties) END;
    owner := ${PERSON};
    title := ${caseOf('kind', AGREEMENT_TITLES)} || ' – ' || (pg_temp.seed_pool('project')->>'ar');
    j := public.app_legal_agreement_save(NULL, NULL, jsonb_build_object('kind', kind, 'owner_id', owner->>'id', 'title', title)
      || CASE WHEN party IS NOT NULL THEN jsonb_build_object('party_id', party)
              ELSE jsonb_build_object('counterparty', pg_temp.seed_company(${PHONE_BASE} + 300 + i)->>'name_ar') END,
      tag || ':agr:' || i);
    aid := (j->>'id')::uuid; ver := (j->>'version')::int;
    rv := CASE WHEN flow THEN (rev->>'id')::uuid ELSE reviewers[pg_temp.seed_int(1, cardinality(reviewers))] END;
    IF rv <> me AND (flow OR pg_temp.seed_chance(0.5)) THEN
      j := public.app_legal_agreement_save(aid, ver, jsonb_build_object('reviewer_id', rv)); ver := (j->>'version')::int;
    END IF;
    IF pg_temp.seed_chance(0.35) THEN PERFORM public.app_legal_note_add('agreement', aid, pg_temp.seed_note_ar(${pick(NOTES)})); END IF;
    IF NOT flow AND pg_temp.seed_chance(0.25) THEN
      PERFORM public.app_legal_agreement_save(aid, ver, jsonb_build_object('cancel_reason', ${pick(CANCEL_REASONS)}));
      CONTINUE;
    END IF;
    FOR k IN 1..(CASE WHEN pg_temp.seed_chance(0.65) THEN pg_temp.seed_int(1, 2) ELSE 0 END) LOOP
      who := ${PERSON};
      ${obligationSql({ ownerCloses: true, key: "tag || ':obl-a:' || i || ':' || k", link: "jsonb_build_object('agreement_id', aid)" })}
    END LOOP;
    IF flow THEN
      ver := (public.app_legal_agreement_get(aid)->>'version')::int;
      ${FLOW}
    ELSIF party IS NOT NULL AND pg_temp.seed_chance(0.3) THEN
      -- A hold on this agreement's supplier (this run's suppliers only), sent to Finance.
      hold := public.app_legal_hold_place(jsonb_build_object('agreement_id', aid, 'reason', pg_temp.seed_note_ar(${pick(HOLD_REASONS)})),
        tag || ':hold-a:' || i);
      ${HOLD_LIFT(0.4)}
    END IF;
  END LOOP;
END
$seed_legal_agreements$;`;
}

function mattersBody({ from, to }) {
  return `DO $seed_legal_matters$
DECLARE ${declare(`kind text; mid uuid; party uuid; named jsonb; held uuid[] := '{}'; hold jsonb;`)}
BEGIN
  ${OPEN}
  FOR i IN ${from}..${to} LOOP
    kind := ${pick(MATTER_KINDS)};
    party := CASE WHEN parties IS NOT NULL AND pg_temp.seed_chance(0.5) THEN pg_temp.seed_pick(parties) END;
    j := public.app_legal_matter_save(NULL, NULL, jsonb_build_object('kind', kind,
        'title', ${caseOf('kind', MATTER_TITLES)} || ' – ' || (pg_temp.seed_pool('project')->>'ar'),
        'summary', pg_temp.seed_note_ar(${pick(MATTER_SUMMARIES)}))
      || CASE WHEN party IS NOT NULL THEN jsonb_build_object('party_id', party) ELSE '{}'::jsonb END, tag || ':mat:' || i);
    mid := (j->>'id')::uuid; ver := (j->>'version')::int;
    -- Its creator is its first lead; one to four more people are named, some as a second lead.
    named := jsonb_build_array(jsonb_build_object('id', me, 'auth', self_claims::jsonb ->> 'sub'));
    FOR k IN 1..pg_temp.seed_int(1, 4) LOOP
      who := ${PERSON};
      CONTINUE WHEN (who->>'id')::uuid = me OR named @> jsonb_build_array(jsonb_build_object('id', who->>'id'));
      j := public.app_legal_matter_person_set(mid, ver, (who->>'id')::uuid, CASE WHEN pg_temp.seed_chance(0.2) THEN 'lead' ELSE 'member' END, false);
      ver := (j->>'version')::int; named := named || jsonb_build_array(who);
    END LOOP;
    IF jsonb_array_length(named) > 2 AND pg_temp.seed_chance(0.25) THEN
      -- Someone taken off the matter again (its history keeps it).
      j := public.app_legal_matter_person_set(mid, ver, (named->1->>'id')::uuid, NULL, true); ver := (j->>'version')::int;
      named := named - 1;
    END IF;
    FOR k IN 1..pg_temp.seed_int(1, 3) LOOP
      PERFORM public.app_legal_note_add('matter', mid, pg_temp.seed_note_ar(${pick(MATTER_NOTES)}));
    END LOOP;
    -- A matter's duties stay with its named people; whoever runs duties closes them.
    FOR k IN 1..pg_temp.seed_int(0, 3) LOOP
      who := named -> pg_temp.seed_int(0, jsonb_array_length(named) - 1);
      ${obligationSql({ ownerCloses: false, key: "tag || ':obl-m:' || i || ':' || k", link: "jsonb_build_object('matter_id', mid)" })}
    END LOOP;
    IF party IS NOT NULL AND NOT party = ANY (held) AND pg_temp.seed_chance(0.4) THEN
      held := held || party;
      BEGIN
        hold := public.app_legal_hold_place(jsonb_build_object('party_id', party, 'matter_id', mid,
          'reason', pg_temp.seed_note_ar(${pick(HOLD_REASONS)})), tag || ':hold-m:' || i);
        ${HOLD_LIFT(0.3)}
      EXCEPTION WHEN SQLSTATE 'WS409' THEN
        NULL; -- Legal holds a supplier once: an earlier part's matter already holds this one.
      END;
    END IF;
    IF pg_temp.seed_chance(0.25) THEN
      PERFORM public.app_legal_matter_save(mid, (public.app_legal_matter_get(mid)->>'version')::int,
        jsonb_build_object('close_reason', ${pick(MATTER_CLOSE)}));
    END IF;
  END LOOP;
END
$seed_legal_matters$;`;
}

/** Standard purchase terms: approved only while none is (approving retires the current one), plus a draft. */
function termsBody() {
  return `DO $seed_legal_terms$
DECLARE ${declare(`rev jsonb; sig jsonb; pdfs uuid[]; t jsonb;`)}
BEGIN
  ${OPEN}
  ${OPEN_FLOW}
  IF coalesce(cardinality(pdfs), 0) < 2 THEN RETURN; END IF;
  IF jsonb_typeof(public.app_legal_standard_terms_list()->'current') IS DISTINCT FROM 'object' THEN
    t := public.app_legal_standard_terms_add(jsonb_build_object('title', 'الشروط العامة للشراء', 'file_id', pdfs[1], 'sha256', ${fp('pdfs[1]', 'terms ')},
      'note', pg_temp.seed_note_ar('الإصدار المعتمد لأوامر الشراء القياسية.')), tag || ':terms:1');
    PERFORM public.app_legal_standard_terms_decide((t->>'id')::uuid, 'approve', NULL);
  END IF;
  PERFORM public.app_legal_standard_terms_add(jsonb_build_object('title', 'الشروط العامة للشراء – مسودة التحديث', 'file_id', pdfs[2],
    'sha256', ${fp('pdfs[2]', 'terms ')}, 'note', pg_temp.seed_note_ar('مسودة تنتظر الاعتماد.')), tag || ':terms:2');
END
$seed_legal_terms$;`;
}

const keyed = (tag, alias = '') => `${alias}request_key LIKE '${tag}:%'`;
const marked = (tag, column) => `${column} LIKE '%${tag})%'`;
function summary(tag, table, column = 'status') {
  return `jsonb_build_object('${table.replace('app_legal_', '')}', (SELECT coalesce(jsonb_object_agg(s, n), '{}'::jsonb) FROM (SELECT ${column} AS s, count(*) AS n
    FROM public.${table} WHERE ${keyed(tag)} GROUP BY 1) x))`;
}
const summaries = (tag, list) => `SELECT ${list.map(([table, column]) => summary(tag, table, column)).join(' || ')}`;

/**
 * This run's agreements Legal keeps for good: any with a version (versions, clearances, decisions,
 * signatures and signed copies never go), or one another agreement amends; and their requests.
 */
const KEPT = (t) => `ag AS (SELECT id, request_id FROM public.app_legal_agreements WHERE ${keyed(t)}),
  ka AS (SELECT a.id, a.request_id FROM ag a WHERE EXISTS (SELECT 1 FROM public.app_legal_versions v WHERE v.agreement_id = a.id)
    OR EXISTS (SELECT 1 FROM public.app_legal_agreements x WHERE x.amends_id = a.id AND NOT (x.${keyed(t)}))),
  rq AS (SELECT id, agreement_id FROM public.app_legal_requests WHERE ${keyed(t)}),
  kr AS (SELECT r.id FROM rq r WHERE r.id IN (SELECT request_id FROM ka) OR r.agreement_id IN (SELECT id FROM ka))`;
const ids = (kind) => `(SELECT id FROM seed_rm_legal WHERE kind = '${kind}')`;
const HOLDS = (t) => `(${keyed(t)} OR agreement_id IN (SELECT id FROM seed_rm_legal WHERE kind IN ('agreement', 'keep_agreement'))
    OR matter_id IN ${ids('matter')})`;

export default {
  name: 'legal',
  workspace: 'legal',
  order: 80,
  phoneBase: PHONE_BASE,
  plan: (ctx) => `${ctx.n(200)} requests (new, needs info, in review, answered, closed, withdrawn; agreements made from some), `
    + `${ctx.n(140)} agreements, about half through versions, clause issues, clearance, decisions, signature and signed copy (kept for good), `
    + `the rest draft or cancelled, with duties and holds; ${ctx.n(60)} restricted matters with people, notes, duties and holds; standard terms`,
  parts: (ctx) => {
    const parts = [];
    chunks(ctx.n(200), 100).forEach((c, index) => parts.push({ label: `requests ${index + 1}`, body: requestsBody(c),
      summary: summaries(ctx.tag, [['app_legal_requests'], ['app_legal_agreements']]) }));
    chunks(ctx.n(140), 35).forEach((c, index) => parts.push({ label: `agreements ${index + 1}`, body: agreementsBody(c),
      summary: summaries(ctx.tag, [['app_legal_agreements'], ['app_legal_obligations'], ['app_legal_holds', 'state']]) }));
    chunks(ctx.n(60), 60).forEach((c, index) => parts.push({ label: `matters ${index + 1}`, body: mattersBody(c),
      summary: summaries(ctx.tag, [['app_legal_matters'], ['app_legal_obligations'], ['app_legal_holds', 'state']]) }));
    parts.push({ label: 'standard terms', body: termsBody(), summary: summaries(ctx.tag, [['app_legal_standard_terms']]) });
    return parts;
  },
  remove: (ctx) => {
    const t = ctx.tag;
    return `-- What Legal never lets go of stays, with whatever it holds on to (count reports it as kept_*): agreements
-- with a version and everything decided on them, their requests, standard terms, every Legal file
-- link, private notes, the change history, and the Finance hand-offs of holds. Everything else goes.
CREATE TEMP TABLE seed_rm_legal (kind text NOT NULL, id uuid NOT NULL) ON COMMIT DROP;
INSERT INTO seed_rm_legal WITH ${KEPT(t)}
  SELECT 'keep_agreement', id FROM ka UNION ALL SELECT 'agreement', id FROM ag WHERE id NOT IN (SELECT id FROM ka)
  UNION ALL SELECT 'keep_request', id FROM kr UNION ALL SELECT 'request', id FROM rq WHERE id NOT IN (SELECT id FROM kr);
INSERT INTO seed_rm_legal SELECT 'matter', id FROM public.app_legal_matters WHERE ${keyed(t)};
-- A hold still on is lifted through Legal's own function first, so Finance stops holding the supplier.
DO $seed_rm$
DECLARE h record; who text := (SELECT auth_uid::text FROM public.users WHERE name_en = 'Review · System owner' AND is_active);
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_legal_holds WHERE state = 'on' AND ${HOLDS(t)}) THEN
    IF who IS NULL THEN RAISE EXCEPTION 'seed-test remove legal: no account to lift this run''s holds'; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    FOR h IN SELECT id, version FROM public.app_legal_holds WHERE state = 'on' AND ${HOLDS(t)} LOOP
      PERFORM public.app_legal_hold_lift(h.id, h.version, 'رُفع عند إزالة بيانات الاختبار (بيانات تجريبية ${t})');
    END LOOP;
    PERFORM set_config('request.jwt.claims', '', true);
  END IF;
END
$seed_rm$;
DELETE FROM public.app_legal_holds WHERE ${HOLDS(t)};
DELETE FROM public.app_legal_obligations WHERE ${keyed(t)} OR agreement_id IN (SELECT id FROM seed_rm_legal WHERE kind IN ('agreement', 'keep_agreement'))
  OR matter_id IN ${ids('matter')};
DELETE FROM public.app_legal_issues WHERE agreement_id IN (SELECT id FROM seed_rm_legal WHERE kind IN ('agreement', 'keep_agreement'));
DELETE FROM public.app_legal_matter_people WHERE matter_id IN ${ids('matter')};
DELETE FROM public.app_legal_matters WHERE id IN ${ids('matter')};
UPDATE public.app_legal_requests SET agreement_id = NULL WHERE id IN ${ids('request')} AND agreement_id IS NOT NULL;
DELETE FROM public.app_legal_agreements WHERE id IN ${ids('agreement')};
DELETE FROM public.app_legal_requests WHERE id IN ${ids('request')};`;
  },
  count: (ctx) => {
    const t = ctx.tag;
    const all = '(SELECT id FROM al)';
    return `WITH ${KEPT(t)},
  al AS (SELECT id FROM ag UNION ALL SELECT id FROM rq UNION ALL SELECT id FROM public.app_legal_matters WHERE ${keyed(t)}
    UNION ALL SELECT id FROM public.app_legal_obligations WHERE ${keyed(t)} UNION ALL SELECT id FROM public.app_legal_standard_terms WHERE ${keyed(t)}),
  v AS (SELECT id FROM public.app_legal_versions WHERE agreement_id IN (SELECT id FROM ag)),
  sc AS (SELECT id FROM public.app_legal_signed_copies WHERE agreement_id IN (SELECT id FROM ag)),
  hh AS (SELECT id FROM public.app_handoffs WHERE type = 'legal_hold' AND ${marked(t, "payload->>'reason'")})
SELECT jsonb_build_object(
  'requests', (SELECT count(*) FROM public.app_legal_requests WHERE (${keyed(t)} OR ${marked(t, 'question')}) AND id NOT IN (SELECT id FROM kr)),
  'agreements', (SELECT count(*) FROM ag WHERE id NOT IN (SELECT id FROM ka)),
  'matters', (SELECT count(*) FROM public.app_legal_matters WHERE ${keyed(t)} OR ${marked(t, 'summary')}),
  'matter_people', (SELECT count(*) FROM public.app_legal_matter_people mp JOIN public.app_legal_matters m ON m.id = mp.matter_id WHERE m.${keyed(t)}),
  'obligations', (SELECT count(*) FROM public.app_legal_obligations WHERE ${keyed(t)} OR ${marked(t, 'detail')}),
  'holds', (SELECT count(*) FROM public.app_legal_holds WHERE ${keyed(t)} OR ${marked(t, 'reason')}),
  'issues', (SELECT count(*) FROM public.app_legal_issues WHERE agreement_id IN (SELECT id FROM ag)),
  -- Open duties more than a month past their date (0 also while seeded: such a duty has been dealt with).
  'late_open_duties', (SELECT count(*) FROM public.app_legal_obligations WHERE ${keyed(t)} AND status = 'open'
    AND due_on < (now() AT TIME ZONE 'Asia/Riyadh')::date - 30),
  -- Kept by design (append-only or locked, and what they hold on to), found through the marker:
  'kept_requests', (SELECT count(*) FROM kr),
  'kept_agreements', (SELECT count(*) FROM ka),
  'kept_versions', (SELECT count(*) FROM v),
  'kept_clearances', (SELECT count(*) FROM public.app_legal_clearances WHERE agreement_id IN (SELECT id FROM ag)),
  'kept_decision_links', (SELECT count(*) FROM public.app_legal_decision_links WHERE agreement_id IN (SELECT id FROM ag)),
  'kept_executions', (SELECT count(*) FROM public.app_legal_executions WHERE agreement_id IN (SELECT id FROM ag)),
  'kept_signed_copies', (SELECT count(*) FROM sc),
  'kept_standard_terms', (SELECT count(*) FROM public.app_legal_standard_terms WHERE ${keyed(t)}),
  'kept_file_links', (SELECT count(*) FROM public.app_legal_files WHERE entity_id IN (SELECT id FROM v UNION ALL SELECT id FROM sc
    UNION ALL SELECT id FROM public.app_legal_standard_terms WHERE ${keyed(t)})),
  'kept_notes', (SELECT count(*) FROM public.app_legal_notes WHERE ${marked(t, 'body')}),
  'kept_handoffs', (SELECT count(*) FROM hh),
  'kept_handoff_events', (SELECT count(*) FROM public.app_handoff_events WHERE handoff_id IN (SELECT id FROM hh)),
  -- History of this run's records, kept while they exist and afterwards as history of records that
  -- no longer exist (which also takes in any earlier removed run's).
  'kept_log', (SELECT count(*) FROM public.app_legal_log l WHERE l.entity_id IN ${all} OR l.request_id IN ${all}
    OR l.agreement_id IN ${all} OR l.matter_id IN ${all}
    OR (l.request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_legal_requests x WHERE x.id = l.request_id))
    OR (l.agreement_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_legal_agreements x WHERE x.id = l.agreement_id))
    OR (l.matter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_legal_matters x WHERE x.id = l.matter_id))
    OR (l.entity = 'obligation' AND NOT EXISTS (SELECT 1 FROM public.app_legal_obligations x WHERE x.id = l.entity_id))
    OR (l.entity = 'hold' AND NOT EXISTS (SELECT 1 FROM public.app_legal_holds x WHERE x.id = l.entity_id))))`;
  },
};
