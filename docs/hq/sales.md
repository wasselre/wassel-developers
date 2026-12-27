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
| `hq.sales.visits` («تخطيط زياراتك للشركات») | plan their own visits (today up to 30 days ahead) and see «الزيارات»; recording a visit also needs `hq.sales.manage` (without it «سجّل الزيارة» is greyed with the reason) |
| `hq.sales.visits.all` («عرض خطط زيارات الجميع») | read anyone's plan (no changes to it) |
| `hq.sales.visits.plan_all` («تخطيط زيارات الآخرين») | read and change anyone's plan: add, move and remove their visits (never record them) |
| `hq.sales.followups` («عرض متابعات المبيعات») | open «المتابعات»; recording there and changing a step need `hq.sales.manage` |

Every visit call also needs `hq.sales.view`.

`20261216100000` seeds `hq.sales.visits` to every role that holds `hq.sales.manage` and `hq.sales.visits.all` to
every role that holds `hq.users.manage`, so the release keeps today's sellers able to plan.

`20261227100000` seeds `hq.sales.followups` to everyone who holds `hq.sales.view` (they already see each company's next
step) and `hq.sales.visits.plan_all` to everyone who holds `hq.users.manage`.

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
- **Map** (`#/sales?view=map`, with `hq.sales.view`): see «الخريطة» below. The header's switch is «الشركات | الخريطة |
  الوسطاء» (the last only with `hq.sales.brokers.view`).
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
  browser's location, for a walk-in), or typed as latitude and longitude. A short `maps.app.goo.gl` or `goo.gl/maps`
  link hides its point behind redirects the browser cannot follow: the `hq-sales` function follows them (`/expand-link`:
  only those two short hosts to start, only Google's maps hosts on the way, at most five steps of eight seconds, no
  cookies) and the editor reads the point from the full address; when that fails (sample mode, Google not answering)
  the card asks for the full link or the coordinates.
  The database keeps the pair whole or empty (detail `office`) and within range. «فتح في خرائط Google» is a plain link
  to `https://www.google.com/maps?q=<lat>,<lng>` (no map service, no key); «نسخ الإحداثيات» copies them. A company that
  only has the research file's city text shows it as «المدينة كما وردت في ملف البحث: …» (and only there: «التفاصيل»
  no longer repeats it), and its editor starts with the region and city that text reads as
  (`location.suggested`, from `control_private.hq_sales_text_place`). The pickers' empty choices read «بلا منطقة»,
  «بلا مدينة», «بلا حي». On a phone, a card being edited puts its Save and Cancel in the bottom bar instead of the
  page's own buttons.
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
  what to do («أعد المحاولة», or listen and write it). Someone who only views sees «بانتظار التحويل إلى نص.» (no time
  promised: only those who manage ask the transcriber). A submission that never reached the transcriber is marked
  failed at once; one asked more than five minutes ago with no job is marked failed when next checked. The contact
  window has no «إرفاق ملف»: files belong to the company's «الملفات» card.
- **«كتابة ما حدث» / «تعديل ما حدث»** on a logged contact (`hq.sales.manage`), where `hq_sales_activity_outcome` allows
  it: a contact with no text yet, or one with a voice note (kept or deleted). A contact logged in words keeps its words.
- **«حذف التسجيل»** on a contact's voice note (`hq.sales.manage`): the note leaves the contact at once with «تراجع»; after
  the undo time the function deletes the file and its stored copy (`/file-delete`), and the contact keeps
  «حُذف التسجيل الصوتي.» (`hq_sales_activities.voice_removed_at`).
- Amounts: HQ's page now loads the app's own Tajawal (`Wassel Tajawal`, `control/app/index.html`) as the company app
  does (`src/brand.css`), so «ر.س» beside an amount and in labels shows as the official riyal symbol (B6.2).

## الخريطة (the sales map, owner, 15 Dec 2026)

- The same companies as the list: the map sits under the same boxes and filter row (`useListState('sales')`), so a
  filter, a box or a search narrows the map exactly as it narrows the list.
- Each company stands at its office point; else at the centre of its district, drawn as an outlined pin (its card
  says «الموقع تقريبي: مركز الحي»; companies on one district centre stand around it on a small spiral, about 250 m
  apart). Companies known only by their city (a city picked from the geography, or the research file's city text read
  by `control_private.hq_sales_text_place`: the bracketed note dropped, a few spellings mapped, «الشرقية» a region only)
  gather into **one marker at the city centre**, «الرياض · 673 بلا حي أو عنوان», whose card lists them, each opening
  its company. «المواقع الدقيقة وما على مستوى الحي فقط» hides those markers (the counts then add «مخفية في علامات المدن N», so they still add up; city
  markers sit under group badges). A company with none of these counts under
  «بلا موقع»; that chip opens the list of them, and each opens its company.
- The map fits every pin when it opens (once its box has its size), when the box changes size, and when the filter
  changes, until the person moves it. «موقعي» brings the map to the person's own place with a «أنت هنا» dot.
- Above the map on a computer: «الكل · على الخريطة (منها … بموقع تقريبي) · بلا موقع», the colour key, the switch and
  «موقعي»; the map fills the rest of the window. On a phone the boxes are left out, the map takes the screen between
  the top and bottom bars, and a chip on it («على الخريطة … · بلا موقع …») opens a sheet with the counts, the «بلا موقع»
  list, the colour key and the switch. The phone opens scrolled to the map, and its search and filters open from
  «بحث وتصفية» on the map instead of standing above it. Pins are coloured by stage
  in Wassel's colours (عميل محتمل; تواصل أولي and اجتماع; عرض ببياناته and تجربة; تعاقد; لم تتم); a gathered pin keeps
  its colour when its companies share one, and is plain white when they differ.
- The map is `src/components/map/PlacesMap.tsx` (docs/places-map.md): named pins that gather as «الاسم +N», numbered
  pins past 80 that zoom in when pressed, the card above the pin (a sheet at the bottom on a phone), zoom and full screen.
  Its card: name, stage, district and city, owner, next step, expected deal value, and «فتح الشركة». Coming back from a
  company opened from the map returns to the map with that company's card open. «عرض على الخريطة» in a company's
  «الموقع» card opens the map on it (`#/sales?view=map&focus=<id>`).
- On a phone the map is the full width, with no «إضافة شركة» bar over it. HQ draws no district names (it has no
  district shapes); `PlacesMap` now takes them as an optional `districtNames` and loads the company app's only when a
  map asks for a city's names.
- Streets: Esri with HQ's key, else Google, as in the company app. A build with neither key says «الخريطة غير متاحة»
  and that the list works as usual (sample mode included; `?map=esri` shows Esri's public style on a developer's own
  machine only).

### How it is built

- Control migration `20261215100000_hq_sales_files_location.sql` (additive): `hq_geo_countries/regions/cities/districts`
  (names, parents, district centres and each city's centre; no shapes; empty until loaded), the prospect columns
  (`country_id`, `region_id`, `city_id`, `district_id`, `office_lat`, `office_lng`, `office_maps_url`,
  `projects_value_sar`, `deal_value_sar`; the free-text `city` stays), `hq_sales_files` and `hq_sales_upload_slots`,
  the private `hq-sales` bucket (50 MB; documents, pictures, audio) with its storage policies
  (`control_private.hq_sales_storage_ok`, which `authenticated` may execute: a policy keeps the function by its id, so
  the operator needs no use of the schema; read with `hq.sales.view` when the object is a company file, upload with
  `hq.sales.manage` only into the operator's own slot reserved within the hour, delete only of an own upload no file
  uses; second factor as elsewhere). New functions: `hq_sales_geo`, `hq_sales_file_reserve/register/get/delete`,
  `hq_sales_transcript_begin/job`, `hq_sales_activity_outcome` (a contact with no text yet or with a voice note, kept
  or deleted), and, for the service role only, `hq_sales_transcript_result` and `control_private.hq_sales_backfill_places`. `hq_sales_list`, `hq_sales_prospect`,
  `hq_sales_prospect_save` and `hq_sales_activity_add` are replaced with the same signatures and every earlier rule.
  Audits carry numbers, kinds and the keys sent, never a name, a place, a value, a file name or a transcript.
- Function `control/supabase/functions/hq-sales` (`/file-url`, `/file-delete`, `/transcribe`, `/expand-link`), called by
  HQ with the operator's session; every call runs in the database as that operator. Transcription is fal's wizper
  through the queue (`control/supabase/functions/_shared/wizper.mjs`; hq-dev keeps its own copy of the same rules for now:
  detected language first, Arabic forced when the answer is empty or neither Arabic nor English).
- **Known follow-up: leftover stored objects.** `/file-delete` lets the database row go first, then removes the stored
  object, trying twice; if storage still refuses, it logs «a deleted file's stored object could not be removed» with the
  file's id (never its path or name) and the object stays in the private bucket, unreadable through HQ (no file row
  points at it). A periodic sweep of `hq-sales` objects with no `hq_sales_files` row and no open upload slot is the
  follow-up; until then such objects can be listed and removed by hand with the service role. Without `FAL_KEY` it answers 503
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
   window keeps its city text box. The file ends with `SELECT control_private.hq_sales_backfill_places()`, run once the
   cities are in: companies whose four place ids are all empty take the country, region and city their research city
   text reads as (ids already set are never touched; a rerun changes nothing). Its answer is
   `{cities, regionsOnly, unmatched: [{text, count}], uncertain: [{text, count}]}`: a text whose note marks the place as
   a guess («محتمل», «غير مؤكد», «استنتاج», «من الاسم») is never backfilled nor drawn on the map, only listed under
   `uncertain` and suggested in the company's location editor («الشرقية (الخبر) - غير مؤكد» suggests الخبر); the spellings left unmatched (city texts only, no company names)
   are for the owner to map by hand or to add to the alias list in the migration.
3. Function: `node scripts/fleet/stack-functions.mjs --out <dir> --control` and the stack's install step, as for hq-dev.
4. Map keys for the HQ build: `cloudbuild/hq.yaml` takes `_ARCGIS_API_KEY_SECRET` and `_GOOGLE_MAPS_API_KEY_SECRET`
   (Secret Manager versions), reads them like `cloudbuild/app.yaml`, and passes them through `hq.Dockerfile` to
   `scripts/jobs/build-hq.mjs` (`scripts/jobs/hqMapKeys.mjs`; a build on a person's machine names them in
   `HQ_ARCGIS_KEY_SECRET` and `HQ_MAPS_KEY_SECRET`). Neither value is ever printed. Secrets that exist today (15 Dec
   2026): Esri `projects/wassel-ksa-shared/secrets/arcgis-api-key`; Google only the test company's
   `projects/wassel-wd-test/secrets/wd-test-app-vite-google-maps-api-key` (the production app's Google key was not found
   in a project this account can list). **Production HQ leaves `_GOOGLE_MAPS_API_KEY_SECRET` empty** (never the test
   company's key) until a production Google key is chosen; the map then uses Esri alone, and only falls back to
   saying it could not load if Esri does not answer. The HQ build's service account needs secretAccessor on each, and
   **`hq.wassel.re` must be added to the allowed sites (HTTP referrers) of both keys** in the Esri and Google consoles,
   or the map is refused and HQ falls back or says it could not load. HQ sends no Content-Security-Policy and has no
   network guard (`server/hq.ts`, `src/lib/isolation` is the company app's), so nothing else needs opening for Esri's
   two addresses or Google's maps hosts.
5. `FAL_KEY` on Control's functions (the same fal key as the development space; Control's Secret Manager holds
   `wd-control-fal-key`, and whether the functions' environment carries it was not checked). Without it everything works except
   transcription, which answers 503 `transcription_not_set_up`.

## حجم الشركة (company size, owner, 15 Dec 2026)

Every company has a size: صغيرة جدًا، صغيرة، متوسطة، كبيرة، كبيرة جدًا (`hq_sales_prospects.size`, `size_from`).

- **From the file**: the research file's `size_class` text, read without diacritics or tatweel.
- **Estimate** (`size_from = 'estimate'`), when the file gives none: from the number of projects only — 1–2 very
  small, 3–5 small, 6–9 medium, 10–14 large, 15 or more very large. Wafi licence counts were tried and dropped: very
  large companies also hold one or two. The page shows «(تقدير)» beside an estimated size.
- **A person's choice** (`size_from = 'person'`, the company's details editor) is kept: neither a re-import nor a
  change in projects overwrites it. Clearing it (saving no size) sets `size_from` back to empty, so the file's class or
  the estimate takes over again at once.
- The trigger `hq_sales_prospects_size` keeps it current; the migration backfills every row.

Live Control on 15 Dec 2026 (read only): from the file 171 (very small 38, small 57, medium 28, large 16, very large
32); estimated 46 (22, 10, 7, 5, 2); **695 «لم يُقدَّر»**, because the companies with no size class also have no project
count, so the estimate cannot reach them. The list's size filter (in «فلاتر أخرى», shared with the map) has the five
sizes and «لم يُقدَّر», each with its count («لم يُقدَّر (695)»).

## الزيارات والمتابعات: two places (owner, 27 Dec 2026)

«الزيارات» answers "where am I going"; «المتابعات» answers "whom have we met, and what did we promise them". Migration
`20261227100000_hq_sales_followups.sql`.

- **What comes next** («ماذا بعد ذلك؟») is asked when a contact is recorded, and saved with it (`next` in
  `hq_sales_activity_add`), or changed on its own (`hq_sales_next_save`):
  - **زيارة**: a day and who visits. It goes straight into that person's plan for the day; a visit of theirs to the
    company already planned for another coming day moves to it.
  - **متابعة**: what is to be done, a day, and who does it (anyone who works on the companies). It shows in «المتابعات»,
    under that person.
  - **لا شيء**: finished. The company leaves both places and stays, open, in the companies list, until a new visit asks
    again. It leaves the caller's plan, and everyone's when the caller may plan for others. A visit that ends the company
    asks nothing.
  - A visit's result chooses the likely answer (مهتمة → متابعة, تحتاج زيارة أخرى → زيارة). Recording from «المتابعات» always asks;
    elsewhere a follow-up already set stays as it is unless it is late or the person changes it.
- **The step's kind and person** are `hq_sales_prospects.next_step_kind` (`follow | visit`) and `next_step_by`; a trigger
  fills them for any older way of writing a step. The migration filled today's steps: a visit when the text is «زُرها مرة
  أخرى», and the person who last contacted the company, else its owner.
- **«المتابعات»** (`/sales?view=followups`, `hq_sales_followups`): the company, its day, what is to be done and the last
  contact with what happened. Oldest day first, then those without a day, then companies visited where nobody said what
  comes next.
  The boxes (متأخرة, اليوم, بقية الأسبوع, لاحقًا أو بلا موعد) count and filter; it opens on the caller's own, with a choice
  of a colleague's or everyone's. One held by nobody shows to all. «سجّل ما حدث» opens the contact window; the pencil
  changes the step.
- **A planned visit is not in «المتابعات»**. It comes back there when it is taken out of the plan, or when its day passed
  more than a week ago (until then «لم تتم زيارتها» shows it). Moving the visit moves the step's day with it; changing
  the step to something else takes that visit off the plan (one planned separately stays).
- **A company that ends** («لم تتم») leaves everyone's plan at once, and none is planned until it is open again; a visit
  that found it interested or worth another visit opens it («تواصل أولي»).
- **The week**: «الزيارات» shows Sunday to Saturday with each day's visits, and steps a week at a time. «أضف شركات»
  adds to the day shown (not visited first, the largest first, or by search).
- **Planning for others**: with `hq.sales.visits.plan_all`, pick the person and add, move or remove their visits, or
  select companies in the list and choose «يوم آخر أو زميل». Only the person records their own visits. Each
  change to someone else's plan is in HQ's record (`sales_visit_changed`, `sales_visits_planned`) with whose plan it is.
- **The visit card** says who the company is before the door (`20261227200000_hq_sales_visit_card.sql`): its stage, the last
  contact, the value and size of its projects, up to three of its people and its own number to call, directions and its
  website. With nobody known yet, «إضافة شخص» adds one there. It shows only what `hq.sales.view` already opens on the
  company's page; adding needs `hq.sales.manage`.
- **On a phone** the tabs are الشركات، الزيارات، المتابعات, with the map and brokers under the ⋯ button.

Release order: the migration first, then the HQ build (the build before it keeps working on the new database).

## The visit plan (owner, 15 Dec 2026)

A seller's own list of companies to visit on a day (`hq_sales_visits`: one row per person, day and company, with its
order and `planned | visited | dropped`).

- **Adding**: the map card's «أضفها إلى زيارات اليوم» / «للغد» (once planned it says so, with «أزلها من الخطة»; once
  visited today it still offers «للغد»), or select several rows in the list and use the bar's two actions. Planned
  companies carry a calendar mark beside their name and a copper check on their pin (read aloud as «…، في الخطة»);
  adding is undone from the notice; adding ones already there says so, with nothing to undo.
- **The view** (`/sales?view=visits`, shown with any of the three visit keys): the week, a day at a time; each company with its place, stage and next
  step, «سجّل الزيارة» across the card and under it «الاتجاهات» (Google directions to the office, else to the
  district or city centre; the place line says when it is approximate) and «اتصال» (the company's phone, else a
  contact's). Recording opens the company's contact window as a visit; saving it (`hq_sales_activity_add` with
  `visitId`, only for a visit planned for today or an earlier day) marks the visit done with its outcome in one
  transaction. «رتّب حسب موقعي» orders the remaining ones nearest first from where the person is (the browser asks);
  otherwise the plan's order. «افتح المسار كاملًا» opens the remaining stops in Google Maps, split into links of ten
  stops (each later link starts at the previous one's last stop). Companies with no place, or known only by their
  city's centre, are left out of the route and put last when sorting, and the view says how many.
- **Moving** to today, tomorrow or another day (the card's menu) keeps the visit's row, so «تراجع» moves the same row back;
  when the other day already has the company, the moved row goes and «تراجع» plans it again.
- **لم تتم زيارتها**: on today, what was planned in the past seven days and neither visited nor planned again today;
  «سجّل الزيارة» (it was visited after all), «انقلها لليوم» or «أزلها من القائمة», the last two undoable.
- **Others' plans**: with `hq.sales.visits.all` a picker lists the people with a plan within a week either side; their
  plan is read only (unless they may plan for others) and its wording does not speak for them («تمت 0 من 4 زيارات»).

Calls: `hq_sales_visits(p_day, p_user)`, `hq_sales_visit_add(p_day, p_prospects, p_user)`, `hq_sales_visit_remove(p_id)`,
`hq_sales_visit_move(p_id, p_day)`, `hq_sales_visit_drop(p_id, p_undo)`; `hq_sales_list` returns the caller's
`myVisits` for today and tomorrow. Release order: first the migration `20261216100000_hq_sales_visits_size.sql`
through the control chain, then the HQ build through the push to `main` (the new screens call the new functions and
read `size`, so the build must not go live before the migration).

## نتيجة الزيارة (what came of a visit, owner, 17 Dec 2026)

After the first two days of visits: a visit changed nothing about the company, the plan kept a visit recorded from the
company page as «لم تتم زيارتها», the map could not tell visited companies apart, adding a company to the plan zoomed
the map out, and the voice notes stayed without text.

- **The result** (`hq_sales_activities.visit_result`, migration `20261217100000_hq_sales_visit_result.sql`): a visit
  says «كيف كانت الزيارة؟» — مهتمة / تحتاج زيارة أخرى / غير مهتمة / لا تناسبنا — and cannot be saved without it in
  HQ (the database accepts a visit without one, for older callers, and refuses a result on anything but a visit).
  `hq_sales_activity_add` moves the stage in the same transaction, recorded in the stage history as the person's:
  interested → «تواصل أولي» from «عميل محتمل» or «لم تتم» (never back from a later stage); not interested or not a
  fit → «لم تتم», with the reason the person picks in the same window (not interested starts on «لا يحتاجون إلى
  النظام»; not a fit has no likely reason, so it must be chosen; the database's default without one is no need /
  other), and the company's next step is cleared (the window hides it); another visit → no change (what comes next: above). A signed company
  never moves. Only the newest visit moves the stage: one dated before the company's last recorded visit keeps its
  result and moves nothing. The window says where the company goes, or that it stays, from its own stage, by the same
  rule (`visitStageMove`, `control/app/src/data/sales.ts`), and the saved message names the new stage.
- **The plan completes itself**: a visit recorded anywhere (not only from «سجّل الزيارة») marks the person's own
  latest planned visit to that company on the visit's day or in the week before it as visited. A later day (tomorrow,
  or today for a visit dated last month) is left alone, and so is anyone else's plan: a manager recording a
  salesperson's visit does not complete the salesperson's plan.
- **The window, simplest first**: the result, then the voice note (its text comes by itself), then «أو اكتب ما حدث»,
  then when and with whom, then the next step. A visit's button says «حفظ الزيارة».
- **Voice notes become text by themselves**: after sending a note, the `hq-sales` function keeps checking it every four
  seconds for up to about three minutes (`EdgeRuntime.waitUntil`), so the text is saved whether or not anyone opens
  the company page; the page's own check still finishes a slower one. `FAL_KEY` is set on Control's functions since
  17 Dec 2026 (`wassel/functions.secrets.env` on the stack, from Secret Manager `wd-control-fal-key`).
- **Visited companies**: `hq_sales_list` gives each company `lastVisitAt`, `lastVisitResult` and `visits`. Since
  21 Dec (owner: he could not find how to see visited companies among the 900) the list's boxes are «لم نزرها»,
  «زرناها», «مهتمة» (the last visit found it interested and it is still open, or it is at اجتماع, عرض or تجربة; with
  this week's meetings under it) and «تحتاج متابعة», each with its count; a box filters the list and the map. They
  replace «قيد المتابعة» (nearly every company) and «تعاقدنا» (the stage filter, which shows each stage's count, «تعاقد (4)»); «انقطع التواصل» is a chip; on a phone's map the boxes open with the filters from «بحث وتصفية»; an older link's visit chip is ignored; the table has an «آخر زيارة» column (when,
  and how it went), and a phone card says the last visit; a visited pin carries a dark ring (legend «زرناها من قبل», read aloud
  as «…، زرناها من قبل») and its card says the last visit.
- **The map keeps its view** when only a mark changes (a company planned or visited): it fits the pins again only
  when the places themselves change (a filter or a search), and it moves to a focused company once, not on every
  reload.

Release order: the migration through the control chain first, then the HQ build, then the `hq-sales` function on
Control's stack (`node scripts/fleet/stack-functions.mjs --out <new dir> --control --stack-main <the stack's current
functions/main>`, then the stack's install step: the folder swapped in for the stack's functions folder, the old one
kept aside, and the functions container recreated; docs/cloud-run.md, Edge Functions). The earlier database function ignores `visitResult`, so a build
that went first would only lose the result and the stage move until the migration lands.

## Sample mode

`npm run control:dev` without a control project (or with `VITE_CONTROL_FAKE=1`) runs the real migration chain on
PGlite; `control/app/src/data/salesFake.ts` seeds 40 sample companies («(مثال)»), five of them late, and three
brokers with referrals in every commission status. It also seeds a small part of the geography (Saudi Arabia, the
Riyadh, Makkah and Eastern regions, Riyadh, Jeddah and Dammam, and four to six districts each, with the bundle's ids)
and gives most companies past the first contact a city, many a district and some an office point and values; three
leads are in cities outside that sample, so the map shows exact, approximate and missing places. Files are
kept in the page's memory; sizes come from the file for every third company and from the estimate for others; the
owner has four visits today, two tomorrow and a company not reached yesterday, the colleague two today; transcription is refused as «not set up», as the real function does without its key.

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
