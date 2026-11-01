# Wassel for Developers

The product Wassel sells to real-estate developers. The audited source revision is recorded in `config/provenance.json`. This repository has fresh Git history, its own Supabase project and its own Vercel project.

## Foundation installed

- Each company has its own Supabase project and its own Vercel project built from this repository; its deployment environment says which (`.env.example`).
- GitHub: https://github.com/wasselre/wassel-developers (private).
- Reviewed baseline installed: 450 application tables, 79 views, inherited functions, constraints, triggers and indexes; all application tables have RLS.
- Configuration only: 43 models, five model groups, seven roles, four profiles, five workflow groups and four marketing content types. Marketing content workflow references were cleared because business workflows are excluded.
- Eleven private, empty storage buckets. No source users, records, conversations, files, credentials or historical migrations were imported.
- Each company's first administrator is provisioned deliberately and recorded as its first system owner in the database. The one-time setup endpoint is permanently closed. No first-user adoption is allowed.
- The app carries the Wassel identity. What a company's customers see carries that company's identity, read from its company profile (Settings → Company profile).

The successful migrations in `supabase/migrations` reproduce the reviewed architecture. PostGIS and pg_trgm live in `extensions`. Browser storage is scoped to the deployment's project. Runtime and deployment guards compare every Supabase URL with `APP_PROJECT_REF` and refuse a missing or different one.

## Initial access and capabilities

Only active users with the approved administrator profile can access application tables in this foundation phase. Inherited policies are retained for later review but assigned to `service_role`; they are not active for browser users. Every client-accessible table also has the restrictive independent-account boundary. Non-administrator onboarding must include a deliberate review and reactivation of the preserved permissions.

The record save, delete, search, conflict-report and interest-timeline entrypoints require the approved administrator. Privileged save/delete implementations live in a private schema. Five reviewed manual file functions (library search, document-type creation, saved views, file roles and folder roles) also require that administrator and run with caller permissions. Other inherited application RPCs remain unavailable to browser roles. Storage is private and requires an approved administrator.

Manual uploads have three fresh generic document types and a generic primary classification; no source file configuration was imported. File metadata, signed downloads, original-image previews and record-link lookups use the caller's own table and storage permissions. URLs expire after five minutes. Public sharing, image transformation and AI/background file enrichment remain disabled. The legacy folder-creation freeze is preserved.

Capabilities have since been switched on one at a time, each by its own config allowlist, which overrides `config/isolation.json`. "Capabilities as configured in code" in [AGENTS.md](AGENTS.md) lists every switch, its gate and whether it is configured on. Handlers and routing middleware reject every other API route. Browser and server network guards permit this application's origin, its own Supabase project and the endpoints each enabled capability allows.

## Development and verification

Claude and Codex sessions follow [AGENTS.md](AGENTS.md) and the [multi-session runbook](docs/session-process.md). Start a reserved sibling worktree with `node scripts/session.mjs start --agent codex --topic <topic> --claim <path> --port <port>`; use `--agent claude` for Claude. Shared session state lives outside Git in `C:/Users/rayan/Claude/app-sessions`. Every release requires an explicit push/deploy request. Code-only changes ship with `node scripts/ship.mjs`; releases with migrations also take the project release lock. Run `node scripts/verify.mjs` for the fast checks, or add `--full` for everything CI runs. The worktree tool does not publish or deploy.

Run `npm ci`, and `npm ci --prefix worker` when working on `worker/`. Copy `.env.example` to `.env.local`: its clearly fake project is what local work and the checks run against. A real project is refused outside production, and server credentials stay outside the browser.

Use Node 24 (`.nvmrc`; CI and Vercel run 24.x); Node 22.12+ within version 22 still works. `node scripts/verify.mjs --full` covers `npm run build`, the tests, both dependency audits, the isolation and service-client audits, and the worker typecheck; CI runs the same checks on every push to `main` and on pull requests. Vercel builds only `main`: the `ignoreCommand` in `vercel.json` skips other branches.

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
