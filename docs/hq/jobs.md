# Jobs and recruiting — acceptance v1

Authorized scope: Wassel public website and independent wd-control HQ only. Public and HQ production publication, first job, routine design/form choices and in-scope corrections are owner-authorized. No customer-company changes, provider activation, paid spend or marketing sends.

## Product contract

- `/jobs` and `/en/jobs` list published jobs. `/jobs/<slug>` and `/en/jobs/<slug>` are permanent detail/share links with localized raw metadata. Draft jobs return 404 publicly; closed jobs retain their description and show applications closed.
- Default application: name, email, phone, experience, real-estate relationships, basic technical ability, optional profile link, required CV and optional supporting audio/document. No founder, nationality, workplace or city claims. First role: تنفيذي مبيعات وتطوير أعمال لحلول تقنية للقطاع العقاري. SAR 5,000 monthly base plus sales commission, with no percentage invented.
- HQ Jobs: list, create, edit, publish, close, configure bilingual text/long-text/file questions, required flags and supported file types/limits; view persisted submissions, status/notes and private attachments. Published slug is immutable. Optimistic version checks prevent silently overwriting another operator's changes.
- Field identifiers are stable; applications retain the accepted form and job snapshot. Edits do not relabel old answers. Closing a job rejects new submissions at persistence time.
- Separate `hq.jobs.view`, `hq.jobs.manage`, `hq.applications.view`, `hq.applications.manage` permissions, enforced in database functions with existing active-operator and second-factor guard. No anonymous reads of applications, attachments or draft jobs.
- Website talks only to its own server endpoints. A control Edge Function mediates recruiting operations and private uploads. No service key or Supabase calls in website browser code. Existing booking stays independent.
- Files: allowlisted documents/audio/images only; no executable, SVG or HTML uploads. Check declared type, extension, signature and size; private bucket; force download. Explain limits before selection. Application retry retains a random idempotency key and cannot create duplicate submissions. Clear success receipt; no false success after file failures.

## Scenario/evidence matrix

| ID | Journey | Required evidence |
|---|---|---|
| J01 | Arabic/English navigation → listing → detail; share; 390/1024/1440px; RTL/LTR; keyboard | Browser observations, no overflow, raw metadata |
| J02 | Valid application with PDF CV and optional audio → receipt → HQ reopen | Persisted database and private objects; fresh HQ load |
| J03 | Required/malformed/oversized/disallowed upload; service failure/retry | Actionable messages; no partial successful application, duplicate or public file |
| J04 | Draft/closed unknown slug; close while applying | Draft hidden, closed readable, late submit refused |
| J05 | HQ create/publish/edit/close configured fields | Public results reflect persisted HQ state; old snapshots preserved |
| J06 | Anonymous, inactive operator, no view/manage, required AAL2 | Real denial at DB/storage/API boundary, not only hidden buttons |
| J07 | Stale edit and delayed/out-of-order response | Conflict shown; latest state wins visibly |
| J08 | Booking and HQ website requests regression | Existing tests and changed deployed journey |
| J09 | Refresh/retry/reopen and submission receipt | One durable submission; private files match submitted fields |

Use synthetic named fixtures only and remove only those fixtures. Distinguish mocked/local checks from actual live observations. No pass until all applicable real journeys are independently verified.

## Release prerequisites

Preserve HQ website-request source from `claude/hq-website-requests-bbaa1b80` (5edaa30f), absent from main. Reconcile the current control ledger using `scripts/fleet/control-chain.mjs`; take the project release lock for live schema changes. Verify wd-control ref kaosxpbflwxggptcfwyr and each Vercel binding before any external write. Website binding: wassel-website prj_yGUtEhDV3dFQyTkYyaUIiHRpAitJ, team team_3UCVfsGz7gmIizM7AsVfczzW. Verify HQ binding independently.

Three independent GPT-6.1 Sol medium reviewers: UI, workflow, release. Codex-authored changes require all three passes before merge or deploy; all three independently verify every deployment. Retain one review job and decisions; one initial round plus at most two focused rechecks. Before dispatch record readiness, exact SHA/target, fixture access and an absolute call/token ceiling. No reviews dispatched yet.
