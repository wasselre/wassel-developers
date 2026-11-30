# TEST company fake data (`scripts/fleet/seed-test.mjs`)

Owner request, 2026-11-26: fill the TEST company with heavy fake data in every workspace, keep
what is already there, tag every seeded row so it can be removed again, and keep the tool in the
repository so TEST can be refilled after a reset.

## Commands

```sh
node scripts/fleet/seed-test.mjs plan [--volume heavy|realistic|light] [--only property,hr]
node scripts/fleet/seed-test.mjs emit --run 1126a --out .fleet/seed/1126a [--dry-run] [--only ...]
node scripts/fleet/seed-test.mjs selftest --run dev1 --out .fleet/seed/selftest --volume light --only hr
node scripts/fleet/seed-test.mjs count --run 1126a --out .fleet/seed/count
node scripts/fleet/seed-test.mjs remove --run 1126a --out .fleet/seed/remove
# With SUPABASE_ACCESS_TOKEN and FLEET_ALLOW_PROVIDER_WRITES=1, send directly instead of writing files:
node scripts/fleet/seed-test.mjs apply --run 1126a
node scripts/fleet/seed-test.mjs remove --run 1126a --apply
```

- `emit` writes one SQL file per part (`<order>-<module>-<part>.sql`). Without a Management API
  token, send them in name order through the TEST company's `execute_sql` connector, the same
  path as "Applying through a SQL runner (no token)" in `docs/fleet/releases.md`.
- `--dry-run` parts end with `RAISE EXCEPTION 'seed-test DRY RUN OK [...]: <summary>'` and roll
  back: that error text is the success report, and nothing is kept.
- `selftest` runs one module's parts, then its `remove`, then requires its `count` to be zero,
  all in one rolled-back transaction. Success is the error text `seed-test SELFTEST OK`.
- A run id (`--run`) is 1-12 lowercase letters or digits. Its marker is `seed-<run>`.
- `--anchor YYYY-MM-DD` fixes "today" for dates (default: the current date). The same run,
  anchor and volume give the same data.

## What stops it touching anything else

1. The target is the registry's test-ring company only (`testCompanySelection`); no other ref is
   accepted.
2. Every part first checks, on the database itself, that the vault's `app_origin` belongs to that
   company, and stops otherwise.
3. Seeded writes go through the app's own functions as the existing reviewer account
   "Review · System owner" (`--actor` changes it), through the same claims and `authenticated`
   role the browser uses, so permissions, triggers, versions and history apply.
4. Nothing existing is edited or deleted. `remove` deletes only rows carrying the run's marker,
   or rows that belong to such rows.
5. No schema change: helpers are session-only (`pg_temp`) and disappear at commit.

### Data that cannot reach anyone

TEST has a paired WhatsApp line, so fake people must never be real people:

- Phones come only from `seed_phone(i)`: UK drama numbers 07700 900000-900999 and North
  American 555-0100..0199 numbers, which are reserved for fiction.
- E-mails are `…@example.com` (reserved).
- Seeding uploads no files (the file AI worker would spend money), sends no message, e-mail,
  push or invitation, starts no AI job, publishes nothing, changes no setting, capability,
  role, permission or membership, and creates no sign-in account.
- Known side effect: new Sales clients join `app_client_summary_queue`, as any new client
  does. While client summaries are off nothing reads that queue; `remove` clears the run's rows.

## Writing a module

One file per workspace in `scripts/fleet/seed-test/`, listed in `modules.mjs`:

```js
export default {
  name: 'hr', workspace: 'hr', order: 90, phoneBase: 3800,
  plan: (ctx) => `${ctx.n(200)} employees, …`,      // one line for `plan`
  parts: (ctx) => [{ label: 'employees', body: `DO $$ … $$;`, summary: `SELECT jsonb_build_object(…)` }],
  remove: (ctx) => `DELETE FROM … WHERE … ${ctx.tag} …;`, // runs as the connection's own role
  count: (ctx) => `SELECT jsonb_build_object('employees', (SELECT count(*) FROM … ))`,
};
```

- `ctx.n(base)` scales a heavy count to the chosen volume (heavy 1, realistic 0.15, light 0.04,
  at least 3). Heavy means about 150-300 rows in each main list, with children proportional.
- `ctx.tag` is the marker (`seed-<run>`); `ctx.anchor` is "today".
- Part bodies run as the acting account and may use the `pg_temp.seed_*` helpers listed in
  `sql.mjs` (`seed_person`, `seed_company`, `seed_phone`, `seed_day`, `seed_at`, `seed_int`,
  `seed_amount`, `seed_chance`, `seed_pick`, `seed_pool`, `seed_member`, `seed_note_ar`, …).
  `switchActor(name)` from `sql.mjs` continues as another existing account, for example a second
  approver.
- `summary`, `remove` and `count` must use the literal `ctx.tag`, not `seed_tag()`: `remove` and
  `count` run without the helpers.
- Every top-level row carries the marker in a field (usually its notes, through `seed_note_ar` /
  `seed_note_en`, or its e-mail). Child rows are found through their parent. `remove` deletes
  children before parents, including history and queue rows the app wrote for seeded rows, and
  must not touch any row without the marker.
- Append-only history (activity logs, notes, movement ledgers, handoff events) cannot be deleted
  by design. `remove` never disables a trigger, changes the schema or bypasses a guard: it leaves
  those rows, and `count` reports them under keys starting `kept_`, which `selftest` does not
  require to be zero. If such a row blocks deleting its parent, do not seed that child type.
- Fake work is assigned only to the "Review · …" test accounts (`seed_member`), never to a real
  person.
- Keep each part to about 100 top-level rows so a transaction stays short; split larger lists
  into several parts.
- Use each workspace's own phone range: `seed_phone(phoneBase + i)`.

## What TEST needs for a full run

Owner decisions of 2026-11-26 (task handoff `wassel-test-seed`). Without these, the parts that need
them skip themselves and say so in their summary.

- Property rent collection on (`app_pm_settings.rent_enabled`, set through `app_pm_settings_save`
  with a note that it is a TEST-only switch for fake data).
- Sales settings → Reservation form filled with clearly fake values: title, terms, fee and days, a
  test bank with the placeholder IBAN `SA0000000000000000000000` (check digits 00 can never be a real
  account), signatory «موقّع تجريبي (Test signatory)» and a drawn signature. Confirming a reservation
  needs the signatory and signature.
- Test approver accounts made with `app-sessions/review-tools/reviewer-accounts.mjs ensure-role`:
  Finance controller, HR custodian, Line manager, Payroll reviewer, Legal reviewer, Signatory.
- Existing sample files on TEST, linked (never uploaded) where a stage needs an attachment.

## Permanent rows

The owner allowed rows the app never lets anyone delete (append-only history, frozen quote lines,
hand-off events, offers and reservations with their documents and signatures, posted journals,
leave movements, marketing rules, suppliers and payees). `remove` deletes everything else and
reports what stays under `kept_*` keys. Because of these, run `remove` before seeding the same run
id again, and expect a second run to need a new run id.
Sales clients kept for their offers or reservations are closed by `remove` as `Review · Sales manager`: their appointments still ahead are cancelled, the client is retired (which cancels its open follow-ups) and the run's alarms and escalation-log rows go, so nothing of theirs stays due (`kept_closed_tasks`, `kept_retired_clients`). A manager-board escalation notice names no alarm, only its supervisor, sweep time and count; it is traced to the alarms that sweep stamped for that supervisor and deleted only when all of them are the run's. One that also reported other alarms stays and is counted under `kept_board_escalations`, which can be read only before `remove`, since `remove` deletes the alarms that trace it.
Property posts rent in all but the newly handed-over buildings, so most of a run's leases, with their units, buildings and people, are kept: posted journals name them, and `remove` keeps every due, receipt, allocation, fee, deposit settlement, opening, owner settlement, bill and payment a journal names. As `Review · System owner` it first closes them: open repairs are cancelled and waiting hand-offs withdrawn, what kept tenants still owe and posted bills are paid, booked viewings cancelled, leases not started cancelled and running ones terminated, tenants moved out with a completed move-out inspection, the agreements a fee names ended, and the kept units, buildings and people archived (`kept_ended_leases`; `running_kept_leases` and `open_work_on_kept_rows` are 0 afterwards).

## Exceptions to "through the app's own functions"

- Website requests are written in the shape the public form stores them, without its hand-off to
  Sales: the public form refuses while the site is offline, and putting TEST online is publishing.
- Some broker registrations, mandates and links of the run are back-dated so expired and ended
  states appear; the app's functions only stamp the current time.
- Project and unit codes are taken from the app's own `record_assign_auto_id`, so later browser
  saves continue after them. `remove` does not wind counters back.

## First run on TEST

Run `t1126` (anchor 2026-11-26) filled all ten modules through the `execute_sql` connector.
