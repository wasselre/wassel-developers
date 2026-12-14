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
| `hq.sales.view` | see the companies, their people, contacts, stage history, location, value and files; open and play files |
| `hq.sales.manage` | add and edit companies, log contacts (with a voice note), change stages, add and edit people, set the location and value, add and delete files, start a transcription |
| `hq.sales.brokers.view` | also see the brokers, the referral card and each commission |
| `hq.sales.brokers.manage` | add and edit brokers and referrals, and record a commission paid |

The database decides every call (`control_private.hq_guard`, second factor required); the screens only hide what it
would refuse. Without `hq.sales.brokers.view` the list returns no broker names and a company returns no referrals.

## Screens

- **Sales list** (`#/sales`): the companies (title with the total), four boxes that are the filters (تحتاج متابعة,
  قيد المتابعة with this week's meetings as its hint, انقطع التواصل, تعاقدنا), one filter row (search, «بلا خطوة تالية», «من وسيط»,
  and stage, region, city, district, owner, verification and source in «المزيد من التصفية»; the city filter joins a city picked
  from the geography with the research file's city text of the same Arabic name; choosing a region or city clears the levels
  below it), a table on a computer and cards on a phone,
  late rows first, 50 rows then «عرض المزيد». A computer row is one line: the next step cut with «…» and its day (with
  the lateness) in its own column, then the district (or the city), the owner, the last contact, the broker and the
  expected deal value (sortable). A phone card is the name, the stage and the step with its day. The filter state lives
  in the address. «إضافة شركة» opens a window of six boxes at most (name, city, phone, website, source, referring
  broker; the city is a searchable picker of the geography's cities with their region once the geography is loaded,
  and a text box before that) and then the new company; while the name is typed it lists companies already in the list with that name
  («موجودة: افتحها»).
- **Brokers** (`#/sales?view=brokers`, only with `hq.sales.brokers.view`): boxes for commissions due (a count; its hint
  says how much is fixed money and how many are percentages, since a percentage has no amount until the subscription is
  known), the amount paid, and stopped brokers; «إضافة وسيط».
- Both broker pickers (the referral window and «أحالها وسيط» when adding a company) end with «إضافة وسيط» for
  `hq.sales.brokers.manage`: a small window (name, person or company, terms) saves the broker, selects it and returns
  to the same form with what was typed.
- **Company** (`#/sales/<id>`): «تسجيل تواصل» is the main button. The stage card holds the stage bar and «تغيير
  المرحلة» («لم تتم» asks for the reason). Main column: next step, then the contacts log. Side column: details edited in
  place, «الموقع», «القيمة», «الملفات», people, «الإحالة والعمولة» (only with `hq.sales.brokers.view`), stage history
  (the latest five, then «عرض الكل»), and the research facts. The boxes are the time in the current stage, the last contact and the contacts logged.
  Stage changes, deleting a person and deleting a referral can be undone from the bar that follows. A paid referral
  offers only «إلغاء الدفع».
- **Broker** (`#/sales-broker/<id>`): the companies referred with each commission's status, «تسجيل الدفع» for a due
  one (asks the amount in riyals, filled in for a fixed amount and empty for a percentage, and the day; can be undone),
  «إلغاء الدفع» for a paid one, and contact and terms edited in place; stopping or switching a broker back on is in the
  page's menu.

Each save to a referral or a broker sends every field: the database's save replaces the whole row, so a field left
out would fall back to its default (the referral day to today, the commission to the broker's terms).

## Location, value, files and voice notes (owner, 14 Dec 2026)

- **«الموقع»**: country → region → city → district, each a standard picker (searchable past seven choices), each
  narrowed by the one above it. Saving sends the four together: the database takes the deepest one given, fills in the
  levels above it, and refuses a level that does not match (`invalid_request`, detail `districtId`/`cityId`/`regionId`).
  The office's exact point comes from a pasted Google Maps link (read in the browser by `readMapsPoint` in
  `src/lib/urlUtils.ts`: the place pin, then the viewport, then `q`/`query`/`ll`), from «استخدام موقعي الحالي» (the
  browser's location, for a walk-in), or typed as latitude and longitude. A short `maps.app.goo.gl` link hides its
  point behind a redirect the browser cannot follow: the card says so and asks for the full link or the coordinates.
  The database keeps the pair whole or empty (detail `office`) and within range. «فتح في خرائط Google» is a plain link
  to `https://www.google.com/maps?q=<lat>,<lng>` (no map service, no key); «نسخ الإحداثيات» copies them. A company that
  only has the research file's city text shows it as such.
- **«القيمة»**: «القيمة التقديرية لمشاريعهم» and «قيمة الصفقة المتوقعة لوصل (سنويًا)», in riyals with the shared money
  format, both optional, never below zero.
- **«الملفات»**: documents, pictures and audio up to 50 MB (`FileAdder`), five shown then «عرض الكل», each opened through
  a ten-minute signed link from the `hq-sales` function. Deleting a file can be undone: the file leaves the list at once
  and is let go only when the undo time has passed (or when the page is left).
- **Voice notes**: the log-contact window has «تسجيل صوتي» under «ماذا حدث؟» (at most ten minutes, with a clock; after
  recording: play, «إعادة التسجيل», «حذف التسجيل»). What happened can be written, recorded, or both; one of them is
  required. On save the recording is stored, the contact and its note are saved together (`hq_sales_activity_add` with
  `voice`), and transcription starts. The log shows «استماع» (the player loads on demand), «جارٍ تحويل الصوت إلى نص…»
  while waiting (the page asks every 15 seconds), the text when it is ready with «نسخ إلى «ماذا حدث»», and on failure
  what to do («أعد المحاولة», or listen and write it). The contact window has no «إرفاق ملف»: files belong to the
  company's «الملفات» card.

### How it is built

- Control migration `20261215100000_hq_sales_files_location.sql` (additive): `hq_geo_countries/regions/cities/districts`
  (names, parents, district centres and each city's centre; no shapes; empty until loaded), the prospect columns
  (`country_id`, `region_id`, `city_id`, `district_id`, `office_lat`, `office_lng`, `office_maps_url`,
  `projects_value_sar`, `deal_value_sar`; the free-text `city` stays), `hq_sales_files` and `hq_sales_upload_slots`,
  the private `hq-sales` bucket (50 MB; documents, pictures, audio) with its storage policies
  (`public.hq_sales_storage_ok`: read with `hq.sales.view` when the object is a company file, upload with
  `hq.sales.manage` only into the operator's own slot reserved within the hour, delete only of an own upload no file
  uses; second factor as elsewhere). New functions: `hq_sales_geo`, `hq_sales_file_reserve/register/get/delete`,
  `hq_sales_transcript_begin/job`, `hq_sales_activity_outcome` (only for a contact with a voice note), and
  `hq_sales_transcript_result` for the service role only. `hq_sales_list`, `hq_sales_prospect`,
  `hq_sales_prospect_save` and `hq_sales_activity_add` are replaced with the same signatures and every earlier rule.
  Audits carry numbers, kinds and the keys sent, never a name, a place, a value, a file name or a transcript.
- Function `control/supabase/functions/hq-sales` (`/file-url`, `/file-delete`, `/transcribe`), called by HQ with the
  operator's session; every call runs in the database as that operator. Transcription is fal's wizper through the
  queue (`control/supabase/functions/_shared/wizper.mjs`, the same rules as the development space: detected language
  first, Arabic forced when the answer is empty or neither Arabic nor English). Without `FAL_KEY` it answers 503
  `transcription_not_set_up` and HQ says transcription is not set up yet.
- Geography: `control/scripts/load-geography.mjs` writes idempotent upsert SQL from `data/geography/*.ndjson.gz` and
  never connects (2 countries, 20 regions, 190 cities, 5,129 districts; about 0.9 MB of SQL). A second run changes
  nothing. **Licence:** the names and centres come from the bundle described in `docs/geography.md`: the Saudi National
  Address data reached Wassel through a GPL-2.0 GitHub repository, a software licence whose meaning for data is
  unclear, and OpenStreetMap rows are ODbL (attribution «© OpenStreetMap contributors»). HQ copies names and centres
  only, for internal use, on the owner's decision; if the data is ever shown publicly or a licensor asks, review it as
  that document says.

### Release

1. Migration through the control chain (the usual control release; never the applied `20261214200000` file).
2. Geography: `node control/scripts/load-geography.mjs --out /tmp/hq-geography.sql`, then run that file against
   Control with `node scripts/db.mjs --write --step <release>:geography ... --file /tmp/hq-geography.sql` (its header
   names the target flags; the same way the research file was imported). Until then the pickers are empty and the add-company
   window keeps its city text box.
3. Function: `node scripts/fleet/stack-functions.mjs --out <dir> --control` and the stack's install step, as for hq-dev.
4. `FAL_KEY` on Control's functions (the same fal key as the development space). Without it everything works except
   transcription, which answers 503 `transcription_not_set_up`.

## Sample mode

`npm run control:dev` without a control project (or with `VITE_CONTROL_FAKE=1`) runs the real migration chain on
PGlite; `control/app/src/data/salesFake.ts` seeds 40 sample companies («(مثال)»), five of them late, and three
brokers with referrals in every commission status. It also seeds a small part of the geography (Saudi Arabia, the
Riyadh, Makkah and Eastern regions, Riyadh, Jeddah and Dammam, and four to six districts each, with the bundle's ids)
and gives most companies past the first contact a city, many a district and some an office point and values. Files are
kept in the page's memory; transcription is refused as «not set up», as the real function does without its key.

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
