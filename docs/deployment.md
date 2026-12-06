# How deployment works (since 3 Dec 2026: Google Cloud, Dammam)

**Read this before any push, deploy or release.** Wassel no longer runs on Vercel or hosted Supabase. Both subscriptions
were cancelled on 6 Dec 2026, as was Fly.io. Anything in this repository that still says "Vercel deploys main" (for
example `vercel.json`, older docs) describes the old setup. This page wins.

## Where everything runs

All of it is in Google Cloud, region `me-central2` (Dammam), on the billing account of CNTXT (Google's Saudi partner).

| What | Address | Google project | Runs on |
|---|---|---|---|
| Test company app (test.app) | https://test.app.wassel.re | `wassel-wd-test` | Cloud Run service `test-app` |
| Test company database, sign-in, files | https://test-data.app.wassel.re | `wassel-wd-test` | Supabase's self-run stack on server `wd-test-supabase` |
| HQ (Wassel's control room) | https://hq.wassel.re | `wassel-wd-control` | Cloud Run service `hq` |
| Control database | https://control-data.app.wassel.re | `wassel-wd-control` | Supabase's self-run stack on server `wd-control-supabase` |
| Website | https://wassel.re | `wassel-web` | Cloud Run service `website` (repo `wassel-website`) |
| Connect relay (Google Ads and other sign-ins) | https://connect.wassel.re | `wassel-web` | Cloud Run service `connect-relay` |
| Builds, app images, DNS, archive | none | `wassel-ksa-shared` | Cloud Build, Artifact Registry `apps`, Cloud DNS, bucket `wassel-ksa-archive` |

There are no customer companies on Google yet. The test company is the only company. **Before the first customer:** the
release path for customers (the `release` branch, `scripts/fleet/rollout.mjs`, `docs/fleet/releases.md`) still uses the
old hosted Supabase, Vercel and Fly tokens and GitHub Actions. It has to be rebuilt for Google first: one build per
customer that follows `release`, with the same deploy gate, and `rollout.mjs` applying migrations over the IAP tunnel.

The server files live in the `wassel-re/wassel-infra` repository (Terraform), not here.

## Code: a push to `main` deploys by itself (Cloud Build)

Google **Cloud Build** watches this repository through its GitHub app. A push to `main` starts the matching trigger in
`wassel-ksa-shared`. Each build runs as `deployer@wassel-ksa-shared`.

| Trigger | Starts when `main` changes in | Build file | Deploys |
|---|---|---|---|
| `test-app-main` | any file | `cloudbuild/app.yaml` | `test-app` (test.app) |
| `hq-main` | `control/app/**`, `server/**` (hq, app, build, health), `cloudbuild/hq.*`, the HQ build scripts and bindings, `package*.json` | `cloudbuild/hq.yaml` | `hq` (HQ) |
| `connect-relay-main` | `infra/connect-relay/**`, `server/relay.ts` and the shared server files, `cloudbuild/relay.*`, `package*.json` | `cloudbuild/relay.yaml` | `connect-relay` |
| `website-live` (repo `wassel-website`) | branch `codex/jobs-public-20261117`, **then waits for an approval** in Cloud Build | `cloud-run/cloudbuild.yaml` | `website` |

What one build does (`cloudbuild/app.yaml`):

1. Reads the company's public keys from Secret Manager (nobody types them).
2. Builds one image for that company only.
3. Tests the image inside the build: every route loads, the server starts, and `server/smoke.mjs` checks `/api/version`.
4. Pushes the image to Artifact Registry in Dammam.
5. Deploys a new Cloud Run revision.

**A failed build changes nothing:** the previous version stays live. A build takes about 3–5 minutes and costs about $0.12.
Dammam has no free build minutes.

**What you see on a GitHub commit:**

- `test-app-main`, `hq-main`, `connect-relay-main (wassel-ksa-shared)`: these are Google's builds.
  - Green: built and live.
  - Red: the build failed, so nothing changed.
  - Grey "neutral" ("Changed files did not match file filter"): that app wasn't touched, so it wasn't rebuilt. This is normal.
- `Vercel – …` statuses: leftovers from the cancelled Vercel setup, safe to ignore. They stop once the Vercel GitHub app is removed from the `wasselre` account.
- GitHub Actions (`checks`, `rendered`): switched off on 6 Dec 2026, because the account's Actions billing is blocked. Run the same checks locally instead.

**HQ redeploys on shared files.** `hq-main` also starts when `package.json`, `package-lock.json` or the shared
`server/` files change. So a dependency update for the app restarts and rebuilds hq.wassel.re too, even with no HQ
code change. Ask before changing `package*.json`, `server/**` or `control/app/**`, and check https://hq.wassel.re after
such a push.

Other branches and pull requests do not deploy. GitHub Actions doesn't run for now (the account's billing). So before a
merge, run the checks locally (`node scripts/verify.mjs`, `--full` for big changes) and list them in the pull request.

### Shipping code (no migrations)

`node scripts/ship.mjs` still works the same way: it rebases, checks, pushes `HEAD:main` and waits for production to
serve the commit. Give it the test company's address:

```sh
APP_ORIGIN=https://test.app.wassel.re node scripts/ship.mjs
```

If production doesn't show your commit within 15 minutes, look at the build (not Vercel):

```sh
gcloud builds list --region=me-central2 --project=wassel-ksa-shared --limit=5
gcloud builds log <BUILD_ID> --region=me-central2 --project=wassel-ksa-shared
```

`curl https://test.app.wassel.re/api/version` shows the live commit. For HQ, it's `https://hq.wassel.re/version.json`.

## Database changes (migrations): never automatic. Apply first, then push

A push never touches a database. Migrations are applied by hand, **before** the code that needs them reaches `main`:

1. Take the release lock (`node scripts/session.mjs lock --note <what>`), as AGENTS.md says.
2. From a clean checkout of the exact commit, apply the chain to the stack:
   - Test company: `scripts/fleet/apply-chain.mjs`.
   - Control: `scripts/fleet/control-chain.mjs`.

   Both reach the stack's database through Google's private tunnel (`scripts/fleet/lib/directDb.mjs`, `gcloud compute ssh
   --tunnel-through-iap`). This needs a Google login with access to that project.
3. Check the result: the chain's ledger, plus a real call on test.app.
4. Merge or push to `main`, so Cloud Build deploys the code.
5. Release the lock.

**The deploy gate (6 Dec 2026).** The build checks the order for you. Its `chain-check` step runs after the image is
built, tested and pushed to the registry, and before the deploy. It sends every file name in `supabase/migrations` to the company's database
(`public.app_chain_missing`, through the public data address with the public key). If any is missing from the chain
ledger (`fleet.applied`), the build stops with the list and nothing is deployed. The same happens if the database
can't be asked. Then apply the listed migrations with `apply-chain.mjs` and rerun the build (this builds whatever `main` is now,
not the exact failed build):

```sh
gcloud builds triggers run test-app-main --branch=main --region=me-central2 --project=wassel-ksa-shared
```

The reverse slip is still yours to avoid: a migration applied to TEST whose code never reaches `main` makes the next
`apply-chain` stop. Apply right before the push, never long before.

**One release at a time (until there is a shared lock).** `node scripts/session.mjs lock` only stops releases on the
same computer. Two people now release to TEST: Rayyan's Mac and Saad's PC. Until a shared lock exists, say in the
team chat before a migration release ("releasing <what> to TEST") and wait for the other side's OK. Say again when it's
done. Code-only pushes don't need this.

The old hosted refs (`rcuyn…`, `kaosx…`, `dcxgq…`) are deleted. The fleet tools refuse them (`DELETED_HOSTED` in
`scripts/fleet/lib/supabase.mjs`). Never point a tool at `*.supabase.co`.

**Edge Functions** aren't deployed by Cloud Build either. They're copied onto the stack with
`scripts/fleet/stack-functions.mjs` (`--control` for Control), never with `supabase functions deploy`. See `docs/cloud-run.md`.

## Server and settings changes

- **Cloud Run settings and secrets** (environment variables, keys): in Google Cloud (Cloud Run → service → Edit) or
  in the trigger's substitutions. Secret values live in Secret Manager in the company's project. Never put a value in
  the repo.
- **Servers, front doors, firewalls, DNS:** Terraform in `wassel-re/wassel-infra` (`stacks/wd-test`, `stacks/wd-control`,
  `stacks/web`, `dns`). Run `scripts/tf.sh <dir> plan` first; an apply needs the owner's yes.

## Rolling back

Code: send traffic back to the previous revision. It takes seconds and doesn't need a rebuild:

```sh
gcloud run revisions list --service=test-app --region=me-central2 --project=wassel-wd-test --limit=5
gcloud run services update-traffic test-app --to-revisions=<previous-revision>=100 --region=me-central2 --project=wassel-wd-test
```

Then revert the commit on `main`. **Pinned traffic stays pinned:** later builds create revisions but don't go live until
you run `gcloud run services update-traffic test-app --to-latest --region=me-central2 --project=wassel-wd-test`.

Migrations: there is no automatic undo. Write a new, backward-compatible migration. The stacks have backups (pgBackRest
change log, nightly dump, 4-hourly disk snapshots) for real accidents. Restoring one needs the owner's yes.

## What changed from Vercel, in one table

| | Before (until Dec 2026) | Now |
|---|---|---|
| Who builds and deploys | Vercel, on every push to `main` | Cloud Build triggers in `wassel-ksa-shared`, on every push to `main` |
| Where the app runs | Vercel functions, Mumbai (`bom1`) | Cloud Run, Dammam |
| Database | Hosted Supabase, Mumbai | Supabase's self-run stack on our own server, Dammam |
| Settings | Vercel project environment | Cloud Run service settings + Secret Manager |
| Logs | Vercel dashboard | Google Cloud Logging (Cloud Run → service → Logs) |
| Rollback | Vercel "Promote" | `gcloud run services update-traffic` |
| Preview deployments | Every branch | None; test locally, then `main` goes to the test company |
