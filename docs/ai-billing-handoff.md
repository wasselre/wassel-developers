# Client AI usage and billing: handoff to Codex

Date: 2026-11-04.

## Read first

Read `docs/ai-billing.md` before changing anything. It is the operating guide and includes the existing **Not done, and why** list. Also read `docs/session-process.md` and `AGENTS.md` for the session and release rules.

This document records the remaining findings from review round 6. It does not replace the operating guide or the owner's approved plan: https://claude.ai/artifact/TNnL3Yw68MHRzSxHRZgEL2.

## Scope and owner decisions

This is **Client AI usage and billing** for Wassel for Developers, repository `wasselre/wassel-developers`.

The owner has decided:

- Wassel holds every AI key, with one Anthropic workspace per company.
- Margin is 30%; the exchange rate is 3.75 SAR per USD; VAT is 15%.
- The base plan includes a SAR 300 monthly allowance. The ceiling equals the allowance by default, and company admins may raise it.
- Unused allowance does not carry over. Use beyond the allowance is invoiced monthly.
- Invoices are ready for any invoicing tool. None is connected, and no ZATCA tool has been chosen.
- Moyasar card payments are built but switched OFF.
- Alerts are in-app and by push, never WhatsApp.

## Current state

- Worktree: `D:/Claude/app-worktrees/ai-billing-b181b44c`
- Branch: `claude/ai-billing-b181b44c`
- The worktree is clean and everything is pushed.
- `origin/main` is `a3c3a87ee371d9e800d207958fd51dda3eac5b98` (`AI billing: fixes from the fifth independent review`).
- The release lock is released.
- The session board entry is `handoff` and retains its claims.

Codex should resume this same worktree and mark the session active:

```sh
node scripts/session.mjs status --status active --note "Codex resuming AI billing handoff."
```

Codex must take its own release lock for a migration release. Follow the claim and reservation rules in `docs/session-process.md` before editing.

### TEST company only

- App: https://wd-test-wassel1.vercel.app
- Deployed revision: `a3c3a87ee371`
- Supabase ref: `rcuynkyurmclemfbccvj`. Its hosted project is deleted: TEST runs on its own stack in Dammam, at https://test.app.wassel.re, and the ref is still its id.
- Live smoke and role checks passed after the last migration below.

Applied migrations, each recorded in `fleet.applied` with its release id:

| Migration | Release id |
| --- | --- |
| `20261103800000_ai_billing_core.sql` | Unknown |
| `20261103800100_ai_budget_waits.sql` | Unknown |
| `20261104300000_ai_billing_fixes.sql` | `ai-billing-fixes-12d99969b378` |
| `20261104500000_ai_billing_notices.sql` | `ai-billing-notices-3c06f36ecf27` |
| `20261104700000_ai_billing_operator.sql` | `ai-billing-operator-355bc57e03ad` |
| `20261104800000_ai_billing_contact.sql` | `ai-billing-contact-9444d5196dd1` |
| `20261104980000_ai_billing_handoffs.sql` | `ai-billing-handoffs-a3c3a87ee371` |

The test company is not configured for real billing: it has no Wassel support contact, no Wassel issuer or buyer invoice details, and no recorded Anthropic workspace or spend limit. Therefore this command exits 1:

```sh
node scripts/fleet/ai-report.mjs --slug test
```

That is missing Wassel operator setup, not a code defect. It needs real details from the owner and the operator flows in `scripts/fleet/ai-billing.mjs` (`configure …`) and `scripts/fleet/ai-keys.mjs` (`--slug test`). Do not invent company details or put secrets in the repository.

### MENA is untouched

- App: https://wd-mena-wassel1.vercel.app
- Supabase ref: `dcxgqapdrcxsgflyucdh`. Its hosted project is retired and never used (it may be deleted): MENA has left the fleet. It is no longer in fleet/companies.json and is marked removed in Control's registry.
- Deployed revision: `8f97a5d625a9`, from the `release` branch.
- It has no AI billing.

Do not touch Mena. Releasing to Mena requires the OWNER's explicit go, followed by `scripts/fleet/rollout.mjs`.

## Review status and UI access

The owner's review rule is in `D:/Coding/Docs/FEATURE-REVIEW.md`: after EVERY deployment, run three independent reviewers in fresh contexts (UI, business workflow, and release verification), fix in-scope findings, redeploy, and review again. Never self-certify. Missing access remains BLOCKED/unverified.

Six rounds have run. Round 6 reviewed `a3c3a87`:

- UI reviewer: **PASSED**, with low findings only.
- Business-workflow reviewer: **CHANGES_REQUIRED**.
- Release verifier: **CHANGES_REQUIRED**.

There is no signed-in session for the test company. Do not create accounts, mint sessions, or guess/reset passwords. Check screens through the development preview at `src/dev/aiUsagePreview.tsx`, served by Vite as `/ai-usage-preview.html`. Start a separate server on a reserved port:

```sh
npm run dev -- --port <reserved-port> --strictPort
```

## Part A: database and operator scripts

Use one NEW migration. Version `20261104990000` is already taken by `marketing_workspace_fixes`. Check `supabase/migrations` in every worktree and on `origin/main`, then choose the next free version. A shared version stops the fleet chain.

For every function redefinition, start from its newest definition in the newest earlier migration and change only the intended behavior. Wrap the migration in `BEGIN; … COMMIT;`, preserve `SET search_path` on `SECURITY DEFINER` functions, never raise SQLSTATE `40001` or `40P01`, and use the existing `WS4xx` refusal codes.

### N1 (medium, must fix): linked tax invoices need a credit-note guard

An invoice whose tax invoice is linked (`connector_status = 'sent'` with `connector_url`) can currently be voided and reissued. Wassel could therefore issue a second tax invoice for the month without a credit note.

Change `app_ai_invoice_void` (newest definition in `20261104300000_ai_billing_fixes.sql`) to refuse such an invoice with `WS409` until a credit-note reference is recorded.

Required changes:

- Add `credit_note_ref`, `credit_note_url`, and `credit_note_at` to `app_ai_invoices`.
- Add a service-only setter for the credit-note details.
- Add this operator command:

  ```sh
  node scripts/fleet/ai-billing.mjs void --invoice <number> --reason "..." --credit-note <ref> [--credit-note-url <https>]
  ```

- Include the credit-note fields in `app_ai_invoice(uuid)` (newest definition in `20261103800000_ai_billing_core.sql`) so the page can label the cancellation.
- Add a fleet-position list of voided invoices that have a tax invoice but no credit note.
- Make `void` print the tax-invoice link it cancels.

The exact correction process is an owner/accountant decision. Ship the guard first.

### N2: allow later invoice export

A reissued invoice, or one whose export failed, can never be exported: `ai-statements.mjs` exports only during `--close` and skips closed months.

- Add:

  ```sh
  node scripts/fleet/ai-billing.mjs export --slug s --invoice <number>
  ```

  It must write the same file and record the same `pending` status as `ai-statements --connector file`.

- Accept `--connector file` on `void --reissue` and `reissue`.
- Make `ai-report.mjs` name the export command for invoices in `not_connected` or `failed` state.

### N3: report the actual maximum extra for the current month

`max_extra_sar` in `app_ai_usage` (newest definition in `20261104700000_ai_billing_operator.sql`) uses the current ceiling. After a raise and then a lower in the same month, the page can say “at most 300” while 501.45 is already due.

For the current month, use:

```sql
greatest(<extra so far>, coalesce(s.ceiling_sar, allowance) - allowance, 0)
```

### N4: clear budget waits after a ceiling raise

After an admin raises the ceiling, waiting queues retain their wait. Client summaries can wait for up to 10 minutes and still say “ask to raise it.”

When `app_private.ai_ceiling_changed` (newest definition in `20261104500000_ai_billing_notices.sql`) reopens the month, clear waits only for rows waiting on `budget_reached` or `budget_tight`:

- `app_client_summary_queue`: `waiting_for = NULL, next_at = now()`
- `file_enrichment_jobs`: `waiting_for = NULL, not_before = NULL`
- `mos_writing_jobs`: `waiting_for = NULL, run_after = now()`

Also make `app_client_summary` report the live result of `app_private.ai_budget_closed('client_summary')` instead of a stale stored reason.

### N5 (medium, raised by both reviewers): make plan-change notices unique

The key `ai_plan:<plan>:<start>:<ceiling>` in `app_ai_billing_configure` (newest definition in `20261104980000_ai_billing_handoffs.sql`) repeats for base → X → base → X. The third change is silent, and the open notice names the wrong plan.

- Key each notice by the settings `version`.
- Close earlier unread `ai_plan:` notices when sending a new one.
- Add exactly the base → X → base → X sequence to `scripts/test-ai-billing-database.mjs`.

### N6: expose blocked runner usage to Wassel

The runner safeguard alert in `app_private.ai_usage_bill` says “Wassel has been told,” but nothing tells Wassel.

- Add a count of this month's `bill_class = 'blocked'` rows to `app_ai_fleet_position`.
- Make `ai-report.mjs` list that count and exit 1 when action is needed.
- Word the alert truthfully: “It is not charged, and Wassel's AI report lists it.”
- Restore the database test's exact assertion of one open `ai_runner_blocked` alert; it was weakened to “exists.”

### Release verifier: reject non-text contact values

A stored non-text contact such as `{"email":5}` still counts as set.

In `support_set` and in the contact built for pause notices (`ai_breaker_observe`), check:

```sql
jsonb_typeof(... -> 'email') = 'string'
```

Apply the equivalent type check to `phone`.

### N8: validate operator options and contact values

The option reader in `ai-billing.mjs` accepts the next flag as a value. For example, `--support-email --support-phone +966…` stores `--support-phone` as the email for every company.

- Refuse option values starting with `--`.
- Require an `@` in an email and a digit in a phone.
- Apply the validation both in `scripts/fleet/ai-billing.mjs` and in `app_ai_billing_configure`.

### Add two owner decisions to the guide

Add these to the owner-decision list in `docs/ai-billing.md`:

1. How an issued tax invoice is corrected: credit note, then reissue.
2. Whether a raise followed by a lower in the same month should still let the month be invoiced up to the higher ceiling. It does today.

## Part B: screens

These changes need no database changes. Relevant files:

- `src/pages/Settings/AiUsagePage.tsx`
- `src/pages/Settings/AiInvoicePage.tsx`
- `src/components/AiCostConfirm.tsx`
- `src/lib/aiUsage/client.ts` and its test
- `src/pages/Followups/components/ClientContextCard.tsx`
- `src/pages/Marketing/studio/LearnPage.tsx`

Keep every visible string bilingual through each file's existing localization helper. Preserve RTL behavior and write invisible characters as escapes, not raw characters.

### A: correct provider-limit ceiling advice

Above Wassel's provider limit, the advice currently says “pauses at about 360, not 600” and then “AI pauses at 600 each month.” Change the second sentence to “Once Wassel raises it, AI pauses at …” in both English and Arabic.

### B: clear stale ceiling errors

Clear the ceiling error and `aria-invalid` when the field changes.

### C: keep the support contact on one line

Use no-break spaces inside the phone in pause text and provider notes so the contact stays on one line. Write U+00A0 as `` in TypeScript.

### D: remove a contradictory approximation

In the cost dialog, drop “About” / «نحو» before an amount shown as “under …”.

### E: Arabic wording corrections

- Use «فوق المشمول», not «فوق المخصص».
- Use «قراءة منشور واحد وإيجاد نوعه» for one post.
- Use «لهذه الميزة», not «لهذه الخاصية», in the summary card.

### F: localize save refusals

Map “Permission required…” save refusals to both languages. Keep “Not saved: …” with a full stop on mapped refusals.

### G: show the range for an invalid typed ceiling

For an out-of-range typed ceiling, show the allowed range instead of the ceiling advice.

### H and N7: waiting state in the summary card

- Keep “Up to date as of …” next to the waiting text.
- Give `hourly_cap` its own sentence: it resumes by itself within the hour.
- Give any other reason a neutral “not available right now.”
- Make the line `role="status"`.
- Poll slowly while waiting so a raised ceiling appears without reopening the card.

### N1 page: label a cancelled linked tax invoice

A voided invoice whose tax invoice was linked must not show “Open the tax invoice.” Label it cancelled and show the credit note when recorded.

### Optional UI preferences

- Give the ceiling “Change” link a 44px touch target.
- Put `dir="ltr"` on the number field so a negative number reads “-5” in Arabic.

## Verification and release procedure

Pushing `main` and applying live migrations require the owner's release request. That authorization was given for the TEST company only. See `docs/session-process.md` for the authority, lock, verification, and recovery rules.

1. Commit the intended changes, then take the release lock and preserve its token:

   ```sh
   node scripts/session.mjs lock --note "AI billing round-6 fixes; TEST only."
   ```

2. Fetch and inspect `origin/main`, rebase as required by the session process, review the final diff, and run:

   ```sh
   node scripts/verify.mjs --full
   ```

   `npm audit` fails from before this work. Under machine load, some unrelated test files time out or PGlite runs out of memory. Rerun those files alone before treating them as failures:

   ```sh
   npx vitest run --no-file-parallelism <files>
   ```

3. Run the whole migration chain against local PGlite. This is the main safety net for the SQL and must pass:

   ```sh
   node scripts/test-ai-billing-database.mjs
   ```

4. On the test company only, perform a rolled-back trial of the new migration, then run:

   ```sh
   node scripts/fleet/apply-chain.mjs --ref rcuynkyurmclemfbccvj --check
   node scripts/fleet/apply-chain.mjs --ref rcuynkyurmclemfbccvj --release ai-billing-<name>-<sha12>
   node scripts/fleet/check-roles.mjs --ref rcuynkyurmclemfbccvj
   ```

   Also run a rolled-back live smoke and a read-only proof query. These steps need `SUPABASE_ACCESS_TOKEN`.

   The previous session kept helper scripts outside the repository in:

   `C:/Users/rayan/AppData/Local/Temp/claude/D--Claude-wassell-claude-code--claude-worktrees-property-management-workspace-088d13/49522388-6f29-4c0c-9be0-3bc16a47fed5/scratchpad/`

   - `with-token.mjs`: runs a script with the token in its environment.
   - `ai-trial.mjs`: sends migrations plus `ai-trial-smoke.sql` in a transaction that always rolls back.
   - `live-smoke.mjs`: live smoke helper.
   - `ai-landed-7.mjs`: landed-state proof helper.
   - `fn-diff.cjs`: diffs every function a migration redefines against its previous definition.

   Read any helper before use and never print the token.

5. Push and verify TEST production:

   ```sh
   git fetch origin main
   git push origin HEAD:main
   curl -s https://wd-test-wassel1.vercel.app/api/version
   ```

   Wait until `/api/version` shows the new SHA; Vercel can queue for minutes. Update the board, unlock with the returned owner token, then run all three independent reviewers against that live revision.

## Traps that already cost time

- PL/pgSQL reads an `IF`/`ELSIF` condition up to the first `THEN`. A bare `CASE … END` inside it is a syntax error that may appear only when the function runs if `check_function_bodies = off`. Nest `IF`s or parenthesise the `CASE`. Keep `check_function_bodies` ON when every function is PL/pgSQL.
- When redefining a shared function, search all migrations and start from the newest definition. Change only what you intend and diff the result.
- `resetMonth` in `scripts/test-ai-billing-database.mjs` now resets `plan_key = 'base'` and `margin_pct = 30`. New checks must not leak state into later checks.
- `worker/src/studioWriter/studioWriter.test.ts` bans the company name in Studio pages.
- `scripts/product/check-neutral.mjs` flags IBAN-like strings. Use `TEST-IBAN` in fixtures.
- Write invisible characters as escapes: U+2068/U+2069 as ``/`` in TypeScript and `chr(8296)`/`chr(8297)` in SQL; U+00A0 as `` in TypeScript and `chr(160)` in SQL.

## Coding by Kimi

On 2026-11-04, the owner told Claude to send remaining coding to the Kimi coder on its newest model, `kimi-k3.1-pro`, listed by:

```http
GET https://api.moonshot.ai/v1/models
```

Round 5 and 6 code was written that way. `scripts/kimi-code.sh` lives in the CRM repo. A copy adapted to this worktree is in the scratch folder above as `kimi-dev.sh`, with its brief in `kimi-dev-brief.md`.

Kimi cannot run node/npm/vitest and cannot read files outside the repository, so its specification must be inline and the session owner must run every test. Whether Codex keeps using Kimi is for the owner to decide.

## Evidence

Reviewer probes and smoke evidence from rounds 5 and 6 are in the scratch folder above:

- `probe/`
- `rv5/`
- `rv6/`

## First steps for Codex

- [ ] Read `docs/ai-billing.md`, this handoff, `docs/session-process.md`, and `AGENTS.md`.
- [ ] Resume this worktree and mark the session active; keep its claims and reserve any new files or database objects.
- [ ] Re-read the round-6 findings above; round 6 is not accepted.
- [ ] Check every worktree and `origin/main`, then choose the next free migration version after `20261104990000` was found taken.
- [ ] Implement Part A in one new migration plus its operator scripts and tests.
- [ ] Implement Part B without database changes.
- [ ] Run the focused tests, `node scripts/test-ai-billing-database.mjs`, and `node scripts/verify.mjs --full`; investigate loaded-machine failures as described above.
- [ ] Release to TEST only under the owner's existing TEST authorization and the release lock.
- [ ] Run the three independent reviewers on the deployed TEST revision, fix in-scope findings, redeploy, and review again.
- [ ] Do not touch Mena unless the owner explicitly approves that release; then use `scripts/fleet/rollout.mjs`.

## Recovery addendum — 2026-11-04

**RECOVERY STARTUP checkpoint — 2026-11-04, not latest status.** The historical statements above that the worktree was clean and pushed, the original release lock was released, the session was in handoff, and no signed-in TEST access existed were not verified when written. Startup recovery evidence instead found the original release lock still owned and signed-in TEST access available. At that startup checkpoint, the release remained pending: migration `20261104995000_ai_billing_corrections.sql` had been applied nowhere, and the code changes remained local. Those were startup findings, not the latest status; the checkpoint itself recorded no test run, migration application, deployment or release.

**VERIFIED subsequent fact — 2026-11-04:** migrations `20261104995000_ai_billing_corrections.sql` and `20261104999000_ai_billing_support_shape.sql` were both applied to TEST `rcuynkyurmclemfbccvj`; the last verified live commit is `86af8e5d17568ac7ae47f5a2d1c2b401e1523261`. Follow-up UI read-lifecycle/focus/history corrections are under independent review and are NOT yet deployed. This is an explicit dated checkpoint, not a forever-current claim: final current state must be verified using Git, `/api/version`, the official session board and the operator's own progress at `D:/Coding/Projects/Wassel/evidence/codex-recovery-20261104/progress/ai-billing.json`.

## Studio model switches — 2026-11-16

Live now, without a switch (RT-02 and RT-05, not R8): ten Studio calls that ran at the API's default `high` effort now run at low or medium (writer `profile_describe`, `fact_check`, `profile_arabic`; designer `picture_read`, `building_check`, `design_read`; brochures `page_read`, `digest`, `picture_read`, `fix_numbers`), and every Studio hold is sized to its model instead of the fixed $0.15: about $0.65 and up for profile and design grouping and the brochure page types (about SAR 2.5 and up with the margin), $0.32 and up for the brochure write and the writer's profile build, $0.16 and up for the writer's write. A low wallet now waits at those steps; the cheap reads hold less.

Five model switches are prepared, all off: `factCheckOnHaiku` (studio-writer.json), `pictureReadOnHaiku` (studio-designer.json, also the brochures' picture reads), `buildingCheckOnHaiku` (studio-designer.json), `pageReadOnHaiku` and `writeOnOpusMedium` (studio-brochures.json). Each needs an owner-approved test on the TEST deployment before it is turned on (ai-rethink.md R8). Samples, pass rules, cost caps and how to turn one on: `docs/ai-billing.md`, "Turning on a Studio model switch".
