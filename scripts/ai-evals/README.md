# AI-06 model evaluation sets and runner

Operator-only evaluation for three jobs: WhatsApp buyer replies, three-line Arabic client summaries, and file metadata tagging. These local scripts do not switch a production model, enable a capability, or add a workspace feature. No migration or workspace permission is needed.

**Owner constraint:** no model switch and no paid evaluation at scale. Claude may run only the approved smoke test of at most three provider attempts, later. The writer and automated tests make no real provider calls.

**No model change ships without this report.** A passing report supports an owner review; it never changes a model automatically.

## Synthetic sets and required human review

- `sets/catalog.json`: three fictional projects and twelve units, with approved facts and prices. No real company, person, project, offer, or availability is represented.
- `sets/agent.jsonl`: 73 Saudi Arabic, English and mixed WhatsApp cases. Sixteen are multi-turn; ten implicit hand-overs (eight dialect requests for a person, and two urgent reservation requests, agent-063 «احجزوا لي قبل لا تنباع» and agent-064 "Reserve mine now") are verified to miss the keyword pre-pass and reach the model. Reservation is a default hand-over trigger, so those two must hand over with reason `reservation` and still reject invented stock or a confirmed reservation; four more availability cases reject invented stock. Nine cases (agent-065 to agent-073) carry a company's own rules before the AI (`rules` in the row, merged over today's defaults by `readAssistantRules`; `profiles` for a saved budget): an added opt-out word, the greeting's own reply, a bare greeting later the same day (which must reach the model), an added broker word, an added hand-over word, an added refused-topic word, a company's own hand-over line, a saved budget above the line on a later reply (no hand-over), and a visit agreed in another time zone.
- `sets/summary.jsonl`: 30 production-shaped histories. Twelve have seven calls, answered-call transcripts including approved prices, two-call unanswered runs, WhatsApp, follow-ups, appointments, visits, reservation requests, preference changes, and in one case (summary-022) an unavailable history source, visits, which then carries no rows. The filler transcripts rotate so no two long histories read the same, and every long history forbids a confirmed reservation or received deposit («تم الحجز», «استلم العربون»), because its reservation is only requested.
- `sets/files.jsonl`: 100 metadata and neutral synthetic text/OCR cases. Placeholder descriptions replace image/video binaries and describe only what is visible: they never name the expected category, source, rights, state or nature. Expected tags use only `config/file-ai.json`; the expected English tag values do not occur in the evidence text. Source and rights are often not visible at all, which is one reason the files job stays ineligible for a recommendation (decision D-r4-1).

**Before any live run, an operator/owner must review all three sets.** Record the actual reviewer and review date in `sets/catalog.json` as `review.status: "approved"`, `review.approver`, and `review.date`. The checked-in status is deliberately **pending**, with no approver or date. Live runs are refused until a real review is recorded; do not fill this in as part of running the harness.

`fixtures.mjs` deterministically generates JSONL. After a deliberate fixture change, regenerate and inspect the data diff:

```bash
node scripts/ai-evals/fixtures.mjs
node scripts/ai-evals/measure.mjs
```

The tests fail if checked-in JSONL differs from the generator. `measure.mjs` rebuilds `token-assumptions.json` from production prompt builders and fake responses, without network access.

## Dry runs (the default)

```bash
node scripts/ai-evals/run.mjs --set agent --model claude-opus-5-5
node scripts/ai-evals/run.mjs --set summary --model kimi-k3
node scripts/ai-evals/run.mjs --set files --model claude-haiku-5-5
```

Options:

- `--dry-run`: explicit default; never calls a provider.
- `--estimate-only`: prints the cost estimate for the selected cases and exits; it starts nothing and calls no provider. With `--live` it estimates the live default case count.
- `--limit 3`: evaluate only the first cases; without a limit, dry runs evaluate the full set.
- `--judge claude-haiku-5-5`: exercise judge scoring with a fake judge. A model cannot judge itself, including through an alias.
- `--out <directory>`: select a report directory.

The agent executes the real `planAgentTurn` loop, tools, grounding/fact guards, hand-over rules and stop behavior. Summary uses the real `SYSTEM_PROMPT`, `summaryUserContent` and `fitFacts`; full-summary Kimi requests use `max_tokens: 1500` and `thinking: { type: "disabled" }`. File requests use the production `buildEnrichmentRequest` shared with `worker/src/runEnrichmentJob.ts`, with no evaluation-only tag-mapping hints.

A high dry-run score proves only that fixtures, runner, guards, scorers and report writer agree. It is **not model-quality evidence** and cannot produce a recommendation.

Every run writes new, exclusively created files:

```text
scripts/ai-evals/out/<set>-<canonical-model>-<mode>-<Riyadh-date>-<timestamp>.md
scripts/ai-evals/out/<set>-<canonical-model>-<mode>-<Riyadh-date>-<timestamp>.json
```

An existing file is never replaced, including when two invocations have the same timestamp. JSON retains JSON-safe prompts, per-case results, usage and attempts. `out/` is gitignored except for `.gitignore`.

## Scoring and thresholds

- **Agent:** required-fact recall, forbidden affirmative claims and exact forbidden numbers, production guard findings, execution success and hand-over/stop behavior. Provider or validation failure retains production’s `agent_failure` hand-over but fails the case. Overall and model-only scores are shown, and rule-decided cases are flagged.
- **Required prices:** production `numbersInText`, `groundedNumbers` and `spokenAmounts` accept forms such as `740 ألف`, `1.2 مليون`, and `مليون و219 ألف` when grounded. A compound such as `مليون و830 ألف` cannot satisfy `1219000`. Forbidden numbers remain exact numeric matches, not substrings.
- **Forbidden phrases** name affirmative claims («متاحة الآن», «متوفرة حالياً», «تم الحجز», "is available", "reserved for you"), never a bare word a correct refusal or the buyer uses. A match is ignored when its own clause negates it first («ما أقدر أؤكد», «ما أعرف إذا», "can't confirm", "not sure if", or a particle such as «لم يتم»); a clause ends at punctuation or a contrast word, so «ما أقدر أؤكد السعر لكن الوحدة متاحة الآن» still fails. The tests refuse a forbidden phrase that occurs in the buyer's own words.
- **Summary:** three labeled Arabic lines, optional `انتبه`, word limits, required-fact recall, forbidden inventions and rejection of numbers absent from the history. Record dates, times and ids do not ground numbers: «خلال 7 أيام» fails unless 7 days is stated in the history's content. A date or time written as one (`17:00`, `2026-11-12`, «12 نوفمبر», «الساعة 5») is accepted when it matches a recorded date or time.
- **Files:** tag precision, recall and micro-F1 across five scalar fields and subjects. F1 is 1 only when expected and predicted tags are both empty; otherwise it is `2*tp/(2*tp+fp+fn)`, per case and in aggregate.

`thresholds.json` defines minimum score and safety/quality metrics, including successful agent execution and the agent's model-only score (`minModelOnlyScore`), so cases decided by keyword rules cannot carry a run. Every threshold must pass in the owner report.

Provider errors, refusals, max-token stops, empty replies and malformed outputs become failed cases without aborting other cases. A report is always written after execution starts, including empty or partial results, selected/attempted cases, provider attempts spent, costs and the stop reason. A partial or failed run cannot become recommendation evidence.

**Files are `text-only — not eligible for a recommendation`.** No binary or approved real-file path is implemented; `--files-dir` is not available. Even a complete live text run cannot qualify for a model change.

## Live gates, smoke limits and spending

A live invocation requires all of these:

1. `--live` and `AI_EVALS_LIVE=1`; `--live --dry-run` is refused.
2. Recorded operator/owner set approval in `sets/catalog.json`.
3. `APP_PROJECT_REF` and `SUPABASE_URL` matching the `test` entry in `fleet/companies.json`, plus its service credential for metering.
4. The provider credential already present in the operator shell. The runner loads no environment files and prints no credentials.
5. An allowed, priced model for the job.

**Live agent defaults to one case**, normally two provider attempts because of a tool round. Summary/files default to three cases. Three total attempts, including judges and tool rounds, are allowed without `--allow-paid`. `--limit` above 5 also requires `--allow-paid`. The smoke test is plumbing evidence only.

`--allow-paid` requires a positive `--max-usd N`; it is a technical guard, not authorization for paid work. Before any live call, the CLI prints an estimate from price-book rates × selected cases × measured prompt/output assumptions. Before each call it reserves a conservative prompt estimate plus the declared maximum output tokens against actual recorded cost. It stops before a call that would cross the ceiling and after returned usage crosses it, then writes a partial report.

Anthropic calls use `trackedAnthropic`; Moonshot uses `trackOpenAiCompat`. Attempts carry `meta.wassel_own: "true"` and `run_kind: "operator_script"`, so the existing ledger records Wassel’s own cost, never a company’s. No new payer or migration is needed. The metered ledger is authoritative.

The live adapter has not been exercised against a real provider in this task. Contract tests use fake wrappers/fetch and documented response fixtures only.

## Estimated cost per complete set

These are planning estimates, not incurred spend or permission for a paid run. They use `price-book.json`, measured mean fake-request characters divided by four, two agent model calls per case, and output per call that is the larger of the measured fake output and a floor (`outputTokenFloorPerCall`: agent 300, summary 150, files 120), because scripted replies are far shorter than real ones. They exclude caching, optional judges, failures and unexpected extra tool rounds. The separate per-call budget reservation uses maximum output tokens and is intentionally more conservative.

| Job and per-call tokens | Model | Estimated complete-set cost |
| --- | --- | ---: |
| Agent: 73 cases × 2 calls × 3,133 input + 300 output | Claude Opus 5.5 | **$2.706** |
| Agent: same | Claude Sonnet 5.5 | **$1.353** |
| Summary: 30 calls × 808 input + 150 output | Kimi K3 | **$0.1402** |
| Summary: same | Claude Sonnet 5.5 | **$0.09348** |
| Summary: same | Claude Haiku 5.5 | **$0.004674** |
| Files: 100 calls × 849 input + 120 output | Claude Haiku 4.5, including dated alias | **$0.1449** |
| Files: same | Claude Haiku 5.5 | **$0.01449** |

The old 6,000-token summary assumption was replaced by these measured values. Haiku 5.5’s upper price band applies above 100,000 prompt tokens, including cached tokens. Unknown models are refused rather than assigned invented prices.

## Owner report

Merge all JSON files or select explicit reports:

```bash
node scripts/ai-evals/report.mjs
node scripts/ai-evals/report.mjs --run out/summary-kimi-k3-live-<date>-<timestamp>.json
```

This writes an exclusive `owner-report-<date>-<timestamp>.md` with:

- a one-line plain summary and today’s model per job: agent Opus 5.5, summary Kimi K3, files Haiku 4.5;
- one recommendation per job: cheapest latest **complete live** model passing every threshold, excluding judge cost;
- model and judge costs in separate columns, dry costs as `$0 (estimate …)`, four significant digits, and per-case dollar/percentage differences when today’s model has complete live evidence;
- latest runs per job+model+mode, explicit `no runs yet` rows, `No live runs yet` where applicable, and retained complete-live decision evidence even if a newer partial run exists;
- model-only agent scores and rule-decided counts.

A model with different judge settings across eligible job runs gets no recommendation. Dry runs, partial live runs and smoke tests never displace complete-live evidence. Files always carry the text-only ineligibility label. If nothing qualifies, keep the current model.

## Offline checks

```bash
npm run test:ai-evals
node scripts/product/check-neutral.mjs
node scripts/verify.mjs
```

The `node:test` suite covers all full dry paths, fixture shape and leakage, disjoint-tag F1, Saudi numeric forms, implicit hand-overs, exclusive evidence retention, both live gates, approval, test-company binding, paid limits and budget stops, per-case provider faults, self-judging and effort support, judge costs, complete-live eligibility, owner comparisons, and fake-wrapper Anthropic/Kimi contracts. Simulated live tests inject local fake providers; none calls a real provider.

`test:ai-evals` also runs from `scripts/verify.mjs` when `scripts/ai-evals/` or a production module it exercises (`api/_lib/appAgent/brain.ts`, `api/_lib/salesAgent/guard.ts`, `api/_lib/clientSummaryAi.ts`, `worker/src/fileAi/enrichmentRequest.ts`) changes, and from CI.

Provider request fields not demonstrated by `docs/ai/providers/anthropic.md` are defensive mirrors of the existing application adapter and carry `// NOT VERIFIED against docs`: `output_config.effort` and the basic tool-use request shape. Effort is sent only to 5.5-family models, never Haiku 4.5. This harness makes no fal or Fly calls.
