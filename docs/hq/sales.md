# HQ sales

One place in HQ for the companies Wassel sells to: each company's stage, its next step, every contact with it, its
people, and the brokers who referred it with their commission. Menu item «المبيعات» / Sales, right after Clients.
Migration: `control/supabase/migrations/20261214200000_hq_sales.sql`. App: `control/app/src/pages/hq/sales/`, data
calls in `control/app/src/data/sales.ts`.

## What it is

- **Company** (`hq_sales_prospects`): name, city, verification (`checked`), owner, source, stage, next step and its
  day, notes, and the research columns (data source, Wafi licences, commercial registration, projects, units, project
  types, size, website, phone, email, social accounts, about). `ref` (C-0001, …) is the research file's number.
- **Stage**: `lead` عميل محتمل, `contacted` تواصل أولي, `meeting` اجتماع, `demo` عرض ببياناته, `trial` تجربة,
  `won` تعاقد, `lost` لم تتم. «لم تتم» needs a reason (السعر، لديهم نظام آخر، ليس الوقت المناسب، لا يحتاجون إلى النظام،
  لم يردّوا، ليست شركة تطوير، أخرى); leaving it clears the reason. Every move is kept (`hq_sales_stage_history`).
- **Contacts log** (`hq_sales_activities`): kind (اتصال، واتساب، بريد إلكتروني، اجتماع، عرض ببياناته، زيارة، أخرى), when,
  with whom, what happened, and who logged it. Logging can change the next step in the same save.
- **People** (`hq_sales_contacts`): name, role, mobile, email, and one main person.
- **Broker** (`hq_sales_brokers`): a person or a company, contact, default terms (a percentage of the first-year
  subscription or a fixed amount in riyals), note, and active or stopped. A stopped broker keeps their referrals; only a
  new referral no longer offers them.
- **Referral** (`hq_sales_referrals`): which broker referred which company, the day, the commission terms for this
  company, and its status: تنتظر التعاقد (pending), مستحقة (due), مدفوعة (paid), ملغاة (cancelled).
  - Pending and due are never chosen: a referral is due when its company's stage is «تعاقد», otherwise pending. The save
    accepts only no status (a cancelled one stays cancelled, any other follows the stage), `cancelled`, `active` (reopens
    a cancelled one) and `paid`.
  - Paid needs the day and the amount paid in riyals (`paid_on`, `paid_sar`; also `paid_by`, who recorded it). The table
    refuses a paid row without both, and any other row with either.
  - **Paid is final**: the save and the delete refuse a paid referral (`referral_paid`). The only way back is
    `hq_sales_referral_unpay(id, reason)` with reason `undo` (the undo right after «تسجيل الدفع») or `mistake`
    («إلغاء الدفع» after a confirmation). It returns the referral to its derived status, clears the paid fields and
    records the number, broker, reason and amount.
  - Every referral change is recorded with the status before and after, the commission terms, the amount and the day.
  - A company may have more than one broker; both commissions fall due when it signs (the referral window says so).

HQ works out **late** (the next step's day has passed and the company is still in the pipeline) and **quiet** (in the
middle of the pipeline with no contact for more than 14 days, or never).

## Who may do what

| Key | May |
| --- | --- |
| `hq.sales.view` | see the companies, their people, contacts and stage history |
| `hq.sales.manage` | add and edit companies, log contacts, change stages, add and edit people |
| `hq.sales.brokers.view` | also see the brokers, the referral card and each commission |
| `hq.sales.brokers.manage` | add and edit brokers and referrals, and record a commission paid |

The database decides every call (`control_private.hq_guard`, second factor required); the screens only hide what it
would refuse. Without `hq.sales.brokers.view` the list returns no broker names and a company returns no referrals.

## Screens

- **Sales list** (`#/sales`): the companies (title with the total), four boxes that are the filters (تحتاج متابعة,
  قيد المتابعة with this week's meetings as its hint, انقطع التواصل, تعاقدنا), one filter row (search, «بلا خطوة تالية», «من وسيط»,
  and stage, city, owner, verification and source in «المزيد من التصفية»), a table on a computer and cards on a phone,
  late rows first, 50 rows then «عرض المزيد». A computer row is one line: the next step cut with «…» and its day (with
  the lateness) in its own column. A phone card is the name, the stage and the step with its day. The filter state lives
  in the address. «إضافة شركة» opens a window of six boxes at most (name, city, phone, website, source, referring
  broker) and then the new company; while the name is typed it lists companies already in the list with that name
  («موجودة: افتحها»).
- **Brokers** (`#/sales?view=brokers`, only with `hq.sales.brokers.view`): boxes for commissions due (a count; its hint
  says how much is fixed money and how many are percentages, since a percentage has no amount until the subscription is
  known), the amount paid, and stopped brokers; «إضافة وسيط».
- Both broker pickers (the referral window and «أحالها وسيط» when adding a company) end with «إضافة وسيط» for
  `hq.sales.brokers.manage`: a small window (name, person or company, terms) saves the broker, selects it and returns
  to the same form with what was typed.
- **Company** (`#/sales/<id>`): «تسجيل تواصل» is the main button. The stage card holds the stage bar and «تغيير
  المرحلة» («لم تتم» asks for the reason). Main column: next step, then the contacts log. Side column: details edited in
  place, people, «الإحالة والعمولة» (only with `hq.sales.brokers.view`), stage history (the latest five, then «عرض
  الكل»), and the research facts. The boxes are the time in the current stage, the last contact and the contacts logged.
  Stage changes, deleting a person and deleting a referral can be undone from the bar that follows. A paid referral
  offers only «إلغاء الدفع».
- **Broker** (`#/sales-broker/<id>`): the companies referred with each commission's status, «تسجيل الدفع» for a due
  one (asks the amount in riyals, filled in for a fixed amount and empty for a percentage, and the day; can be undone),
  «إلغاء الدفع» for a paid one, and contact and terms edited in place; stopping or switching a broker back on is in the
  page's menu.

Each save to a referral or a broker sends every field: the database's save replaces the whole row, so a field left
out would fall back to its default (the referral day to today, the commission to the broker's terms).

## Sample mode

`npm run control:dev` without a control project (or with `VITE_CONTROL_FAKE=1`) runs the real migration chain on
PGlite; `control/app/src/data/salesFake.ts` seeds 40 sample companies («(مثال)»), five of them late, and three
brokers with referrals in every commission status.

## Importing the research file

`control/scripts/import-prospects.mjs` turns `Business Docs/Sales/Clients CRM/source/companies.json` into one SQL line
and never connects to a database:

```
node control/scripts/import-prospects.mjs "<path>/companies.json" --out /tmp/sales-import.sql
```

Each company is matched by the `"ref"` written in the file itself (C-0001 … C-0912, added once in file order on
2026-12-14), so reordering or inserting rows changes nothing. A row without a ref gets the next number after the highest
in the file, and the script says which, so it can be written back. It maps the Arabic verification labels to their
codes, removes invisible direction marks, keeps the research note in «about» (the import has no note column), and
shortens any value past the import's field limit (saying which). Someone with the service role then runs the line
against the control database (`control_private.hq_sales_import`), which returns `{added, updated, skipped}`.

On a ref that already exists:

- If the existing company's name differs from the file's (compared trimmed, in lower case, with runs of spaces made
  one), the row is skipped and its ref listed under `skipped`; nothing of that company changes.
- Otherwise only the columns HQ cannot edit are replaced from the file: cities, data source, Wafi licences, size,
  social accounts and about.
- The columns HQ can edit (name, city, verification, website, phone, email, commercial registration, projects, units,
  project types) keep HQ's value and take the file's only where HQ has none.
- Stage, owner, next step, notes, people, contacts and referrals are never touched.

Proved on PGlite with the real file: the first run added 912, a second run updated 912 with nothing skipped.
