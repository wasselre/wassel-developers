# Client AI: use, limits and billing

Owner approval, 2026-11-03: build the whole plan (https://claude.ai/artifact/TNnL3Yw68MHRzSxHRZgEL2), all three phases at once. Decisions: Wassel holds every AI account and each company gets its own key and Anthropic workspace (a client never brings a key); 30% margin; 3.75 SAR to the dollar; 15% VAT; base plan allowance SAR 300 a month; at the allowance AI pauses unless an admin raised the ceiling; unused allowance does not carry over; invoices ready for any invoicing tool; card payments through Moyasar.

Migrations `20261103800000_ai_billing_core.sql` (prices, settings, the monthly counter, holds, breakers, alerts, month close, invoices, payments, the runner refused), `20261103800100_ai_budget_waits.sql` (queues wait for AI budget) and `20261104300000_ai_billing_fixes.sql` (from the independent review: a raised ceiling reopens the month with alerts of its own; never invoiced above the ceiling the admins approved; a call of unknown cost is never billed; Wassel is alerted when a key or provider account fails; no invoice without Wassel's and the buyer's details; void and reissue; statements for viewers) and `20261104500000_ai_billing_notices.sql` (from the second review: no alert in the company's own database for a key or account fault; money in notices to the halala; an invoice's notice opens it and closes once it is paid or voided; a raised ceiling closes the old ceiling's notices; "too little left" apart from "ceiling reached") and `20261104700000_ai_billing_operator.sql` (from the third review: Wassel's provider limit, workspace and support contact kept in the company's database; a plan change told to the company; Anthropic's usage-limit error counted as a provider limit; months left without an invoice listed for Wassel; the database refuses lifting a pause only Wassel can fix and invoice details that would print blank).

## How a call is checked, priced and counted

1. **Before the call** the server takes a hold on the company's month (`app_ai_reserve`). Every wrapper in `api/_lib/aiUsage.ts` does it first (`trackAnthropic`, `trackOpenAiCompat`, `trackedAnthropic`, `trackUnits`), as do the role lanes (`worker/src/ai/roles.ts`) and audio transcription (`falTranscribe.ts`). `worker/src/lib/aiUsage.ts` is the same file (`node scripts/sync-ai-usage-copy.mjs`, `--check` in the tests).
2. The hold locks **one row per company and month** (`app_ai_months`), so workers running at once cannot spend past the ceiling: no worker reads the total and then acts on it. Locks are always taken month first, then hold, then feature, in the hold and in the ledger trigger alike, so they cannot deadlock.
3. **Refused** (`AiBudgetRefusal`, thrown before any provider is called, nothing recorded): `budget_reached`, `feature_paused`, `hourly_cap`, or `budget_unavailable` when the database cannot confirm the hold. The check fails closed: a call that cannot be checked cannot be capped. Only with no database credentials at all (local work, tests) does a call go ahead unchecked, as the recorder already warns.
4. **The ledger row** (`ai_usage`) carries the hold in `meta.ai_hold_id`. Trigger `ai_usage_zz_bill` runs after the cost is filled (`ai_usage_cost_fill`), classifies the call, settles the hold and adds it to the month. It never fails the write; a row it could not classify keeps `bill_class` empty and shows in the fleet report.
5. **The price**: provider cost from the AI price list × 3.75 × (1 + margin). The month keeps the rate and margin it opened with.

A hold that never reports back expires after 30 minutes and frees its share. A late report still counts, without freeing it twice. A call that reports after its month closed counts in the open month.

| `bill_class` | When | Billed |
| --- | --- | --- |
| `billable` | a successful call with a known cost | yes |
| `failed` | the provider returned an error | no |
| `unknown` | no price for the model yet | no, ever (the owner's rule: the company could not have been told the price) |
| `priced_late` | an `unknown` call whose price was added later (`app_ai_reprice_unknown`) | no; its cost is recorded for Wassel's bill check (`priced_late_cost_usd`) |
| `wassel` | Wassel's own work: a repair window, a Wassel staff account, or `meta.wassel_own` (operator scripts set it, `scripts/lib/aiUsage.mjs`) | no, counted at cost |
| `blocked` | the runner (a Claude subscription) | no, and a system alert `ai_runner_blocked` |

## The price list

`ai_price_book` is seeded with sourced prices for every model the product's code names: Claude Opus 5.5 ($4 / $20 per million tokens), Sonnet 5.5, Opus 5, 4.8, 4.7, 4.6, Sonnet 5, 4.6, Haiku 4.5, Fable 5 and 5.1 (claude-api reference, cached 2026-10-06), Kimi K3, DeepSeek V4 Pro and the legacy `deepseek-chat` (peak rates), Gemini 3.8 Flash (and its 2027 price) and Gemini Embedding 2, and fal wizper. Cache writes are priced at the 5-minute rate; one-hour writes cost more and the ledger does not tell them apart. Not priced, so unknown and never billed: Haiku 5.5 (its price changes above 100K tokens), the fal image models, Modal.

Prices are Wassel's: the carried-over `ai_price_set`, `ai_account_upsert`, `ai_credit_*`, `ai_balance_*` and `ai_vendor_cost_replace_day` no longer open to `ai.usage_manage` (in a client company that is the client), and nobody signed in reads `ai_usage`, `ai_price_book` or the provider accounts directly, system owners included. People read AI use only through the functions below, which name features, never suppliers, models or Wassel's cost.

After adding a price: `node scripts/fleet/ai-billing.mjs reprice`. It records the cost of calls of unknown cost and leaves them unbilled; `ai_usage_recost` would also empty a cost the code computed for a model the list does not hold. A billed call whose price is corrected is recounted while its month is open.

## Plans, the allowance and the ceiling

- `app_ai_plans`: `base`, SAR 300 a month. More tiers: `ai-billing.mjs plan --key growth ...` (every company gets the same list). A company's plan: `ai-billing.mjs configure --slug s --plan growth`.
- The **ceiling** is set by the company's admins (`ai.usage_manage`, Settings → AI use). Empty means the allowance, so nobody gets an extra bill they did not choose. Above the allowance, use continues up to the ceiling and is charged at month end. A ceiling below the allowance stops use there.
- **Prepaid credit** (card top-ups) raises the ceiling at once and stays until it is used; it pays for use beyond the allowance before anything is invoiced. Unused allowance does not carry over.
- **Raising the ceiling** (a save or credit, `app_private.ai_ceiling_changed`) reopens the month at once: "reached" clears unless nothing fits even now, the old ceiling's notices close, the shares already passed at the new ceiling are marked without a message (no burst), and the new ceiling has alerts of its own, up to its own pause (alert keys carry the ceiling).
- The ceiling holds **every month until it is changed** (the page says so, and says what the typed ceiling will do: pause before the allowance, pause at once when it is below what is used, or the most it lets be invoiced). Whether a raise should last only the month is the owner's to decide.
- **Never invoiced above the approved ceiling.** A call can cost more than its hold, so use can pass the ceiling a little. Each month keeps the highest ceiling its admins set during it (`approved_ceiling_sar`). Beyond the allowance, credit pays first, the invoice covers the rest up to the approved ceiling, and anything above it is Wassel's (`absorbed_sar`): on the statement, never charged.

## The breaker and the hourly cap, per feature

`app_ai_features`: WhatsApp assistant, client summary, content writer, file reading and tagging, chat and call reading, translation, document and plan reading, project details, market content reading, image design, other. A call's feature is what its code passes (`feature`), else what `app_private.ai_feature_of` reads from its call site.

- A **rejected key** (401/403, `authentication_error`, "invalid x-api-key") or an **exhausted account** (402, credit balance, quota, a per-day 429) pauses the feature at once; **repeated failures** pause it after `failure_limit` (5). One alert each. A key or an account is Wassel's to fix: the company's alert says so and asks it to contact Wassel if the feature stays paused (the page shows Wassel's support contact, `ai-billing.mjs configure --support-email … --support-phone …`), and neither the page nor the database lets an admin lift or relabel such a pause (`app_ai_feature_set` refuses it). Anthropic's "You have reached your specified API usage limits" (the workspace spend limit) counts as an account limit. Wassel sees each pause with its reason and the provider's error in the fleet report (`ai-report.mjs`, which exits 1 for them); nothing writes it to the company's own system alerts, whose board the company sees.
- A paused feature lets **one call** through at `retry_at` (30 minutes after failures, an hour after a key or quota) and stays paused, quietly, if that call fails. A success resumes it and closes its notice.
- Admins can pause or resume a feature by hand on the page; a feature paused by hand is never tried.
- **Calls per hour** are capped (`hourly_cap`); the cap refuses with one alert per hour. `ai-billing.mjs` does not change these; `app_ai_feature_configure` does.

## At the limit

The month's live state (`budget_state` on the page): **open**; **tight**, when a task was refused at this ceiling or a feature's usual call no longer fits, so those tasks wait while small ones go on (one alert, `ai_budget_tight:<month>:<ceiling>`; a feature whose usual call no longer fits shows `blocked = 'budget_tight'`, "too little left", and the banner names what waits; the WhatsApp assistant's reply is one of the larger calls, so near the ceiling its chats go to the team first); **closed**, when nothing fits: AI pauses and the ceiling-reached alert goes out.

- **WhatsApp assistant**: the refusal arrives inside the model call, so the brain hands the chat to a person, the path it takes on any failure (`agent_failure`, with a note that AI is paused). No buyer goes unanswered.
- **Client summary**: on demand it answers 409 with a plain reason; the queue waits.
- **Background queues wait**, marked `waiting_for` with the reason: file reading (`file_enrichment_jobs`), client summaries (`app_client_summary_queue`) and the content writer (`mos_writing_jobs`). While the budget is closed their claims take nothing (`app_private.ai_budget_closed`), so even a worker that knows nothing of this stops; a job refused mid-way goes back with its attempt given back (`file_enrichment_wait`, `app_client_summary_wait`, `mos_writing_job_wait`). They resume by themselves when the ceiling is raised, the breaker lets calls through or the month turns. The usage page counts what waits.

## Alerts

To the people chosen on the page (only people who can open AI use are offered), else everyone who holds `ai.usage_manage` (system owners included): in the app (the header's AI notices, `app_ai_notices`, each popping up once per device) and by browser push when the company's Sales workspace has push on (`settings.push.enabled`; the page says which), never on WhatsApp, and not to Wassel's operations line (the carried-over `ai_alert_settings` is not used). One each, deduplicated:

- each chosen share of the ceiling (50, 80 and 100 by default; up to five, 1 to 100), per ceiling;
- larger tasks waiting near the ceiling, once per ceiling;
- the allowance used up, when the ceiling is above it;
- the ceiling reached, always, whatever shares were chosen;
- a feature paused by its breaker; an hourly cap reached;
- an invoice issued (the notice opens it, and closes once it is paid or voided), paid or cancelled; credit added.

Amounts in notices are to the halala. A past month's ceiling notices stop showing, read or not.

## The usage page

Settings → AI use (`/settings/ai-usage`), opened by `ai.usage_view` or `ai.usage_manage`; it came back from the retired list. It shows the month's use in riyals against the allowance and the ceiling, the month's state (with a "Raise the ceiling" button for admins), what is set aside for running tasks, what credit paid, what will be invoiced and what is not charged and why, use by feature (each feature's state: on, waiting for the ceiling or its hourly limit, or paused and why; and what waits in its queue), person and day, each AI action and its cost (`app_ai_usage_actions`, a page at a time), and the statements and invoices with how each month was paid. Admins (`ai.usage_manage`) set the ceiling (the page shows the most it lets be invoiced) and the alerts, and pause or resume features: they see every feature, used or not, pausing the WhatsApp assistant asks first, and a pause only Wassel can lift has no Resume. Viewers read a month's statement through `app_ai_statement`. `ai.billing_pay` buys credit and pays invoices by card. In the test company and Mena the Technical admin role holds `ai.usage_view` and `ai.usage_manage` (no members yet); system owners hold all three, and Roles offers them.

Before a big job the screen shows its likely cost and asks to continue (`useAiCostConfirm`, `app_ai_estimate`): from what the feature's calls cost here in the last 60 days (5 or more), else its per-call limit, and whether it fits what is left. Wired on the writer's "read and find the types"; the document reader and any bulk AI action use the same hook.

## Month close, statements and invoices

`node scripts/fleet/ai-statements.mjs --month 2026-11` reads every company's month (`app_ai_month_summary`) and checks Anthropic's bill: Anthropic's cost report by workspace (`ANTHROPIC_ADMIN_KEY`, the workspace recorded by `ai-keys.mjs`) against the ledger, within 2% or half a dollar. Moonshot, DeepSeek and fal have no per-company bill: the ledger is their only split. Gate before invoicing: one month matches the bills and every unknown cost is explained.

`--close` closes each month that is in order (`app_ai_month_close`, two days after the month so late calls count; earlier months first): the statement is frozen, prepaid credit pays for use beyond the allowance, and what is left up to the approved ceiling is invoiced with VAT, numbered `<prefix>-YYYYMM` (`WD-<SLUG>` from `new-company.mjs`), due after the payment terms (14 days). The company's admins are told in the app. A closed month is never rewritten. A company not in order, or one the database refuses (an earlier month still open, calls still running), is left open and listed as NOT CLOSED with why, the others go on, and the script exits 1: ledger rows not classified, an Anthropic bill that differs from the ledger, or an invoice due without Wassel's or the buyer's details (the database refuses that too) are never closed; a bill not checked closes only with `--accept-unchecked`, and calls of unknown cost only with `--accept-unknown` (they are never billed either way).

The invoice (`/settings/ai-usage/invoice/:id`) carries Wassel's and the buyer's details (`ai-billing.mjs configure --issuer-file .fleet/wassel-issuer.json` for every company, `ai-billing.mjs configure --slug s --buyer-file <json>` for one: the buyer, the invoice prefix and staff accounts belong to one company, and the script refuses them without `--slug`; never in the repository; `new-company.mjs` applies `.fleet/wassel-issuer.json` when it is there and usable). Both files are checked first (`partyProblems`, `scripts/fleet/lib/aiBilling.mjs`): only the fields an invoice prints (`name`, `vat_number`, `cr_number`, `address`, `phone`, `email`, `bank_name`, `iban`, `account_name`, each also as `_ar` or `_en`), a name for both, and Wassel's VAT number, address and IBAN; anything else would print blank, so it is refused. The database applies the same minimum (`app_private.ai_party_problems`) when the details are set, at month close and at reissue. A plan, margin or rate change applies from the next month, or from this one if it has had no AI use yet (a month keeps what it opened with). A plan change is told to the company's admins, with the month it starts and a warning when their ceiling is below the new allowance (AI pauses at the ceiling); the page says so too. The invoice also has the line, VAT and the total, and the month's statement by feature, printable without the app around it. It says at the top that it is not a ZATCA tax invoice until the tax invoice is linked, and gives the bank-transfer instruction only when Wassel's IBAN is set. With `ai-billing.mjs`: `paid --invoice <number> --ref <bank reference>` records a bank transfer, `tax-invoice --invoice <number> --url <link>` links the tool's tax invoice, `void --invoice <number> --reason "..." [--reissue]` voids an unpaid invoice issued in error (kept, never deleted) and, with `--reissue`, issues its replacement at once; `reissue --month 2026-11` does it later, numbered `<prefix>-YYYYMM-R<n>`. A month left without a live invoice is listed in the fleet report until it is reissued.

**Ready for any invoicing tool**: no tool is chosen yet. `app_ai_invoice_export` gives each invoice in one neutral shape (`wassel.ai_invoice.v1`: seller, buyer, lines, net, VAT, gross, dates). `--connector file` writes it to `.fleet/invoices/` and marks it sent there; a tool that meets ZATCA's e-invoicing rules then issues the tax invoice, and its link is recorded with `app_ai_invoice_connector_set`, which the invoice page shows. A new connector is a module next to `file` in `ai-statements.mjs`. Until a tool is connected, the database's invoice is not a ZATCA tax invoice and the page says the tax invoice follows.

## Card payments and top-ups (Moyasar, switched off)

`src/lib/isolation/aiBilling.ts`: `cardPaymentsEnabled: false`. Routes `/api/ai-billing/pay`, `/confirm` and `/moyasar-webhook` answer 503 and the page hides its card buttons until a reviewed capability change turns it on, `APP_AI_PAYMENTS_ENABLED=true` and the company's `APP_MOYASAR_SECRET_KEY` is set.

- `pay` (`ai.billing_pay`): the database prices the payment (`app_ai_payment_start`: a top-up of SAR 50 to 20,000 plus VAT, or an open invoice at its total), the server opens a Moyasar invoice and the browser goes to Moyasar's own page. No card detail reaches the app, so no publishable key is needed.
- Back from Moyasar, `confirm` reads the invoice from Moyasar with the secret key and records what it reports (`settleAiPayment`). The webhook does the same when Moyasar calls (`callback_url`, or a dashboard webhook carrying `APP_MOYASAR_WEBHOOK_TOKEN`): the notice is only a trigger.
- The database credits only a paid amount that matches to the halala (`app_ai_payment_paid`), once. A top-up raises the ceiling with nobody stepping in; an invoice paid by card is marked paid.
- The egress guard allows only `POST https://api.moyasar.com/v1/invoices` and `GET .../v1/invoices/<id>`.

## The runner never serves a company

The runner spends a Claude subscription, which may never answer another company's requests. `claude_jobs` takes no rows (trigger `aa_runner_refused`), `enqueueRunnerRead` and `callViaRunner` refuse in code whatever a lane or role setting says, and a ledger row from the runner is flagged, never billed. The runner and `wa-agent` packages already refuse to start (`check-isolation.mjs --worker`).

## Keys, workspaces and the provider cap

`node scripts/fleet/ai-keys.mjs --slug <slug>` (`ANTHROPIC_ADMIN_KEY`) finds or makes the company's Anthropic workspace, records it in `.fleet/<slug>.json`, lists its active keys and works out its monthly spend limit: a fifth above the ceiling at cost (SAR 300 → $74). Two steps stay with a person in Anthropic's Console, because the Admin API offers neither: making the workspace's key and setting the spend limit. `--set-key` then reads the key from stdin, checks it belongs to the workspace, stores it and sets it on the company's Vercel project as `APP_WHATSAPP_ANTHROPIC_KEY`; workers take it as their `ANTHROPIC_API_KEY` secret when deployed (the file-reading worker `app-file-ai` from `.env.file-ai.local` through `scripts/file-ai/deploy-worker.mjs`): a worker on another key is billed outside the workspace and the bill check differs. Once the spend limit is set in the Console, `--limit-set <usd>` records it in `.fleet/<slug>.json` and in the company's database (`provider_limit_usd`; the workspace id too, `provider_workspace_id`: neither is secret), so any operator's fleet report reads them, and it says when a raised ceiling needs a higher limit, because the provider would refuse calls before the ceiling did. The page tells the admins about where that limit stops AI when their ceiling goes above it. `new-company.mjs` sets the invoice prefix and ends by naming this step.

## The fleet report

`node scripts/fleet/ai-report.mjs` (read only): each company's use against its ceiling, paused features with their reason, models with no price, unclassified rows, open holds, months to close, unpaid invoices, an open repair window, invoice details missing where a ceiling above the allowance could lead to an invoice, and an Anthropic spend limit not recorded or below what the ceiling needs. It exits 1 when Wassel must act: a feature paused for a key, an account or failures (a pause an admin chose is listed, not counted), a model with no price, unclassified rows, a month to close (from the third day, when the database allows it), a closed month left without an invoice, an invoice overdue or still without its tax invoice, missing invoice details, no support contact, or a spend limit to raise. Repair windows: `ai-billing.mjs repair --slug s --hours 4` (0 ends it); Wassel staff accounts: `ai-billing.mjs staff --slug s --add a@x` or `--remove a@x` (`--emails` replaces the whole list; it prints the list before and after); a month rebuilt from its ledger: `ai-billing.mjs recount`.

## Checks

- `node scripts/test-ai-billing-database.mjs` (PGlite, the real migrations, synthetic data; in `npm test` through `scripts/ai-billing-database.test.mjs`): prices and their sources, the old price door closed, the raw ledger closed to people, the hold and its settlement at cost plus the margin, what is never billed, an unknown call staying unbilled once priced, holds that expire, the ceiling and its alerts (tight, then closed), the repair window, the admins' ceiling with version checks and the month reopening with alerts of its own, never invoicing above the approved ceiling, no close without invoice details, alert recipients, the breaker for a rejected key with Wassel's system alert, failures and quota with one probe at a time, the hourly cap, what the page shows and never shows (every feature for admins, only people with access offered for alerts), the estimate, notices, top-ups to the halala, month close with prepaid credit and the month list saying so, invoices with VAT and card payment, void and reissue, months in order, the fleet's settings, a recount, the queues waiting and resuming, the runner refused, and a bookkeeping fault never failing the write.
- `npx vitest run api/_lib/__tests__/aiBudget.test.ts api/_lib/__tests__/clientSummaryBudget.test.ts api/_lib/appAgent src/lib/aiUsage src/lib/isolation/aiBilling.test.ts scripts/fleet/aiBilling.test.mjs`: among them, the client summary answers 409 on a refusal and its worker puts refused jobs back to wait and stops taking batches.

## Not done, and why

- Streaming calls (`messages.stream` in the deck builder and the data-migration discovery step) are neither metered nor checked; both run only in the generic worker, which is off. Meter and check them before that worker is turned on.
- Call analysis (`runCallAnalysisJob`), chat outcomes (`runChatOutcomeJob`) and image generation (`imageGen`) are metered but take no hold first; they too run only in the generic worker, which is off. Add the hold before it is turned on.
- Nothing runs the fleet report on a timer yet: `ai-report.mjs` exits 1 when something needs Wassel, so a scheduled run can alert, but where it runs and who it tells is the owner's choice.
- The owner's to decide:
  - who at Wassel receives AI alerts, and where the fleet report runs on a timer (until then a refused key or a spend limit that lags a raised ceiling is seen only when someone runs `ai-report.mjs`);
  - whether a raised ceiling lasts every month (today) or only the month it was raised;
  - whether an invoice with VAT and a due date goes out before a ZATCA tax invoice exists;
  - how amounts are corrected after a month closes, and whether partial payments are recorded (today: void and reissue, paid in full);
  - whether calls of a model with no price should count against the ceiling or be refused (today they are never billed and not counted, so only the hourly cap limits Wassel's cost; no feature switched on today uses an unpriced model);
  - whether a company can buy prepaid credit by bank transfer while card payments are off;
  - what to do when Anthropic's bill and the ledger differ: today such a month is never closed, so every later month waits too (`ai-statements.mjs` has no override);
  - whether a ceiling may go above what Wassel's provider limit covers (today the page says where the limit stops AI), or Wassel sets the limit to the most a company may choose;
  - whether a plan change clears a ceiling that is now below the new allowance (today the admins are told and AI pauses at the ceiling);
  - whether a company's first, partial month gets the whole allowance (today it does);
  - whether bulk file uploads count as a big job that asks before it starts; how the contract words the margin (the page says only that AI is priced in riyals per action); and, with the accountant, VAT on top-ups (added at payment today).
- The project-details Edge Function always answers 503 and has no budget check of its own.
- Anthropic's spend limit and key per workspace are Console steps (above). Moonshot, DeepSeek and fal give no per-company key or bill; one key each serves every company, split only by the ledger.
- The decision list's lawyer review (AI terms in the contract: allowance, ceiling, price changes with notice; buyers' messages going to providers outside the Kingdom) and the accountant's answer on VAT for bills paid to foreign providers are the owner's.
