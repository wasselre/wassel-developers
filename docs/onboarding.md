# Company onboarding runbook

Every provider call described on this page is **built to the published spec, not observed live**. The provider subsets used by the scripts are recorded in `docs/onboarding/providers/`. In particular, whether a domain-restricted Resend `sending_access` key works as an SMTP password is **built to the published spec, not observed live**.

## Run it

```sh
node scripts/fleet/new-company.mjs \
  --slug demo1 --name-en Demo --name-ar تجربة \
  --owner-email a@example.invalid --owner-name A \
  --edition developers --dry-run
```

Dry-run prints every step and a redacted Auth email patch. It reads no company registry, writes nothing and makes no provider API calls. A real run omits `--dry-run` and needs the relevant credentials.

Flags:

- `--resume` starts at the first step not recorded `done` or `skipped`. Project lookup is idempotent, so an interrupted migration run does not create a duplicate project.
- `--edition developers|marketers` defaults to `developers` and is stored in the registry.
- `--skip-hosting` skips Vercel and the shared-key link that needs its project id.
- `--rotate-email-key` creates a new Resend key and updates SMTP. It never deletes an old key.

The ordered steps are:

1. `database`, `migrations`, `edition`
2. `keys-and-sign-in`, `email`, `profile-and-owner`, `capture`
3. `ai-billing`, `subscription`, `edge-functions`, `hosting`, `ai-keys`, `registry`

Each transition records `{ status, at, detail }` under the company's `onboarding` record, without secrets. A failure records a short redacted reason and exits nonzero. `GITHUB_STEP_SUMMARY`, when present, also receives one Markdown line per transition.

`STEPS` contains the base steps. `EXTRA_STEPS` supports other streams without rewriting the runner:

```js
{ key, label, run, after? }
// run(ctx) returns a detail string or { status: 'skipped', detail }.
// after is the preceding step key; omit it to append at the end.
```

`ctx` carries the company identity, edition, dry-run flag, origins, `runSql`, `api`, lazy `keys()`, and hosting result. `EXTRA_FUNCTIONS` is the extension array appended to the base Edge Functions `invite-user` and `delete-user`.

## Provider behavior

- **Supabase project and Auth — built to the published spec, not observed live.** Auth settings come from `config/auth-settings.json`: public signup off, minimum password length 8 and leaked-password protection on. Redirects use a comma string. Invite and recovery links last 86400 seconds (24 hours). New and never-signed-in owners use `/invite`; existing logins use `/recover`, with `redirect_to` in the query string. The returned Auth id is linked to `public.users`; no random owner password or persisted sign-in link is created.
- **Resend — built to the published spec, not observed live.** The sender uses `smtp.resend.com:465`, user `resend`, from `app@wassel.re`, with bilingual company-named templates. The key is named `wd-<slug>` and restricted to `sending_access` for the verified `wassel.re` domain. Only its key id is stored. If the named key exists and SMTP is already configured, onboarding leaves both alone. Without `RESEND_API_KEY`, the email step is skipped and prints only a redacted patch. Supabase has no Reply-To setting here, so the email body says: "Questions? Reply to your company's support contact in the app."
- **Vercel — built to the published spec, not observed live.** Hosting uses REST with `VERCEL_TOKEN`, otherwise the signed-in Vercel CLI. New projects receive `APP_CLIENT_SUMMARY_ENABLED=true`. After adding the domain, onboarding polls project-domain `verified` and domain-config `misconfigured === false`, then proves TLS with `HEAD https://<host>/api/version`. It records `ready`, `waiting-dns` or `timeout`; waiting and timeout details point to **the *.app wildcard CNAME at Hostinger (owner step P0.2)** rather than printing a per-company DNS record.
- **Shared AI keys — built to the published spec, not observed live.** After hosting, the step calls `applyProviderKeys({ slug, projectId, teamId, dryRun })`. If that export is unavailable it falls back to `linkSharedVariables({ projectId, teamId, token, dryRun })`. Missing provider support is skipped, and step details contain variable names only, never values.
- **Edition and subscription — built to the published spec, not observed live.** `applyEditionToCompany` runs after migrations when available. If the chain already has `app_entitlements`, a missing edition implementation fails rather than leaving the grandfathered seed unrestricted. Subscription activation is guarded by `to_regproc` until the chain provides `app_subscription_activate`.

## Registry and resend an owner email

The scripts dynamically use fleet-ops' `lib/registry.mjs` contract when present and otherwise fall back to `fleet/companies.json`. New entries include Arabic and English names, edition and `status: active`; reruns preserve the original `createdAt`.

```sh
node scripts/fleet/owner-link.mjs --slug demo1 [--email owner@example.invalid]
node scripts/fleet/owner-link.mjs --slug demo1 [--email owner@example.invalid] --send
```

Owner-link is dry-run by default. Its service key comes from the Management API, never the local secrets store. Auth email is **built to the published spec, not observed live**.

## Apply Auth settings to existing companies

```sh
node scripts/fleet/auth-settings.mjs --slug test
node scripts/fleet/auth-settings.mjs --slug test --apply
node scripts/fleet/auth-settings.mjs --slug mena --apply
```

The command is dry-run by default and prints non-secret fields only. The Management API patch is **built to the published spec, not observed live**.

## GitHub Actions

`onboard-company.yml` is manual, has a 45-minute limit and per-slug concurrency, and defaults `dry_run` to true. It has no GitHub `environment:` or reviewer gate. Every job's first step requires `github.actor` to equal the nonempty repository variable `FLEET_ALLOWED_ACTOR`.

Repository secrets `SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN` and `RESEND_API_KEY` are passed only to the onboarding run step. Inputs travel through environment variables rather than shell interpolation. The workflow uses `.nvmrc`, runs `npm ci`, and uploads only `fleet/companies.json` as an artifact.

`setup-progress.yml` is also manual and uses the same actor check. Its hourly schedule is present but commented out until the owner enables it after the control project exists.

## Setup progress

```sh
node scripts/fleet/setup-progress.mjs
node scripts/fleet/setup-progress.mjs --write
```

For each registry company, the script reads its service key through the Management API and calls `app_setup_progress()`. A missing function means `not-deployed`. Rows have `{ slug, item_key, state, at }`; clients with required work still open at least three days after `createdAt` are flagged `stuck`.

The default prints the rows without writing them. `--write` upserts into the control project's `fleet_setup_progress` only when `CONTROL_SUPABASE_URL` and `CONTROL_SERVICE_ROLE_KEY` are set; otherwise it reports the write as skipped. These company and control API calls are **built to the published spec, not observed live**.

## Owner checklist

1. Add the `*.app` wildcard CNAME at Hostinger (P0.2).
2. Provide a full-access Resend key for key creation and verify `wassel.re` for sending. A sending-only key cannot manage domains or keys.
3. Create team shared variables with `node scripts/fleet/provider-keys.mjs` when that stream is available.
4. Set repository variable `FLEET_ALLOWED_ACTOR` to the one allowed GitHub actor.
5. Review the dry runs, then apply `auth-settings.mjs --apply` to `test` and `mena` with explicit approval.
6. Enable the setup-progress hourly schedule only after the control project exists.
