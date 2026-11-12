# Company offboarding

`scripts/fleet/offboard.mjs` runs one company's offboarding as seven ordered, resumable steps. Its record is the company's row in `public.fleet_offboardings` in the control project; `steps` stores each step's `state`, `at` and `detail`. The registry status changes through the existing `control_private.company_set_status` function only at hand-over and final removal.

The default is dry-run. Every provider operation is injected, tests use synthetic companies and fakes, and an applied run requires both `--apply` and `FLEET_ALLOW_PROVIDER_WRITES=1`. The billing-close and worker removals use their existing fleet tools. The ad-account removal remains **not available yet** until `scripts/fleet/ads-accounts.mjs` exists. Other provider collectors and removers still need reviewed adapters.

## Commands

Preview without calling an adapter, changing the registry or saving a record:

```sh
node scripts/fleet/offboard.mjs --slug <slug> --end-date YYYY-MM-DD
```

Inspect the registry entry and saved record without changing anything:

```sh
FLEET_REGISTRY=control node scripts/fleet/offboard.mjs --slug <slug> --status
```

An applied run uses the control registry and record. `--end-date` is required on every applied invocation; after notice it must equal the recorded date:

```sh
FLEET_REGISTRY=control FLEET_ALLOW_PROVIDER_WRITES=1 \
  node scripts/fleet/offboard.mjs --slug <slug> --end-date YYYY-MM-DD --apply
```

File-registry mode supports dry-run. Apply refuses file-only operation because otherwise the step and per-item resume evidence would not be durable. Test code can inject an in-memory record store instead. The slug `test` and every company whose ring is `test` additionally require `--allow-test`, including for dry-run.

Dates in the date gates are **Asia/Riyadh calendar dates**, not UTC dates and not rolling 24-hour periods. The recorded subscription `end_date` cannot be changed later.

## The seven steps

A step already marked `done` is skipped. A `waiting` step stops the run without advancing any later step. A `failed` step is retried on the next run. Step details and per-item results are cloned before every save so an interrupted removal resumes from the last persisted item.

### 1. `notice`

Records the supplied `end_date` and creates or updates the offboarding record. It does **not** change registry status, suspend logins, make the application read-only or delete data. The company keeps running normally, so releases, monitoring and nightly backups continue until hand-over.

### 2. `close_month`

Waits until the Riyadh date is **after** `end_date`; on or before that date it remains `waiting` and prints the end date. It then closes only the final statement for the end date's month through the sibling command, using `execFile` with no shell:

```sh
node scripts/fleet/billing-close.mjs --month <YYYY-MM> --slug <slug> --apply
```

The statement is closed once and its result is stored for resumption. Money movement stays with the owner. For a positive closing balance the command prints:

```sh
node scripts/fleet/billing.mjs refund --slug <slug> --amount <n> --to card|transfer --credit-note <ref>
```

When the statement supplies an amount or closing balance, the printed command uses its absolute value. A negative balance uses the statement adapter's reviewed `invoiceCommand`; if no invoice command is available, the run says **not available yet** rather than inventing one. A zero or unspecified balance still needs owner confirmation.

The step stays `waiting` until the operator passes `--wallet-settled-by-owner <ref>`. The reference is stored in the step detail. Offboarding never executes the refund or invoice command itself.

### 3. `export`

May run as early as **three Riyadh calendar days before** `end_date`; earlier runs remain `waiting` and print the eligible date. `makeExport(company)` must return `{ location, expiresAt, checksum }`. This is a full offboarding export, not the narrower restore-test JSON export:

- the complete database, including login identities needed to restore access;
- every stored file and its bytes, not only file metadata;
- a readable export for each main record type, so the owner can read the data without running Wassel.

The link expires exactly **14 days** after export creation; the runner rejects a different expiry. The location, checksum and expiry are recorded. If `sendExportLink` is injected, library callers enable delivery by default and can explicitly disable it with `sendExportLinkEnabled: false`. The CLI keeps delivery off unless `FLEET_OFFBOARD_SEND_EXPORT_LINK=1` and an adapter is supplied. When enabled, delivery goes only to that company's system owner. No recipient address, file content or credential is logged.

The client-facing authorization rule remains the **`company.export` permission held by the client's system owner**. The catalog/role seed, server enforcement and in-app download screen are a company-application follow-up, not a public endpoint added by this fleet command.

### 4. `hand_over`

Waits until the Riyadh date is after `end_date`, then waits for `--confirm-received`, meaning the system owner confirmed receipt of the export. Before access changes, the injected nightly runner takes **one final outside copy for this company only**. Its plan and registry contain only this slug, and its retention receives that slug as protected. The hand-over fails closed unless the runner records exactly one successful result for the company.

Only after that copy succeeds does the command call `setReadOnly(company)` and set registry status to `offboarding`. Thus a failed copy or read-only adapter never prematurely removes the company from release, monitor or nightly-backup coverage. The hand-over completion timestamp starts the retention wait.

### 5. `wait`

Waits exactly **30 days after hand-over**. While the current time is before the recorded eligibility timestamp, the step remains `waiting`, prints that timestamp and stops. The application stays read-only, no removal collector runs, and outside backups are retained. At the exact timestamp or later the wait is marked done.

Nightly retention also protects every slug with an offboarding record whose `remove` step is not done. `runNightly` accepts those records as `offboardingRecords` (or registry `offboardings`) and explicit `protectedSlugs`, and passes the combined set into `retention`; applied callers must supply the unfinished control records. If neither input exists, it deletes nothing and records `retentionDeferred` rather than guessing that no offboarding exists. The offboarding remove step, not nightly retention, is the only path that deletes the retained prefix after the wait.

### 6. `remove`

Builds a deterministic list in this order:

1. Supabase project, identified by the registry `ref`;
2. Vercel project and its domain;
3. Fly worker app, using `planDestroy({ company })` through `runPlan` and an injected executor;
4. WhatsApp cloud phone;
5. WhatsApp gateway project;
6. marketing ad accounts;
7. calling/telephony link;
8. secrets entries, identified by entry name only, never by value;
9. the company's outside-backup prefix, included only now that the 30-day wait has ended.

The WhatsApp session has not supplied its collectors yet, so cloud phone and gateway default to **`none recorded`** placeholders. These are not evidence that a real resource was deleted. When the ad-account sibling exists, its one company-scoped removal action runs `node scripts/fleet/ads-accounts.mjs remove --company <slug>` with `execFile` and no shell. When it does not exist, removal stops with **not available yet** before deleting any approved resource.

`removalList(company, parts)` emits serializable descriptors with stable keys. `listHash(list)` is SHA-256 over canonical JSON: object keys are sorted, arrays retain their order, and functions never enter the hash or record.

The first run prints the full list and its SHA-256, then stops before removal. Review that exact list and rerun with the same end date and printed hash:

```sh
FLEET_REGISTRY=control FLEET_ALLOW_PROVIDER_WRITES=1 \
  node scripts/fleet/offboard.mjs --slug <slug> --end-date YYYY-MM-DD --apply --approve <printed-sha256>
```

The approved descriptors, approval hash and per-item states are stored. Later invocations resume approved items without asking for the old hash again. Collectors run only to discover **new keys**. New items are printed separately with a new hash; they do not block already approved items from resuming, but they are not removed and the company is not marked `removed` until their separate approval and removal finish. Approval history is retained in the step detail, and the latest approved batch hash is stored in `approved_list_hash`.

A wrong hash refuses the run before removal. Every recorded resource must have an injected remover. Each successful item is saved immediately; a failed item stops the sequence and is retried from its saved state. When every approved and newly discovered item is done, registry status becomes `removed`.

### 7. `certificate`

Writes and prints a short deletion note **in Arabic first, then English**. It includes the company slug, offboarding start, subscription end, hand-over/read-only and deletion-completion dates. The note is stored in `steps.certificate.detail`, and `finished_at` is set. Repeating a completed run does not regenerate the certificate or rewrite the record.

## Adapter contracts

All provider implementations must be injected and built only from `docs/fleet/providers/`. Request and response fields must come from those specs, with contract fixtures taken from documented examples. A provider module's top comment must say **“built to the published spec, not observed live”**. No secret values belong in descriptors, logs, errors or records.

| Area | Required adapter or collector contract |
| --- | --- |
| Final statement | `closeMonth(company, { month })`; the CLI wires the sibling billing-close script when present. It may return `closingSar`, `amount`, `to`, `creditNote`, `refundCommand` or `invoiceCommand`. |
| Export and owner delivery | `makeExport(company)`: the complete 14-day export; `sendExportLink(company, export)`: owner-only delivery. |
| Final outside copy | `runNightly(deps)` with the one-company plan supplied by hand-over; other nightly dependencies remain injected through `nightlyDependencies`. |
| Application access | `setReadOnly(company)`: block writes while preserving sign-in and read access. |
| Supabase and Vercel | Collectors/removers for the exact registry ref, hosting project and origin domain; refuse any identifier that does not match this company. |
| Fly worker | The existing `planDestroy` and `runPlan`; inject the reviewed executor as `workerExec`. |
| WhatsApp | `cloudPhone` and `gateway` collectors with each resource's id and idempotent remover. |
| Marketing | The sibling ad-account removal when available, or an `adAccounts` collector/remover in tests and reviewed adapters. |
| Calling | `telephony` collector/remover for the company's telephony link and provider-side association. |
| Secrets and outside backups | Collectors/removers for entry names and the company prefix, never secret values. |

A collector is called as `collector(company)`. It may return one descriptor, an array, or `{ items, remove }` to share a remover. A descriptor accepts `id`, optional `provider`, `kind`, `name`, `key`, `recorded` and `remove`. Collectors run serially in provider order, only after the wait.

## Verification

```sh
npx vitest run scripts/fleet/offboard.test.mjs
```

The suite covers Riyadh date gates, unchanged status at notice, the company-only final copy and its ordering, owner-only settlement, full and incremental approvals, per-item persistence and resume, missing sibling tools, no-shell command wiring, the 30-day wait, test-ring protection, control-record mapping and a no-call dry-run.
