# The flow: what it holds, and how it is kept in HQ

## What a flow holds

- its title, in office words, and the workspace;
- the processes it covers (from the stations' steps), and whether a real operator confirmed each;
- its starts (one or more, each with what it brings) and its ends;
- what it hands over, to which flow or process, and when;
- the records it creates or changes, their states in order, the states of their items, and which states time changes
  (with the rule);
- the roles (from the stations);
- the settings it needs from the company;
- its open questions, numbered, each with who can answer and the answer once there is one;
- its coverage table;
- its stage, and when it was agreed and by whom.

## What a station holds

- number and short name;
- executor: «مستخدم النظام» / «النظام» / «طرف خارجي»;
- for a system user: the role, and where (on the phone at the property, at the office desk); for the system: when it
  runs; for an external party: who, how they are reached, and what comes back;
- for a system or external-party station, what happens: what Wassel does by itself, or what the other party does;
- the steps it covers, each with its process number, full or partial (and which part);
- reads from: records, earlier stations, other flows;
- fields: name, required / conditional (the condition) / optional, where the value comes from (filled by Wassel,
  picked from a list, attached or captured, typed), and why (a step, rule or exception in any process, or a report
  and who reads it);
- screen idea: a few words or a small sketch;
- checks, each marked with its source on the map or «اقتراح بلا مصدر»;
- then: the new state, who is told, the next station;
- open questions (their numbers in the flow's list).

## How it is kept in HQ

HQ has no flow tools yet, so each flow is one `report` source, written by Muhammad with Claude:
- **Find it first:** `list_sources` with `kind: "report"`, `workspace` and `search` «تدفق:», keeping only the reports
  whose title starts with «تدفق:» (the search also finds reports that merely mention a flow), then `get_source`.
  Update it rather than making a second one: `save_source` with `id`, `version` and the whole `summary` (it replaces
  what is stored).
- **Create it:** `save_source` with `kind: "report"`, `title` «تدفق: <title>», `details: {author: "Muhammad with
  Claude"}`, and `links` to every process it covers (`[{kind: "process", id: "<process id>"}, …]`), so it shows among
  each process's sources and `list_sources` finds it for the workspace. A process added to the flow later:
  `link_source` (`sourceId`, `kind: "process"`, `id`, `note` «يغطيها التدفق»).
- Show Muhammad each change before saving.
- **Size:** HQ refuses a summary longer than 50,000 characters (`invalid_summary`). Step 5 adds long tables, so when
  the report passes about 40,000 characters, step 5 keeps its sections in a second report «تدفق: <title> — الخطوة ٥»,
  linked to the same processes, and the flow's header says so.

The report has these sections, in this order. Step 4 (wassel-design-flow) writes the title block and the first five
sections (the draft). Step 5 (wassel-improve-process) adds the rest after the draft is ready, may rewrite stations and
fields when it refines the flow, and adds its own questions for an operator to «أسئلة مفتوحة». Whoever saves keeps
every other section exactly as it is.

```
# تدفق: <العنوان>
مساحة العمل: <…> · المرحلة: مسودة / جاهز / مقارنة / تنقيح / بناء واختبار / مكتمل
مسودة من خريطة الأعمال وحدها، دون النظر إلى التطبيق. <بعد الخطوة ٥: «ونُقّح بالمقارنة بالتطبيق في الخطوة ٥ — YYYY-MM-DD»>
<إن نُقلت أقسام الخطوة ٥ إلى تقرير ثانٍ: «أقسام الخطوة ٥ في: تدفق: <العنوان> — الخطوة ٥»>

## رأس التدفق
العمليات التي يغطيها: <رقم واسم كل عملية، وهل أكّدها مشغّل حقيقي>
البدايات: <كل بداية وما تحمله>
النهايات: <…>
يسلّم إلى: <ماذا، لأي تدفق أو عملية، ومتى>
السجلات وحالاتها: <السجل ← الحالات بالترتيب؛ حالات عناصره؛ ما يغيّره الوقت وقاعدته>
الأدوار: <من المحطات>
الإعدادات التي يحتاجها من الشركة: <الإعداد — المحطة التي تستخدمه>

## المحطات
### <رقم>. <الاسم>
المنفّذ: مستخدم النظام — <الدور> · <أين>  |  النظام — متى: <…>  |  طرف خارجي — <من، وكيف يصله>
ماذا يحدث: <للنظام أو الطرف الخارجي: ما يفعله وصل وحده، أو ما يفعله الطرف>
يغطي: <العملية · الخطوة> (كاملة / جزئياً: <أي جزء>)
يقرأ من: <…>
| الحقل | مطلوب؟ | من أين | لماذا |
| <…> | مطلوب / بشرط: <…> / اختياري | يملؤه وصل من <…> / يُختار من <…> / يُرفع أو يُلتقط / يُكتب | <العملية · الخطوة أو القاعدة، أو التقرير ومن يقرؤه> |
فكرة الشاشة: <…>
التحقق: <…> (<المصدر> أو «اقتراح بلا مصدر»)
بعدها: <الحالة الجديدة، من يُبلَّغ، المحطة التالية>
أسئلة: <أرقامها>

## التغطية
| العملية | الخطوة أو القرار أو القاعدة في الخريطة | المحطة (كاملة / جزئياً)، أو «بلا محطة — سؤال N»، أو «مؤجلة في الخريطة» |

## أسئلة مفتوحة
<رقم>. <السؤال> — لمن: محمد / مشغّل — <«من خارج الخريطة» أو «من الخطوة ٥» إن كان> — الجواب: مفتوح / <الجواب ومصدره أو «قرار محمد — التاريخ»>

## الاتفاق
جاهز: YYYY-MM-DD، وافق: محمد — أو «مسودة»

## الخطوة ٥ — المقارنة بالتطبيق        (تكتبه wassel-improve-process)
## الخطوة ٥ — التنقيح                 (تكتبه wassel-improve-process)
## الخطوة ٥ — التذاكر                 (تكتبه wassel-improve-process)
## الخطوة ٥ — حالات الاختبار والحالة    (تكتبه wassel-improve-process)
```

A sketch is kept as words in the report («شاشة جوال واحدة: صور، ملاحظة، ثلاثة عدادات، زر «إنهاء المعاينة»»). If
Muhammad wants a drawing, make it a standalone HTML page in the chat; the report keeps the words.
