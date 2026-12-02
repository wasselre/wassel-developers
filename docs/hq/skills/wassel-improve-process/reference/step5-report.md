# What step 5 keeps, and where

## On the flow in HQ (the flow tools)

| What | Where |
| --- | --- |
| The flow's stage (`comparing`, `refining`, `building`, `testing`, `ready`) | `set_flow_stage`; HQ records when it moved |
| Each station, field and check compared with the app: `exists` «موجود», `differs` «موجود بشكل مختلف», `missing` «غير موجود», and how, where in the app, the permission, whether it is switched off, the file | `mark_in_app` (the mark and its note) |
| What the app does in a station's work that the flow does not | the station's `appExtras` (`save_station` with `id`, `appExtras`, `version`) |
| Each 5b decision | the mark resent with its whole note (a note replaces the stored one): what 5a found, then «قرار محمد YYYY-MM-DD: كما في التطبيق / تذكرة (أ / ب / ج) / حُذف / سؤال N»; for an app extra, at the end of the station's `appExtras` |
| Stations and fields rewritten in 5b | `save_station`, `save_field`, `delete_field` (keep field ids, and each check's `appMark` and `appNote`, when resending lists) |
| A question for an operator raised in step 5 | `save_flow_question` with `askOf: "operator"` (HQ keeps the stage it was raised at) |
| Tickets | `open_station_ticket` / `link_station_ticket`: each ticket is on its station and on the steps the station covers |

## In the step-5 report (what HQ has no place for yet)

One `report` source per flow, written by Muhammad with Claude:
- Find it: `list_sources` with `kind: "report"`, `workspace` and `search` «— الخطوة ٥», keeping the one whose title is
  «تدفق: <flow title> — الخطوة ٥» (the search also finds reports that merely mention it), then `get_source`.
- Create it at the start of 5a: `save_source` with `kind: "report"`, `title` «تدفق: <flow title> — الخطوة ٥»,
  `details: {author: "Muhammad with Claude"}`, `links` to every process the flow covers (`[{kind: "process", id}, …]`).
  A process the flow covers later: `link_source` (`sourceId`, `kind: "process"`, `id`).
- Save it: `save_source` with `id`, `version` and the whole `summary`. The summary replaces what is stored: read it,
  change your part, send it all. Show Muhammad each change before saving. HQ refuses a summary longer than 50,000
  characters (`invalid_summary`): keep the case lines short.
- If the flow's title changes in HQ, change the report's title with it.

```
# تدفق: <عنوان التدفق> — الخطوة ٥
التدفق في خريطة وصل: <المعرّف> · العمليات: <أرقامها وأسماؤها>

## المقارنة بالتطبيق
تاريخ المقارنة: YYYY-MM-DD، من الكود: main @ <SHA قصير>
(العلامات وملاحظاتها على المحطات والحقول والتحققات في خريطة وصل.)
ما لا يقوله الكود: إعدادات الشركة وصلاحيات الأدوار على TEST، البيانات، مفاتيح البيئة (APP_…_ENABLED)، وهل طُبّقت
تحديثات قاعدة البيانات الموجودة في main على TEST.
ما وجده محمد حين مرّ بالتدفق مرة على TEST (YYYY-MM-DD): أين توقف، أين خرج من وصل (Excel، واتساب، ورق)، وأين اختلف
TEST عن قراءة الكود.

## حالات الاختبار
| # | الحالة (من الواقع) | العملية | المصدر / الخطوة | المحطة (رقمها واسمها) | ما يُفعل على TEST | النتيجة المتوقعة حسب التدفق | النتيجة | التاريخ | ملاحظة |
النتيجة: نجحت / فشلت (تذكرة #) / نجحت بالتفاف (= فشلت)

## الحالة لكل عملية
آخر تغيير، بأي دليل، وبقرار من.
```

## A good test case

- Comes from the real world: an exception, a decision answer or a rule on the map, with its source (an interview,
  a field file). Not invented edge cases.
- Names the process it tests and the station where it happens, by number and title (numbers move when stations are
  reordered): a process's status depends only on its own cases.
- Is concrete: real-looking names, amounts and dates the TEST company can hold («مستأجر دفع نصف الإيجار ثم توقف
  شهرين»).
- States what the refined flow says should happen, not what the app happens to do.
- Is run by Muhammad on TEST from start to end. A result reached only by leaving Wassel (Excel, WhatsApp, paper),
  by a manual database fix, or by someone else's help that a real office would not have, is a **workaround**: it
  fails the case.

For a process the flow covers fully or mainly, its 5 to 10 cases should together cover every `decide` box's answers,
the money and approval rules, and the exceptions the operators mentioned most. For a process the flow covers only in
part, the cases cover just the steps, answers and exceptions this flow's stations hold, however few; its other cases
come from the flows that cover the rest. An open question of the flow that a case runs into is a finding: the case
cannot pass until the question is answered.
