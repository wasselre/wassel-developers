# The flow report: the parts step 5 writes

Step 5 keeps everything it produces for a flow, apart from the tickets themselves, in that flow's report in HQ: one
`report` source titled «تدفق: <title>», written by Muhammad with Claude and linked to every process the flow covers.
People open it from each process's sources on the board; the next session reads it with `get_source`. (HQ has no
flow tools yet; when it has them, the flow moves there.)

- Find it: `list_sources` with `kind: "report"`, `workspace` and `search` «تدفق:», keeping only the reports whose
  title starts with «تدفق:» (the search also finds reports that merely mention a flow), then `get_source`. Step 4
  (wassel-design-flow) made it; if there is none, the flow has not been drafted: go back to step 4.
- Save it: `save_source` with `id`, `version` and the whole `summary`. The summary replaces what is stored: read it,
  change your part, send it all, and keep every section you did not change exactly as it is. Show Muhammad each
  change before saving.
- Size: HQ refuses a summary longer than 50,000 characters (`invalid_summary`). When the report passes about 40,000
  characters, move the step-5 sections to a second report «تدفق: <title> — الخطوة ٥» (`save_source` with `kind:
  "report"`, `details: {author: "Muhammad with Claude"}`, `links` to the same processes), keep them there from then
  on, and add to the flow's header line «أقسام الخطوة ٥ في: تدفق: <title> — الخطوة ٥».
- Update the header line «المرحلة» as the work moves (see "Where things stand" in the skill).

## The sections step 4 wrote (keep them; change them only as below)

`رأس التدفق`, `المحطات`, `التغطية`, `أسئلة مفتوحة`, `الاتفاق`. Step 5 changes them only to:
- rewrite a station or field when 5b takes the app's way or drops an item, marked («كما في التطبيق»، «من التطبيق»،
  «حُذف — قرار محمد YYYY-MM-DD»), keeping `التغطية` true;
- add a question for an operator that 5b raises to `أسئلة مفتوحة`, marked «من الخطوة ٥»;
- update the header line (the stage, «ونُقّح بالمقارنة بالتطبيق في الخطوة ٥ — YYYY-MM-DD», and where the step-5
  sections are if they moved).

## The sections step 5 adds (markdown; Arabic or the user's language)

```
## الخطوة ٥ — المقارنة بالتطبيق
تاريخ المقارنة: YYYY-MM-DD، من الكود: main @ <SHA قصير>
| المحطة / الحقل / التحقق | موجود / موجود بشكل مختلف / غير موجود | أين في التطبيق (الصفحة ← التبويب ← الزر أو النموذج) | الصلاحية | مطفأ؟ | الفرق | الملف |
ما يفعله التطبيق في عمل هذا التدفق وليس في التدفق (حقائق، مع الملف).
ما لا يقوله الكود: إعدادات الشركة وصلاحيات الأدوار على TEST، البيانات، مفاتيح البيئة (APP_…_ENABLED)، وهل طُبّقت
تحديثات قاعدة البيانات الموجودة في main على TEST.
ما وجده محمد حين مرّ بالتدفق مرة على TEST (YYYY-MM-DD): أين توقف، أين خرج من وصل (Excel، واتساب، ورق)، وأين اختلف
TEST عن قراءة الكود.

## الخطوة ٥ — التنقيح
| الفرق | القرار: طريقة التطبيق / تذكرة (أ: استثناء بلا مكان، ب: عمل زائد على المكتب، ج: خروج من وصل) / تغيير التدفق / سؤال لمشغّل | المحطة | السبب | قرار محمد، التاريخ |
وافق محمد على التدفق بعد التنقيح: YYYY-MM-DD

## الخطوة ٥ — التذاكر
| التذكرة (#رقم) | المحطة | السبب (أ / ب / ج) | حالتها |

## الخطوة ٥ — حالات الاختبار والحالة
| # | الحالة (من الواقع) | العملية | المصدر / الخطوة | المحطة | ما يُفعل على TEST | النتيجة المتوقعة حسب التدفق | النتيجة | التاريخ | ملاحظة |
النتيجة: نجحت / فشلت (تذكرة #) / نجحت بالتفاف (= فشلت)
الحالة لكل عملية: آخر تغيير، بأي دليل، وبقرار من.
```

## A good test case

- Comes from the real world: an exception, a decision answer or a rule on the map, with its source (an interview,
  a field file). Not invented edge cases.
- Names the process it tests and the station where it happens: a process's status depends only on its own cases.
- Is concrete: real-looking names, amounts and dates the TEST company can hold («مستأجر دفع نصف الإيجار ثم توقف
  شهرين»).
- States what the refined flow says should happen, not what the app happens to do.
- Is run by Muhammad on TEST from start to end. A result reached only by leaving Wassel (Excel, WhatsApp, paper),
  by a manual database fix, or by someone else's help that a real office would not have, is a **workaround**: it
  fails the case.

For a process the flow covers fully or mainly, its 5 to 10 cases should together cover every `decide` box's answers,
the money and approval rules, and the exceptions the operators mentioned most. For a process the flow covers only in
part, the cases cover just the steps, answers and exceptions this flow's stations hold, however few; its other cases
come from the flows that cover the rest. An open question of the flow that a case runs into is a finding:
the case cannot pass until the question is answered.
