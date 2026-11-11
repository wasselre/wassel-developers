# Company offboarding

`scripts/fleet/offboard.mjs` runs one company's offboarding as seven ordered, resumable steps. Its record is the company's row in `public.fleet_offboardings` in the control project; `steps` stores each step's `state`, `at` and `detail`. The registry status changes through the existing `control_private.company_set_status` function.

**Nothing is removed tonight.** The command has no live export, email or provider-removal adapter wired in. Every outside operation is injected, the default is dry-run, and an applied removal needs all three owner controls described below. Tests use synthetic companies and fakes only.

## Commands

Preview without calling an adapter, changing the registry or saving a record:

```sh
node scripts/fleet/offboard.mjs --slug <slug> --end-date YYYY-MM-DD
```

Inspect the registry entry and saved record without changing anything:

```sh
FLEET_REGISTRY=control node scripts/fleet/offboard.mjs --slug <slug> --status
```

An applied run uses the control registry and record, and requires the provider-write environment switch:

```sh
FLEET_REGISTRY=control FLEET_ALLOW_PROVIDER_WRITES=1 \
  node scripts/fleet/offboard.mjs --slug <slug> --end-date YYYY-MM-DD --apply
```

File-registry mode supports dry-run. Apply refuses file-only operation because otherwise the step and per-item resume evidence would not be durable. Test code can inject an in-memory record store instead.

The slug `test` and every company whose ring is `test` additionally require `--allow-test`, including for dry-run. This is the explicit gate for a later acceptance run on a throwaway company.

After hand-over, receipt and the wait, an applied run prints the removal list and its SHA-256, then stops. Review that exact list once for the company and rerun with:

```sh
FLEET_REGISTRY=control FLEET_ALLOW_PROVIDER_WRITES=1 \
  node scripts/fleet/offboard.mjs --slug <slug> --apply --approve <printed-sha256>
```

A missing hash stops normally before removal. A wrong hash refuses the run. The approved hash is stored once; a later list with a different hash is refused rather than silently replacing the owner's approval. `--apply` and `FLEET_ALLOW_PROVIDER_WRITES=1` are required for every applied deletion path, and `--approve` is additionally required at `remove` even on a resumed run.

## The seven steps

A step already marked `done` is skipped. A `waiting` step stops the run without advancing any later step. A `failed` step is retried on the next run. The recorded subscription `end_date` cannot be changed by a later invocation.

### 1. `notice`

Sets the registry status to `offboarding` and records the supplied `end_date`. Without `--end-date`, the first run uses the current date; later runs retain the recorded date. Sign-ins keep working. This step does not suspend logins, make the application read-only or delete data.

### 2. `close_month`

Calls the injected `closeWallet(company)` after the wallet area has supplied it. The adapter must finish the company's final wallet month and be safe to call again after an uncertain result. Until that adapter exists, the step remains `waiting` with **“wallet close not available yet”**; export and every later step stay blocked.

### 3. `export`

Calls `makeExport(company)`, which must return `{ location, expiresAt, checksum }`. This is a full offboarding export, not the narrower restore-test JSON export:

- the complete database, including login identities needed to restore access;
- every stored file and its bytes, not only file metadata;
- a readable export for each main record type, so the owner can read the data without running Wassel.

The link expires exactly **14 days** after export creation; the runner rejects a different expiry. The location, checksum and expiry are recorded. If `sendExportLink` is injected, library callers enable delivery by default and can explicitly disable it with `sendExportLinkEnabled: false`. The CLI keeps delivery off unless `FLEET_OFFBOARD_SEND_EXPORT_LINK=1` and an adapter is supplied. When enabled, `sendExportLink(company, export)` delivers the link only to that company's system owner. No recipient address, file content or credential is logged.

The client-facing authorization rule is the **`company.export` permission held by the client's system owner**. The catalog/role seed, server enforcement and an in-app download screen are a follow-up in the company application; this fleet task does not add that permission, a company migration or a download screen. Until then the export adapter and its delivery path are fleet-injected, not a public endpoint.

### 4. `hand_over`

Waits for the operator to pass `--confirm-received`, meaning the system owner has confirmed receipt of the export. Only then does it call `setReadOnly(company)` and mark hand-over done. Confirming without that adapter fails the step rather than pretending the company is read-only. The hand-over completion timestamp starts the retention wait.

### 5. `wait`

Waits exactly **30 days after hand-over**. While the current time is before the recorded eligibility timestamp, the step remains `waiting`, prints that date and stops. The application stays read-only, no removal collector runs, and outside backups are retained. At the exact timestamp or later the wait is marked done and the next run can print the removal list.

### 6. `remove`

Builds a deterministic list in this order:

1. Supabase project, identified by the registry `ref`;
2. Vercel project and its domain;
3. Fly worker app, using the existing `planDestroy({ company })` plan;
4. WhatsApp cloud phone;
5. WhatsApp gateway project;
6. marketing ad accounts;
7. calling/telephony link;
8. secrets entries, identified by entry name only, never by value;
9. the company's outside-backup prefix, included only now that the 30-day wait has ended.

The WhatsApp session has not supplied its collectors yet, so cloud phone and gateway default to **`none recorded`** placeholders. Those entries document the absence and require no remover; they are never treated as evidence that a real resource was deleted.

`removalList(company, parts)` emits serializable descriptors with stable keys. `listHash(list)` is SHA-256 over canonical JSON: object keys are sorted, arrays retain the fixed provider/item order, and functions never enter the hash or record. Printing and hashing happen before approval is checked.

Every recorded resource must have an injected `remove(company, item)` function. If even one is missing, the run stops before the first deletion. Each successful item is saved immediately. A failed item stops the sequence and is marked failed; later items are not attempted. A rerun with the same approved list skips earlier `done` items, retries the failed item and resumes in order. When all items finish, the registry status becomes `removed`; if that registry write fails, the completed item states remain saved so resources are not removed twice.

Outside-backup deletion belongs only here. Neither nightly retention nor an earlier offboarding step may use this command to remove the company's last retained copy during the hand-over wait.

### 7. `certificate`

Writes and prints a short deletion note **in Arabic first, then English**. It includes the company slug, offboarding start, subscription end, hand-over/read-only and deletion-completion dates. The note is stored in `steps.certificate.detail`, and `finished_at` is set. Repeating a completed run does not regenerate the certificate or rewrite the record.

## What sibling areas must provide

All provider implementations must be injected and built only from `docs/fleet/providers/`. Request and response fields must come from those specs, with contract fixtures taken from the documented examples. A provider module's top comment must say **“built to the published spec, not observed live”**. No provider implementation is hidden in `offboard.mjs`.

| Area | Required adapter or collector contract |
| --- | --- |
| Wallet | `closeWallet(company)`: close the final month, report failure, and tolerate a safe retry. |
| Export and owner delivery | `makeExport(company)`: the complete 14-day export above; `sendExportLink(company, export)`: owner-only delivery. The application follow-up adds `company.export` and the system-owner download screen. |
| Application access | `setReadOnly(company)`: block writes while preserving sign-in and read access. |
| Supabase and Vercel | Collectors/removers for the exact registry ref, hosting project and origin domain; refuse any identifier that does not match this company. |
| Fly worker | Keep the app identity from `planDestroy`; inject its reviewed executor rather than spawning a provider command in the state machine. |
| WhatsApp | `cloudPhone` and `gateway` collectors with each resource's id and idempotent remover. Until supplied, both say `none recorded`. |
| Marketing | `adAccounts` collector and remover for every ad account belonging to the company; no account id is invented from the slug. |
| Calling | `telephony` collector and remover for the company's telephony link and any provider-side association owned by that link. |
| Secrets | A `secrets` collector/remover for the company's entry names. Do not return secret values in descriptors, logs, errors or records. |
| Outside backups | An `outsideBackups` collector/remover covering every object under the company's prefix, invoked only after the wait. |

A collector is called as `collector(company)`. It may return one descriptor, an array, or `{ items, remove }` to share a remover. A descriptor accepts `id`, optional `provider`, `kind`, `name`, `key`, `recorded` and `remove`. `recorded: false` with `id: null` is the explicit `none recorded` form. Collectors run serially in the list order above, only after the wait. Their returned functions are used for execution but are excluded from the printable list and approval hash.

## Verification

```sh
npx vitest run scripts/fleet/offboard.test.mjs
```

The suite covers the full fake-company sequence, unchanged repeated runs, missing and wrong approval hashes, resume after a failed item, the 30-day gate, missing wallet support, test-ring protection, control-record mapping, and a dry-run in which no injected operation, collector or remover is called.
