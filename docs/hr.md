# HR

The HR workspace (`/hr`), built from the workspace build plan
(https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "HR"; owner, 2026-11-09). HR keeps one record
per employee, approves new jobs and their budget, runs joining, leaving and change checklists, assigns
people to projects with dates, and handles leave and time under the Saudi Labour Law defaults. At the end
of each month it freezes a pay-input pack for the payroll reviewer, who records a receipt; pay itself is
worked out outside the app.

Migrations `supabase/migrations/*_hr_workspace.sql` (keys, roles, tables, leave policy, file rule),
`*_hr_functions.sql` (the checked functions), `*_hr_fixes_r19.sql` (the corrections of review round R19:
the reach once per call, item owners, kept evidence, Today's counts, the cover key) and `*_hr_fixes_r23.sql`
(round R23: nobody decides cover for their own absence; who may be named as cover). Checks: `scripts/test-hr-database.mjs` (PGlite, the real
migrations, synthetic data; run with the unit tests by `scripts/hr-database.test.mjs`) and
`src/lib/hr/hr.test.ts`. Screens: `src/pages/HR`; client, words and refusals: `src/lib/hr`. Local QA on
synthetic data: `/hr-preview.html?role=manager|custodian|line|employee|payroll|access&lang=ar|en&section=…`.

Rulings it follows: HR approves a new job and its budget (ruling 11; Finance has no hiring step). Salary,
bank, ID and health material may be stored in the company's database in Mumbai (ruling 9); it lives apart
from ordinary employee fields and opens only with its own permission. System owners can open HR files, as
everywhere in the app (ruling 6), and the screens say so. An employee record never creates a sign-in:
access is a separate request to Team & Access.

## Sections

One route, `/hr/:section`; each section opens by its own permission (`src/pages/HR/sections.ts`).

| Section | Page | What it holds |
| --- | --- | --- |
| Today (اليوم) | `hr_today` | What waits for the person, counted for the keys they hold |
| People (الموظفون) | `hr_people` | Employee records, salary/bank/ID (own key), papers, periods, leave, history |
| Jobs & joining (الوظائف والانضمام) | `hr_jobs` | Jobs and their budget; joining, leaving and change checklists |
| My HR (شؤوني) | `hr_my` | An employee's own record, balance, leave, time, schedule and given items |
| Availability (التوفر) | `hr_availability` | Who is free when, never why; assignments; cover |
| Time & leave (الوقت والإجازات) | `hr_time_leave` | Approving leave and time; checking leave against the policy |
| Pay inputs (مدخلات الرواتب) | `hr_pay` | Freezing, exporting and receiving monthly packs |
| Access requests (طلبات الدخول) | `hr_access_requests` | Team & Access answers HR's sign-in requests |
| Settings (الإعدادات) | `hr_settings` | The switch, leave year, rest days, holidays, checklist items, leave policy |

## Access

Every key is in `app_permission_catalog` (kind `hr`), with Arabic and English labels, and is checked by
HR's database functions (`app_private.hr_require`, `hr_holds`, `hr_sees`) and in the browser
(`src/lib/hr/pageGrants.ts`, `useHas`). The roles' own keys are seeded once; the owner changes them per
role in HR's Roles settings.

| Key | Scoped | Opens | Seeded to |
| --- | --- | --- | --- |
| `hr.today.view` | yes | Today | Manager, HR custodian (all), Line manager (team), Employee and Payroll reviewer (own) |
| `hr.people.view` | yes | Employee records (own: yourself; team: the people you manage) | Manager, HR custodian (all), Line manager (team), Employee (own) |
| `hr.people.manage` | | Add and edit records, link a sign-in; every record | Manager, HR custodian |
| `hr.people.sensitive` | | Salary, allowances, bank, ID; contracts, ID copies and terms files and summaries; every record | Manager, HR custodian |
| `hr.people.health` | | Health papers; every record, to find them (the People page opens with it) | Manager, HR custodian |
| `hr.jobs.request` | | Propose a job and its budget | Manager, HR custodian, Line manager |
| `hr.jobs.approve` | | Approve a job and its budget (not one you proposed) | Manager, HR custodian |
| `hr.cases.manage` | | Checklists; sends `hr_terms_review` and `hr_access`; records their evidence | Manager, HR custodian |
| `hr.assignments.manage` | | Project assignments with dates | Manager, HR custodian |
| `hr.availability.view` | yes | Availability, without reasons | Manager, HR custodian (all), Line manager (team) |
| `hr.cover.plan` | yes | Decide who covers an absence on a project, from among the people it reaches (R19-B-5); never one's own absence (`own_request`, R23-B-1); Availability's `can_cover` says who may be named (R23-U-2) | Manager, every role holding `hr.assignments.manage` (all), Line manager (team) |
| `hr.leave.request` | | Ask for your own leave | Manager, Line manager, Employee |
| `hr.leave.approve` | yes | Approve leave of the people you manage | Manager (all), Line manager (team) |
| `hr.leave.validate` | | Check leave against the policy, see reasons and papers, enter leave for others, adjust a balance | Manager, HR custodian |
| `hr.leave.policies` | | Edit the leave policy table | Manager |
| `hr.time.record` | | Record your own time, ask for corrections | Manager, Line manager, Employee |
| `hr.time.approve` | yes | Approve time and corrections of the people you manage | Manager (all), Line manager (team) |
| `hr.paypacks.prepare` | | Freeze and export a pack | Manager, HR custodian |
| `hr.paypacks.receive` | | Record a pack's receipt (not one you froze) | Manager, Payroll reviewer |
| `hr.history.view` | | The change history | Manager, HR custodian |
| `hr.settings` | | Settings and the workspace switch | Manager |

The default Member role holds nothing. The workspace page (`hr_workspace`) opens with any of these keys
except `hr.history.view` (the history shows inside People, Jobs and Settings) and `hr.cover.plan` (cover
shows inside Availability), and for Team & Access with Technical's `users.invite`: their sections are Today,
which counts the access requests waiting for them, and Access requests (R19-B-6).

"Team" in HR is the people the reader manages, directly or through others (each record's line manager),
plus the people in the reader's teams of the HR workspace. "Own" is the reader's own employee record (the
one linked to their sign-in).

Handoffs follow each role's scope (owner, D-6). `hr.cases.manage`, the sending and evidence key of
`hr_terms_review` and `hr_access`, is unscoped, so whoever runs checklists holds it at 'all' and sees every HR
handoff; the access request list (`app_hr_access_requests`) lists a request when any of the type's three keys
reaches it, as every other handoff list does. A key without scopes counts as 'all' wherever a role holds it,
whatever its role row stores, in HR's own checks (`hr_scope`) as in the groundwork's.

Acting follows the acting side's own key (`app_private.handoff_side_reaches`), seeing does not: withdrawing a
request takes the sending key (`can_withdraw` on the item), recording outside evidence the evidence key
(`can_record_evidence`), and answering an access request Team & Access's receiving key `users.invite`
(`can.answer`). HR's checklist people see Team & Access's requests but do not answer them.

Lists and counts work out the caller's reach once per call, never per row (R19-B-1, the groundwork's rule):

- `app_private.hr_ctx()` reads every HR key's scope from one read of the caller's roles, with the same rules
  as `hr_scope` (system owners 'all'; a key without scopes counts as 'all'), their own employee ids, and their
  team's (`hr_team_ids`) only when a key is held at 'team'. Rows are then tested with plain lookups:
  `hr_c_holds`, `hr_c_sees`, `hr_c_is_me`, and `employee_id = ANY (hr_c_ids(...))` to filter a list.
- `app_private.hr_handoff_reach()` (a MATERIALIZED CTE) does the same for HR's two handoff types: each side's
  scope, the caller's teams and whether the receiver is live; each handoff is then tested with the
  groundwork's `handoff_reached` (through `hr_reached`), and `hr_handoff_can` gives the same flags as the
  groundwork's `handoff_json`. `hr_case_ctx()` is both, for the checklists.
- People, the person page, leave, time, availability and cover, assignments, jobs, checklists, My HR and Today
  take one reach and pass it to the row builders (`hr_employee_json`, `hr_leave_json`, `hr_time_json`,
  `hr_job_json`, `hr_case_json`, each with an overload taking the reach). Check H27 proves the reach gives the
  one-row checks' answers, user by user and person by person, and that each call makes the same number of
  permission lookups with 300 more people, leaves, days and checklists. Single actions still use `hr_require`,
  `hr_sees` and `handoff_side_reaches` for the one row they act on.

What each role must not do, and how it is held:

- A line manager never sees salary, bank, ID or health material, nor a leave's reason, type or papers:
  `app_hr_person` leaves them out without `hr.people.sensitive` / `hr.people.health`, and
  `hr_leave_json` shows a manager only the dates, days and whether the leave draws on the annual balance.
- Nobody approves their own leave, time or correction (`own_request`), system owners included; an
  employee asks only for their own leave.
- The person who proposed a job does not approve it (`own_job`; system owners may).
- The person who froze a pack does not record its receipt (`four_eyes_required`).
- The HR custodian does not invite users or grant app roles (Team & Access does) and does not receive
  packs (the payroll reviewer does); the payroll reviewer changes no HR record.
- An assignment grants nothing in the project; a linked sign-in grants nothing in HR.
- Someone who owns a checklist item but does not run checklists reads only the checklist's kind, date and
  person and their own items (`limited`), never the job's budget, the terms, the note or what Legal and Team &
  Access answered (R19-B-2). Terms summaries follow the terms file's rule: `hr.people.sensitive` or whoever
  added them. An item goes only to someone who will see it, whoever runs checklists or opens My HR
  (`hr.cases.manage`, `hr.leave.request`, `hr.time.record`): a guard on `app_hr_case_tasks` refuses anyone
  else (`owner_cannot_see`), and the owner picker marks them (`app_hr_staff.sees_items`).
- Legal reviews each terms version once (one handoff per version, the groundwork's rule): after a refusal or a
  withdrawal HR adds a new version and sends that. Today's "Legal reviews back with changes" counts an open
  checklist whose newest version's newest review asked for changes or was refused (R19-B-4).
- While HR is switched off (Settings, with a reason), every change is refused (`hr_off`) and reading works.

## Files

HR uploads every file as a named file (`reach = 'named'`, `confidentiality = 'restricted'`) under one of
four file types added by the migration: `hr_terms`, `hr_document`, `hr_health`, `hr_pay_pack`. Named files
open only to their uploader, system owners and the read rule below; no broad rule opens them.

Attaching (`app_hr_files`, `app_hr_terms.file_id`, `app_hr_pay_packs.export_file_id`) goes through
`app_private.hr_file_attach_guard`: the file must be one the person uploaded or can already open
(`app_private.file_attachable`, `file_not_yours`), and it must be named (`file_not_restricted`). Every
paper HR attaches is then kept by HR (`app_private.file_keep(file, 'hr')`): it never travels through another
workspace's handoff or a bank verification, whoever names it (owner decision with D-6).

Read rule `app_files_follow_hr` on `files` (`confidentiality = 'restricted'`, never call recordings,
and `app_private.hr_file_visible`): a named file on an HR row opens by that row's rule. The PGlite checks
prove, person by person and file by file, that `file_visible_now` and `file_attachable` give the same
answer as the person's own query. HR's handoff payloads name no files, so the groundwork's handoff file
rule never opens an HR file (owner decision D-4: Legal's and HR's own rules decide).

| Attached as | Opens to |
| --- | --- |
| ID copy, contract, document on a person; employment terms | `hr.people.sensitive` |
| Health paper | `hr.people.health` |
| Checklist evidence | `hr.cases.manage` |
| Leave paper (a medical note is labelled a health document, any other an HR document; the label does not change who opens it) | `hr.leave.validate` (and its uploader, the employee): checking a sick leave against the policy needs its medical report, so HR's leave checkers open it without `hr.people.health` (R23-U-4) |
| Pay pack export | `hr.paypacks.prepare`, `hr.paypacks.receive` |
| Dated evidence recorded on HR's own handoffs (`hr_terms_review`, `hr_access`) | `hr.cases.manage`, while no workspace keeps that file (the groundwork's handoff rule leaves files of handoffs HR sent to HR's rules, owner D-4). A kept HR paper named as evidence opens only by its own row's rule (R19-B-3) |
| Employment terms under Legal review | also Legal's reviewer of that `hr_terms_review`, for that case and version only, while the review is with Legal and the checklist is open (`app_private.hr_legal_reviews`: Legal's `legal_reviews_handoff`, the assigned reviewer; a chain without Legal's functions, as HR's PGlite checks, falls back to holders of `legal.agreements.view`). Legal reads ids, the terms and dates through `app_hr_terms_for_review`, never HR's checklist note (R19-B-7) |

A removed attachment opens nothing. System owners open every HR file (ruling 6).

## Data

| Table | Holds | Rules |
| --- | --- | --- |
| `app_hr_employees`, `app_hr_employment_periods` | Number, names, employer, status, line manager, optional sign-in | Number unique; an add with the same request key, or the same number and names, returns the first one; a sign-in link grants nothing |
| `app_hr_sensitive` | Salary, allowances, bank, ID or iqama, expiry, nationality | Only through checked functions with `hr.people.sensitive`; the history keeps which fields changed, never values |
| `app_hr_jobs` | Title, project, start, places, yearly budget | Approved by HR, by someone other than its proposer, before anyone joins it |
| `app_hr_cases`, `app_hr_case_tasks` | Joining, leaving and change checklists with owners, due dates and evidence | Ready only when every required item is done; one open case of each kind per person |
| `app_hr_terms` | Employment terms by version, as named files | A Legal review applies to one version |
| `app_hr_assignments`, `app_hr_cover` | Person, project or building, role, dates; cover per absence and assignment | Dated history kept; grants no access |
| `app_hr_leave_types`, `app_hr_leave_requests`, `app_hr_leave_movements` | The policy, requests and every balance change | A cancellation reverses the balance once; before and after values kept; movements cannot be edited |
| `app_hr_time_entries`, `app_hr_time_corrections` | Recorded time and corrections with reasons | The original stays beside the correction |
| `app_hr_pay_packs`, `app_hr_pay_pack_rows` | A frozen month per revision, its export and receipt | A received pack changes only through a linked adjustment |
| `app_hr_files` | Papers on people, checklist items, leave | See Files |
| `app_hr_log` | Every change | Cannot be edited |

## Leave

The policy ships as the default table (Labour Law articles 109-117, 151, 160; executive regulations 24 and
26; read 2026-11-09 with the 2024 amendments). Every row keeps its article and HR edits every row
(`hr.leave.policies`); the history keeps what it was. The widow's iddah is two rows (Muslim: 4 months and
10 days; non-Muslim: 15 days), so no religion is stored about anyone.

The database does the arithmetic, in one place (`app_private.hr_leave_check`):

- **Days.** Calendar or working days is a setting per type (the law does not say). Working days skip the
  weekly rest days (Friday and Saturday by default). Public holidays inside annual leave extend it; they
  are never working days. Founding Day and National Day are dated every year (a setting); both Eids and
  any day in lieu are entered by HR each year.
- **Default end.** Months, then days: an iddah from 1 November ends on 10 March (130 days). Annual leave
  and leaves with no length end the day they start unless the request says otherwise.
- **Annual balance.** 21 days a leave year, 30 once five continuous years are complete. The leave year
  runs from each person's start (default) or the calendar year (a setting). Approval debits the balance;
  a cancellation or a refusal after approval reverses it once. HR adjusts with a reason (carry-over with
  the employer's consent). Approval refuses a request beyond the balance (`balance_short`).
- **Sick pay.** 30 days full, 60 three-quarters, 30 unpaid, within a year counted from the first sick day;
  the split is worked out at approval and goes into the pay pack day by day.
- **Hard rules** refuse: dates, a missing event date, overlapping leave, Hajj before two years or a second
  time, more days than a type allows. **Soft rules** warn and HR checks: short notice (exams), outside the
  days after an event, longer than the policy, unpaid leave beyond 20 days, proof needed for sick leave.

Flow: requested → approved by the line manager (dates only) → checked by HR (`validated`). Cancelled by the
employee before it starts, or by HR at any time; refused by the manager while requested, or by HR until
checked. When a leaving checklist completes, leave after the last day is cancelled and its days go back.

## Handoffs

| Direction | Type or path | Carries | Comes back |
| --- | --- | --- | --- |
| HR → Team & Access | `hr_access` (source `app_hr_case_tasks`, version = round) | `{employee_number, employee_id, action: grant/remove, workspace_kind?, date}` | `done` (`app_hr_access_answer`) or `refused` with a reason, by a holder of Technical's `users.invite` other than the sender; the checklist item waits for `done`. A refused or withdrawn request is sent again as the next round |
| HR → Legal | `hr_terms_review` (source `app_hr_cases`, version = terms version) | `{case_id, terms_id, terms_version}` only, never the terms | Legal's answer, as for `proc_legal`: `cleared`, `cleared_with_conditions` or `changes_required`. Legal reads the case and the terms with `app_hr_terms_for_review`. While Legal is not set up, a colleague of the sender records dated evidence, and that colleague does not complete the checklist (`evidence_by_self`) |
| HR → payroll reviewer | `app_hr_pay_packs` | The frozen pack and its export | `accepted` or `rejected` with a reference |
| HR → project teams | `app_hr_cover`, Availability | Who is available on which dates | Cover in place, or a replacement needed, decided with `hr.cover.plan` (line managers for the people they manage) |
| HR → Sales availability | `app_member_absences` | Approved leave of an employee linked to a sign-in, as dates | Sales routing skips them; the row is removed on cancellation; no second absence list |

## Pay-input packs

`app_hr_pack_freeze(period)` (a month that has begun) writes one line per person employed in it: the days
in the month, joining and last day, whether it is their last month, salary and allowances, leave days by
how they are paid, approved work and overtime, and what still waits for a decision. Freezing the same
month with nothing changed returns the same revision; a frozen pack still waiting is replaced by a new
revision when something changed. After a receipt, a change goes into a linked adjustment pack carrying only
the lines that moved, each with what the received pack said. The export is a CSV built in the browser from
the frozen lines and uploaded as a named file (no new `/api` path). A pack carries salary and allowances,
never bank or ID details. A leaver's checklist completes once a received pack carries their last month.

## Known limits

- Pay is worked out outside the app; GOSI, Qiwa and Mudad, recruiting, e-signature, biometric or location
  clocking, performance and training are not in v1.
- Nobody in Team & Access answers handoffs in their own screens yet: HR's Access requests section is where
  holders of `users.invite` answer.
- A holiday that falls on a weekly rest day is compensated by HR adding its day in lieu to the dated list.
- First-year annual leave is the full entitlement for the leave year; a pro-rata start is an HR adjustment.
