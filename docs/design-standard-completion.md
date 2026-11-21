# Design rollout coverage and release gates

The required specification is [design-standard.md](design-standard.md). The design instructions near the start of `AGENTS.md`, and the entry points in `CLAUDE.md` and `README.md`, apply to future sessions. Reuse the shared standard components and preserve business rules, permissions, company branding, calculations and output formats.

This register describes implementation coverage. It is not a deployment certificate. Completion requires all three independent source reviews, normal verification on the exact clean candidate, an authorized TEST deployment and all three independent reviews of that deployed revision. Actual outcomes, immutable verdicts, accepted decisions, source fingerprints and limitations live in the repository's Git-common-directory `review-jobs` store and the existing task handoff. A preview, scanner or compilation result cannot replace those gates.

| Area | Covered journeys |
| --- | --- |
| Shared interface | Fields and validation, visible and searchable choices, dates and times, decimal amounts, lists and row actions, navigation, long task pages, dialogs, confirmations, feedback, files and PDF viewing; keyboard, focus, scroll and responsive ownership. |
| Files and documents | Library, folders, selection, contextual actions, uploads, metadata, permissions, move, duplicate handling, document editing and templates, inline details and full PDF preview return. |
| Settings and account | Workspaces, Members/Roles/Teams, schedules and workflows, company and audit, people and invitations, plans and AI usage, profile and notifications, sign-in and recovery, setup, logs and health. |
| Marketing | Studio and production settings, writer/designer controls, brand and rules, campaigns and placements, ad and ad-set views and filters, results and comments, readiness and organic-publishing interface. Existing provider gates remain in force. |
| Inventory and projects | Projects and units, filters and comparison, details and commercial draft editors, partner observations, reservation progress and file preview, parent-list return and native fullscreen. |
| Finance | Today, costs, bills, payments, payees, exports and controls; original decimal, nullable-limit and output semantics. |
| HR | People and joining, jobs, availability, assignments and cover, time and leave, pay inputs, access requests and settings, including nested records and forms. |
| Legal | Today, requests, agreements and versions, review, obligations, restricted matters, terms and settings; existing review and signature boundaries. |
| Procurement | Today, requests, packages and quotes, orders and deliveries, suppliers, approvals and settings; ordinary prefix autosave, explicit policy review and original amount/rate payloads. |
| Property management | Today, properties, agreements, people, leasing, rent, papers, finance, maintenance, Ejar, imports, settings and the role-specific portal; original histories, issued-file rules and command contracts. |
| Home and reporting | Home/control room, financing, dashboards, cards and key blocks, report/drill/timeline navigation, fresh authorized record return, filters, pagination, focus and scroll. |
| Customer-facing surfaces | Existing public and customer-owned chrome, privacy and broker/share/reservation/rating surfaces. Company branding and existing token, service and permission boundaries are preserved. |

The screen-driver registry and relevant checks in `scripts/product/rendered/` provide the executable scenario inventory. Test the applicable loading, empty, failed/retry, no-access and saved states, including nested editors and records, Arabic/RTL and English where supported, phone and desktop. Check readable labels and values, touch targets, keyboard focus, absence of clipping, original request identity, refused saves, unknown outcomes and return navigation. Use 390 × 844 and 1366 × 900; retain the additional narrow, embedded, PDF and fullscreen checks where registered.

Workspace people changes use the original member, role and team APIs. Default-role membership, scope limits, role aggregation and the Brokers-to-Sales team relationship remain unchanged. Draft recovery is private to the tab and retires across actor/access changes; restoring a draft never writes. Typed destructive confirmations retain their question after refusal, and an acknowledged removal cannot reopen when the member is restored. The long role editor uses the shared reachable phone save bar.

Run `node scripts/product/check-design.mjs`, the affected rendered checks and `node scripts/verify.mjs`. Baseline allowances may decrease only after verification; never raise them, suppress a finding or weaken an assertion. Retained inaccessible, retired and service-gated routes are not authority to activate a feature. Existing documented canvas, full-screen editing-workspace and customer-brand exceptions remain scoped exceptions.

Actual deployment review must follow the approved private reviewer-browser workflow and the task's write authority. Account/profile/member/role/team/settings changes, invitations, signatures, issuance, payments, provider calls and publishing are not implied by a design release. A valid public token or an inventory view may perform business writes merely on opening; inspect its boundary before navigating. Keep intentionally closed finance or provider features closed. Label simulated, isolated and actual observations separately and state any unverified durable outcome.

Code-only releases use the authorized project `scripts/ship.mjs` process. Verify the intended company bindings and the exact deployed revision. Preserve all earlier accepted decisions and review history; reopen a closed finding only with a reproducible regression or new evidence. Record corrections and rechecks within their existing allocation. A customer rollout or moving `release` needs separate authority.
