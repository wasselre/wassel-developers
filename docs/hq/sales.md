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
  company, and its status: تنتظر التعاقد (pending), مستحقة (due, once the company signs), مدفوعة (paid, with the day),
  ملغاة (cancelled). A paid referral cannot be deleted.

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
  في المسار with this week's meetings as its hint, هادئة, تعاقدنا), one filter row (search, «بلا خطوة تالية», «من وسيط»,
  and stage, city, owner, verification and source in «المزيد من التصفية»), a table on a computer and cards on a phone,
  late rows first, 50 rows then «عرض المزيد». The filter state lives in the address. «إضافة شركة» opens a window of six
  boxes at most (name, city, phone, website, source, referring broker) and then the new company.
- **Brokers** (`#/sales?view=brokers`, only with `hq.sales.brokers.view`): boxes for commissions due, paid and stopped
  brokers; «إضافة وسيط».
- **Company** (`#/sales/<id>`): «تسجيل تواصل» is the main button. The stage card holds the stage bar and «تغيير
  المرحلة» («لم تتم» asks for the reason). Main column: next step, then the contacts log. Side column: details edited in
  place, people, «الإحالة والعمولة» (only with `hq.sales.brokers.view`), stage history, and the research facts.
  Stage changes, deleting a person and deleting a referral can be undone from the bar that follows.
- **Broker** (`#/sales-broker/<id>`): the companies referred with each commission's status, «سجّل الدفع» for a due one
  (asks the day, can be undone), and contact and terms edited in place; stopping or switching a broker back on is in
  the page's menu.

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

It gives refs C-0001, … in file order, maps the Arabic verification labels to their codes, removes invisible direction
marks, keeps the research note in «about» (the import has no note column), and shortens any value past the import's
field limit (saying which). Someone with the service role then runs the line against the control database
(`control_private.hq_sales_import`). A second run updates the research columns of the same refs and keeps each
company's stage, owner, people, contacts and referrals.
