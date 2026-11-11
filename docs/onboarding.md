# Company onboarding

## For the owner

### One-time setup

1. **Address:** at Hostinger, add the `*.app` wildcard CNAME described in owner step P0.2. This lets every company's `company.app.wassel.re` address reach Wassel.
2. **Email:** verify `wassel.re` for sending in Resend. Create a full-access Resend key and save it as the GitHub repository secret `RESEND_API_KEY`; onboarding uses it to create each company's scoped sender key. A sending-only key cannot manage domains or keys.
3. **GitHub:** add repository secrets `SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN` and `RESEND_API_KEY`. Add repository variable `FLEET_ALLOWED_ACTOR` with the one GitHub username allowed to run onboarding and setup progress.
4. **Shared AI keys:** create the team's shared keys with `scripts/fleet/provider-keys.mjs`. Onboarding links them before the first deployment; values never go into the registry or step details.

### Create a company

Real onboarding uses the JSON registry and ignored secret files by default:

```sh
node scripts/fleet/new-company.mjs \
  --slug demo1 --name-en Demo --name-ar تجربة \
  --owner-email owner@example.com --owner-name "First owner" \
  --edition developers
```

Check the plan first by adding `--dry-run`. It makes no provider calls or writes, reads the registry to resolve the release ring, prints one concrete line per step, masks the owner email, and shows template sizes rather than HTML. Use `--resume` with the same company arguments after an interruption or unfinished work. `--ring test` follows `main`, while `rest` follows `release`. Without `--ring`, a registered company keeps its recorded ring and a new company uses `rest`. Changing a registered company's ring requires both `--ring` and `--change-ring`; resume commands omit `--ring` unless it was explicitly given.

From a phone, open **GitHub → Actions → Onboard company → Run workflow**, fill in the company and owner, choose its edition and optionally its release ring, then untick **dry run**. Leaving ring empty keeps a registered company's ring and uses `rest` for a new company. The optional **resume** and **skip hosting** switches pass `--resume` and `--skip-hosting`.

**GitHub limitation:** with the default file stores, an interrupted real GitHub run has no resumable remote state. Its runner-local database password, Supabase Auth keys, worker secret and Resend key ID disappear with the runner. Download `fleet/companies.json` from the run's `company-registry-<slug>` artifact and commit it by hand, or finish locally. Explicit control mode also preserves company registry entries, non-fetchable secrets and onboarding runs/steps, so `--resume` can read the latest run's steps on a fresh runner. The run tables do not store the non-secret hosting/deployment resume context, so an interrupted hosting run may still need an explicit follow-up.

### After the run

Read **Still to do**. Each line has one exact command or owner action. `needs-attention` means the run reached the end but something remains, such as the sender, issuer, AI keys, deployment, domain or owner email; it exits 0 and GitHub emits one warning per item. `--resume` revisits only steps that are not done or skipped. An actual failure exits 1. Only a READY production deployment with a verified, correctly configured domain and an unexpired certificate triggers the owner invitation. `--skip-hosting` deliberately permits the invitation without those hosting checks.

An issuer follow-up after a GitHub run needs a laptop with `.fleet/wassel-issuer.json`, then the shown local resume command; the runner does not carry that file. This remains necessary until onboarding reads `fleet_issuer` through `control_issuer_get`.

When AI keys are incomplete, run:

```sh
node scripts/fleet/provider-keys.mjs --apply --slug <slug> --yes
```

Then redeploy: newly linked variables take effect on the next deployment.

## For developers

Provider calls are **built to the published specs, not observed live**. The subsets used here are in `docs/onboarding/providers/`. In particular, a domain-restricted Resend `sending_access` key as an SMTP password is specified by the integration design but not observed live.

To use fleet-ops' control registry and Vault instead of the default file stores, explicitly set `FLEET_REGISTRY=control`, `FLEET_SECRETS=control` and the separate control project's `FLEET_CONTROL_REF`. Setting `FLEET_CONTROL_REF` alone does not select either control store. Management API calls use the no-JWT service functions in `control_private`; the public staff functions check their own `control_private.can(...)` permission. T3.1 (Console) adds the staff functions checking `fleet.owner_link.send` and `fleet.secrets.rotate`; until then those keys gate nothing.

### Steps and recorder

The order is:

1. `database`, `migrations`, `edition`
2. `keys-and-sign-in`, `email`, `profile`, `capture`
3. `ai-billing`, `subscription`, `edge-functions`, `hosting`, `ai-keys`
4. `deployment`, `registry`, `owner-invite`

`hosting` creates or configures the Vercel project from an explicit registry that already includes the new company's ring; it never reads the registry file itself. `ai-keys` links shared variables next. `deployment` posts `/v13/deployments` with the connected GitHub repository and `main` for test-ring companies or `release` for the rest, then polls `readyState` for up to 15 minutes. ERROR/CANCELED fails the step; timeout needs attention. READY starts the separate domain wait: project-domain `verified`, `misconfigured === false`, and a `/v8/certs` entry whose `cns` contains the host and whose numeric `expiresAt` is in the future. There is no `/api/version` TLS probe.

When the edition step is needs-attention or failed, the owner step is needs-attention with `waiting for the edition` before any Auth or key lookup. Otherwise it reads Auth SMTP settings first. Without `smtp.resend.com`, it still creates or links the `public.users` row but does not send email. New or never-signed-in owners use `/invite` with `data: { owner: true, name }`; existing logins use `/recover`. Onboarding checks the admin user record and skips delivery when `last_sign_in_at` is present. Redirects are query parameters. The returned Auth id is linked to the public row; no random password or persisted sign-in link is created.

In file mode, each transition records `{ status, at, detail }` under top-level `onboarding[slug]`, alongside `runId`, timing, overall status and non-secret resume context. Done and skipped steps are complete on resume; failed, running and needs-attention steps are not. Control mode starts a `fleet_onboarding_runs` row with the numeric GitHub run id, `GITHUB_ACTOR` as the requester and `FLEET_ALLOWED_ACTOR` as the approver, writes changed steps through `control_private.onboarding_step_record` (mapping `running` to `started`), finishes the run and restores recent steps on resume. Done runs cannot be reopened by a step; needs-attention and failed runs can resume. SQL/vault failures record only `SQL failed in <step>`. Details and `GITHUB_STEP_SUMMARY` never intentionally include credentials, and Still-to-do actions are appended to that summary.

The `companies[slug]` entry is written only by the registry step, complete with slug, ref, region, origins, hosting, bilingual names, edition, ring, `status: active` and `createdAt`. A failed early run therefore does not expose a partial company to `companiesFrom()` or rollout ordering. Registry readers in `auth-settings.mjs`, `owner-link.mjs` and `setup-progress.mjs` warn and skip non-active or ref-less entries; legacy entries with a ref and no status still work.

`readFleetRegistry`, `upsertFleetOnboarding` and `upsertFleetCompany` in `lib/onboardingSteps.mjs` use fleet-ops' `readRegistry`, `registrySource` and `upsertCompany`. The wrapper retains only this stream's top-level onboarding records in file mode. Secret reads and writes use `readCompanySecretsAsync` and `writeCompanySecretsAsync`; real onboarding and apply/send commands disable the registry's file fallback, while status and dry-run readers may use its warning fallback.

`STEPS` contains the base steps. `EXTRA_STEPS` accepts `{ key, label, run, after? }`. A run returns a detail string or `{ status: 'skipped' | 'needs-attention', detail, action? }`. `ctx` carries company identity, edition, ring, origins, `runSql`, `api`, lazy `keys()`, a recorded-step reader and hosting/deployment results.

### Editions, billing and functions

The edition step reads the recorded company edition through the editions module and skips `edition already <x>` when it matches. Otherwise it calls `applyEditionToNewCompany({ runSql, edition, reason: 'onboarding', dryRun, registryEntry })`, with `runSql` bound to the company ref. This applies entitlements, sales defaults and the edition record after checking that the company is new. A freshness refusal needs attention with the exact existing-company `entitlements.mjs apply-edition` repair command, including `--replace-grandfathered` and `--change-edition` when required. That repair command applies entitlements and records the edition; the action then runs build-editions' `entitlements.mjs apply-defaults` (insert-if-absent, never overwrites a company's own setting), without `--allow-company` for the test slug and with `--change-edition` only when the recorded edition differs. The owner step's follow-up is `after the edition repair: <resume command>`. A missing implementation fails when `app_entitlements` exists, while a chain without that table skips the edition. Subscription activation is guarded until `app_subscription_activate` exists. AI billing sets the `WD-<SLUG>` invoice prefix; a missing valid Wassel issuer needs attention.

`EXTRA_FUNCTIONS` adds `hatif-call`, `hatif-contact-sync` and `maqsam-auto-import` to `invite-user` and `delete-user`. Missing function directories are skipped and named in the step detail. Present functions deploy together, except a `maqsam-auto-import` without a `supabase/config.toml` entry deploys separately with `--no-verify-jwt`. Once the file has its entry, the file controls JWT verification.

### Email and existing companies

Resend SMTP uses `smtp.resend.com:465`, user `resend`, sender `app@wassel.re`, bilingual subjects and company-filled templates. A key named `wd-<slug>` is scoped to `sending_access` on verified `wassel.re`; only its ID is stored. When replacing or rotating a key, the order is create new key → successful SMTP PATCH → delete the other same-name keys by ID. A failed PATCH leaves the old keys intact. On the next run, configured SMTP keeps the stored `resendKeyId` when it is still listed, or otherwise the newest listed same-name key, rather than relying on list order.

Both invite and recovery templates use `{{ if .Data.owner }}…{{ else }}…{{ end }}` for owner/team wording and point to Wassel support. The owner invite subject is «منصة وصل لشركتك جاهزة | Your company's Wassel is ready»; team invitations retain the company-named subject. Supabase exposes `auth.users.user_metadata` as `.Data` on recovery too. Before `/recover`, the owner code preserves the existing metadata and merges `owner: true` and the owner's name through `PUT /auth/v1/admin/users/<id>`, so existing logins also receive the owner wording. Owner recovery never says to ignore the email; the team recovery path retains that warning. Both templates use only the design standard's named colours, text of at least 14px, Western digits, and separate RTL Arabic and LTR English fallback lines. `--rotate-email-key` rotates the sender key. Update wording on existing companies separately:

```sh
node scripts/fleet/auth-settings.mjs --slug demo1 --templates --apply
```

Auth-settings always GETs current configuration and prints before/after values for changed fields only. By default it patches only `config/auth-settings.json`'s `settings` keys. Add `--redirects` for `site_url` and `uri_allow_list`; add `--templates` for filled subjects and templates. Without `--apply`, it is a dry run.

Resend a fresh owner sign-in email with:

```sh
node scripts/fleet/owner-link.mjs --slug demo1
node scripts/fleet/owner-link.mjs --slug demo1 --send
```

Owner-link is dry-run by default and fetches a Management API service key only with `--send`. Sending first requires the company's latest production deployment to be READY and its domain to pass the same verification, DNS and certificate checks as onboarding; otherwise it refuses with a clear reason. `--force` deliberately overrides this hosting gate only. Without `--email`, it selects the first active system administrator by `created_at`. Another email must match that roster or the command refuses it. `--replace-owner` explicitly updates the current owner row's email and links the new Auth login.

### GitHub and setup progress

`onboard-company.yml` is manual, limited to 60 minutes with per-slug concurrency, and defaults to dry-run. Both workflows require `GITHUB_ACTOR` and `github.triggering_actor` (passed as `TRIGGERING`) to equal nonempty `FLEET_ALLOWED_ACTOR`. Inputs travel through environment variables. Onboarding runs `npm ci` and uploads only `fleet/companies.json`.

```sh
node scripts/fleet/setup-progress.mjs
node scripts/fleet/setup-progress.mjs --write
```

Setup progress reads each active company's service key through the Management API and calls `app_setup_progress()`. Missing functions mean `not-deployed`; required work open for at least three days is `stuck`. Outside explicit control mode, `--write` keeps its HTTP upsert into `fleet_setup_progress` only with `CONTROL_SUPABASE_URL` and `CONTROL_SERVICE_ROLE_KEY`; otherwise it reports a safe skip. With `FLEET_REGISTRY=control`, it uses `controlRunner()` and `control_private.setup_progress_write` once per successfully read company, replacing that company's rows, including an empty list. The workflow passes `--write`; its hourly schedule stays commented out until the control project exists.
