# Local verification — 6 October 2026

Base: `c243a457a7169cf6fd5d2b3ea34d0d6d93d67360`. Worktree: `whatsapp-structure-e7f1b59d`, branch `codex/whatsapp-structure-e7f1b59d`.

| Check | Result |
| --- | --- |
| Repository `verify-session.ps1` | Passed: production build, API/worker typechecks, isolation/service-client checks, 49 tests, 8 session-tool tests, zero dependency vulnerabilities in app and worker |
| Actual new migration in disposable PGlite | 8 scenarios passed, including blank phone, versions, permissions, forbidden activation and matching verified inbound identity |
| Proxy transport with fake upstream | Passed: authentication, own-session routes, encoded chat IDs, server-only key, foreign/admin/traversal rejection, TLS, redirect denial and safe errors |
| Focused gateway/webhook tests | 15 passed; included in repository test total. Failed processing remains retryable; retry after message persistence still processes the Sales event |
| Existing Sales actual-migration regression | All 33 scenarios passed locally with synthetic data |
| Desktop browser | Actual setup component: blank-phone save succeeds, malformed phone shows Arabic validation, pairing remains disabled |
| Mobile browser | Arabic and English at 390×844; measured content width 380, no horizontal overflow; screenshots captured |
| Final source isolation audit after documentation | Passed: 1593 files, 117 guarded API entries, no scheduled jobs |

The build retained its existing large-bundle warning. A browser extension subsequently blocked an optional final English re-save/add-line exercise; those additional UI actions were not completed. The recorded mobile screenshots precede the final change that clears old-language notices on language switch. Draft creation, versions and permissions were verified independently through the actual local migration.

No remote database, gateway, storage, Vercel deployment, provider pairing or outbound sending was performed. Migration `20261006060242` is pending and unapplied. No release lock was acquired. The development fixture used only in-memory synthetic data. Own development server on port 5187 was stopped after screenshots; the local handoff worktree and reservations remain retained.

See [structure and connection procedure](structure.md) for the source audit, future independent setup inputs and activation boundaries. Screenshots are local preview evidence, not a connected-number claim.
