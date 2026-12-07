# Wassel for Developers

The product Wassel sells to real-estate developers. The audited source revision is recorded in `config/provenance.json`. This repository has fresh Git history and its own Google Cloud resources (`docs/deployment.md`).

## How companies run

One codebase runs every company. Each company has its own database stack and app service on Google Cloud in Dammam, and its own address, `companyname.app.wassel.re`. **How code and database changes reach production: [docs/deployment.md](docs/deployment.md)** (Cloud Build since 3 Dec 2026; Vercel, hosted Supabase and Fly.io were cancelled on 6 Dec 2026). The app carries the Wassel identity; what a company's customers see carries that company's identity from its company profile. `fleet/companies.json` lists the companies, and each company's secrets stay in the ignored `.fleet` folder.

| Job | Command |
| --- | --- |
| Create a company from nothing | `node scripts/fleet/new-company.mjs --slug mena --name-en "Mena" --name-ar "..." --owner-email ... --owner-name ...` |
| Check one company's migrations, read-only | `node scripts/fleet/apply-chain.mjs --ref <project ref> --check` |
| Apply migrations to one company | `node scripts/fleet/apply-chain.mjs --ref <project ref>` |
| Release to every company | `node scripts/fleet/rollout.mjs`, then `--continue` once the test company is checked |
| Check one company's roles, read-only | `node scripts/fleet/check-roles.mjs --ref <project ref>` |
| Export a company and rehearse its restore | `node scripts/fleet/backup-restore.mjs --company <slug>` |
| Bring a change from the source repository | `node scripts/product/neutralize.mjs --patch <in> <out>`, then check each migration by hand |

Fleet commands need `SUPABASE_ACCESS_TOKEN` and a signed-in Vercel CLI. A new company still needs one DNS record at Hostinger: `CNAME <slug>.app -> cname.vercel-dns.com`.

**Releases.** The test company follows `main`. Every other company follows `release`, which only `rollout.mjs` moves. It checks every company read-only first: a migration file changed after a company applied it, a record the code does not explain or a database without its record stops it before anything changes. It migrates the test company, reads it back and pauses for a person; `--continue` then migrates each other company, stops at the first one whose database does not match the test company's or whose role checks fail, and finally moves `release` and reads back each company's version. An interrupted run resumes without applying any file twice, and every release is recorded with its decisions. Details: [docs/fleet/releases.md](docs/fleet/releases.md).

**What a company connects itself.** WhatsApp lines (cloud phone and WAHA gateway), Meta assets and bundle.social are per-company values, listed in `.env.example`. Wassel's AI provider keys are shared by owner decision D14 and linked by the fleet onboarding tooling. Until the required connections are set, each feature says so on screen and stays off.

## Product checks

`node scripts/product/check-neutral.mjs` fails on any company's facts in runtime files. `node scripts/product/check-access.mjs` fails on a route, tab or endpoint without a permission. `node scripts/audit-isolation.mjs` fails if a deployment could reach another company's project.

## Development and verification

All user-facing changes follow the [required Wassel design standard](docs/design-standard.md) and the design instructions near the start of [AGENTS.md](AGENTS.md). Read the complete standard before UI work, reuse `src/components/ui/standard/`, and verify the affected phone/desktop journeys and states. Run the static design guard and relevant rendered checks as well as the normal project verification. Automated checks implement only part of the standard; they do not certify the whole rollout or replace independent reviews of the deployed result.

Claude and Codex sessions follow [AGENTS.md](AGENTS.md) and the [multi-session runbook](docs/session-process.md). Start a reserved sibling worktree with `node scripts/session.mjs start --agent codex --topic <topic> --claim <path> --port <port>`; use `--agent claude` for Claude. Shared session state lives outside Git in `app-sessions/` beside the main checkout (currently `/Users/rayyanabanumay/Coding/Projects/Wassel/app-sessions` on the Mac). Every release requires an explicit push/deploy request. Code-only changes ship with `node scripts/ship.mjs`; releases with migrations also take the project release lock. Run `node scripts/verify.mjs` for the fast checks, or add `--full` for everything CI runs. The worktree tool does not publish or deploy.

Run `npm ci`, and `npm ci --prefix worker` when working on `worker/`. Copy `.env.example` to `.env.local`: its clearly fake project is what local work and the checks run against. A real project is refused outside production, and server credentials stay outside the browser.

Use Node 24 (`.nvmrc`; GitHub's CI and Cloud Build run 24.x); Node 22.12+ within version 22 still works. `node scripts/verify.mjs --full` covers `npm run build`, the tests, both dependency audits, the isolation and service-client audits, and the worker typecheck; GitHub runs the same checks on the exact commit of every ship and release before it reaches `main`, and on pull requests (`docs/deployment.md`). Cloud Build deploys only `main`.

Verified on the new project: administrator password sign-in in the browser, configuration reads, denial of anonymous and unapproved accounts, record creation/read/update/delete, private file upload/download and denial of anonymous downloads. Synthetic test records and files were removed. The temporary administrator endpoint returns 410. Public functions use fixed search paths and views use caller permissions.

The security update has 26 passing tests, including optional MFA behavior, Arabic spreadsheet round trips, denial of private URL signing and record-link privacy across models. The SQL checks in `scripts/verify-foundation-permissions.sql`, `scripts/verify-core-workflow.sql` and `scripts/verify-file-library.sql` passed against the bound project: inactive and non-administrator access was denied, editable metadata could not grant access, a synthetic project/portfolio/unit/client/reservation chain updated project totals correctly, and file metadata/search/classifications/saved views worked while unauthorized file RPC calls were denied. SQL checks roll back their fixture changes. A disposable browser upload, metadata edit and private download were also verified.

The offline schema generator accepts only the approved capture and writes reviewed SQL; it does not access either company's database. The capture and administrator credentials are held outside Git. Do not fetch business records from the source project or import its environment files.

## Marketing workspace

The daily marketing workspace at `/m` has three sections: Campaigns, Content & Tasks, and Organic Publishing. Projects are loaded in pages without a portfolio cap. Monthly planning is optional; preserved advanced and legacy routes remain available for history.

Campaigns use editable presets and a review step. Content pins a versioned, type-specific five-stage path: Brief, Writing, Writing Review, Production, and Final Approval. The writer confirms the caption; review changes open a new round; production uses private canonical files. Final approval retains the caption and file evidence. Revisions preserve earlier approvals and cancel unsent executions. Existing grouped tasks advance together; opening a new revision of an approved historical group requires the existing group workflow.

Organic calendar/list entries retain separate destination and account identities, Riyadh scheduling, approved evidence, rescheduling and cancellation. Provider success requires actual external evidence. The new execution requests remain visibly blocked: connecting accounts alone is insufficient. Independent Meta/social/AI accounts, adapters for this queue, capability review, reconciliation and live provider verification are still required. No worker, campaign activation, paid spend or social publishing has been enabled by this change.

The two marketing migrations were applied only to the bound Alkhoyool project. `scripts/verify-marketing-workspace.sql` checks campaign/stage retry identities, required writing, changes, files, final evidence, separate destinations, revisions and access denial in a rolled-back transaction. There are 30 passing unit tests. Browser verification covers the five stages and a private production upload; the current administrator-only foundation permissions still apply.

## Later activation

- Auth settings are applied and verified through the Management API: public sign-ups are disabled, the site URL and exact recovery redirects use the independent deployment, new passwords require 12 characters, and leaked-password protection is enabled. `config/auth-settings.json` records the non-secret settings; the site URL and redirects follow `APP_ORIGIN`. Existing administrator password sign-in still works. Two-step verification is optional, per the owner's preference; administrators who enroll must verify their second factor when entering administrator areas. The current password was not changed.
- Review and enable permissions for additional users and core API-backed features individually.
- Configure WhatsApp, email, social, AI, mapping and background workers using independent accounts and secrets.
- Dependency updates include Tiptap 3.31.4, jsPDF 4.2.1, official SheetJS 0.20.3, Vite 7.3.6, Vitest 5.0.3, React Router 7.18.4 and Tailwind 4.3.3. ExcelJS keeps version 4.4.0 with a tested UUID 11.1.1 override; only its UUID v4 API is used. Existing component CSS and the brand theme are preserved. Supabase packages are pinned. Both dependency audits report zero findings as of 2026-10-05.
- Review inherited performance advisories before significant data growth; parked legacy policies and unused indexes are intentionally preserved.
- Add the company's domain when ready.

The Alkhoyool organization is on **Pro**, as explicitly requested by the owner. No subscription-plan change is pending.
