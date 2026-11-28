# The improvement report (one per process)

Everything step 4 produces for one process, apart from the tickets, lives in one `report` source in HQ, linked to
that process. People open it from the process's sources on the board; the next session reads it with `get_source`.

- Find it first: `list_sources` with `kind: "report"` and `search` «تحسين: <process title>». Update it (`save_source`
  with `id` and `version`, the whole summary) rather than making a second one.
- Create it: `save_source` with `kind: "report"`, `title` «تحسين: <process title>», `details: {author: "Muhammad with
  Claude"}`, `links: [{kind: "process", id: "<process id>"}]`.
- `summary` replaces what is there: read it, change your part, send it all. Show Muhammad each change before saving.

## Its sections (markdown; Arabic or the user's language)

```
## 4a — كيف تعمل اليوم في التطبيق
تاريخ الشرح: YYYY-MM-DD
لكل خطوة من الخريطة: الشاشة/الشاشات المرتبطة، ماذا يفعل الشخص فيها، أو «لا شاشة».
ما وجده محمد حين مرّ بها مرة على TEST (YYYY-MM-DD): أين توقف، أين خرج من وصل (Excel، واتساب، ورق).

## 4b — التدفق المتفق عليه
تاريخ الاتفاق: YYYY-MM-DD، وافق: محمد
خطوات مرقمة: من يفعل ماذا وعلى أي شاشة (موجودة أو جديدة).
لكل قرار وقاعدة واستثناء في الخريطة: أين مكانه في التدفق.
ما تُرك عمدًا، ولماذا، وبقرار من.

## 4c — الفجوة
| الفرق بين اليوم والمتفق عليه | التذكرة (#رقم) | الخطوة |

## 4d — حالات الاختبار
| # | الحالة (من الواقع) | المصدر / الخطوة | ما يُفعل على TEST | النتيجة المتوقعة حسب 4b | النتيجة | التاريخ | ملاحظة |
النتيجة: نجحت / فشلت (تذكرة #) / نجحت بالتفاف (= فشلت)

## الحالة
آخر تغيير للحالة، بأي دليل، وبقرار من.
```

## A good test case

- Comes from the real world: an exception, a decision branch or a rule on the map, with its source (an interview,
  a field file). Not invented edge cases.
- Is concrete: real-looking names, amounts and dates the TEST company can hold («مستأجر دفع نصف الإيجار ثم توقف
  شهرين»).
- States what the agreed flow (4b) says should happen, not what the app happens to do.
- Is run by Muhammad on TEST from start to end. A result reached only by leaving Wassel (Excel, WhatsApp, paper),
  by a manual database fix, or by someone else's help that a real office would not have, is a **workaround**: it
  fails the case.

Together the 5 to 10 cases should cover every `decide` box's answers, the money and approval rules, and the
exceptions the operators mentioned most.
