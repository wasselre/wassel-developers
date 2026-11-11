# AI-06 model evaluation sets and runner

This is an operator-only evaluation harness for three jobs: WhatsApp buyer replies, three-line Arabic client summaries, and file metadata tagging. It does not switch a production model, enable a capability, or add a user-facing workspace feature. No migration or workspace permission is needed for these local scripts.

**Owner constraint:** no model switch and no paid evaluation at scale. Claude may run only the approved smoke test of at most three provider attempts, later. The writer and the automated tests make no real provider calls.

**No model change ships without this report.** A passing report is evidence for an owner review, not permission to change a model automatically.

## Synthetic data

- `sets/catalog.json`: three fictional projects and twelve fictional units, with approved facts and prices. These are not real companies, people, projects, or offers.
- `sets/agent.jsonl`: 50 Saudi Arabic WhatsApp conversations, including English and mixed-language cases. Each case supplies messages, expected behavior, required and forbidden facts, hand-over or refusal expectations, numeric checks, and a scripted dry-run response or tool call.
- `sets/summary.jsonl`: 30 synthetic client histories containing calls, chats, tasks, and notes. Each case lists required facts and forbidden inventions.
- `sets/files.jsonl`: 100 metadata and synthetic text/OCR cases. Images and videos have generated placeholder descriptions instead of binaries. Expected human tags use only the closed vocabulary in `config/file-ai.json`.

`fixtures.mjs` deterministically generates the three JSONL files. After deliberately changing a fixture, regenerate and review the data diff:

```bash
node scripts/ai-evals/fixtures.mjs
```

The tests fail if the checked-in JSONL differs from the generator.

## Dry runs (the default)

```bash
node scripts/ai-evals/run.mjs --set agent --model claude-opus-5-5
node scripts/ai-evals/run.mjs --set summary --model kimi-k3
node scripts/ai-evals/run.mjs --set files --model claude-haiku-5-5
```

Optional flags:

- `--dry-run`: explicit form of the default; never calls a provider.
- `--limit 3`: evaluate only the first cases. Without a limit, a dry run evaluates the whole set.
- `--judge claude-haiku-5-5`: add the fake judge to exercise judge scoring and cost accounting. The judge is off by default.
- `--out <directory>`: write reports somewhere else, such as a temporary directory.

The fake provider echoes the case's scripted reply, tool call, or tags. Agent cases still execute the real `planAgentTurn` loop, tools, grounding/fact guards, hand-over rules, and stop behavior against the synthetic catalogue. A high dry-run score proves that the fixtures, runner, guards, scorers, and report writer agree; it is **not evidence of model quality** and cannot trigger a recommendation.

Each run writes:

```text
scripts/ai-evals/out/<set>-<model>-<Riyadh-date>.md
scripts/ai-evals/out/<set>-<model>-<Riyadh-date>.json
```

The Markdown contains the score and cost table plus failed cases. JSON retains case results and token usage for merging. `out/` is gitignored except for its `.gitignore`. Repeating the same set, model, and date replaces that run's output.

## Scoring and thresholds

- **Agent:** required-fact recall, forbidden text and invented numbers/prices, production guard findings, and exact hand-over/stop behavior. A case passes only when all checks and the optional judge pass.
- **Summary:** the real `SYSTEM_PROMPT` and `summaryUserContent` build the request. Scoring enforces the three labeled Arabic lines, optional `انتبه` line and word limits, required-fact recall, forbidden inventions, and rejection of numbers absent from the supplied history.
- **Files:** micro-averaged tag precision, recall, and F1 across the five scalar metadata fields and scene subjects. A case-level score is F1; exact-tag case rate is also reported.

`thresholds.json` defines the minimum overall score and safety/quality metrics for each job. All thresholds must pass. The optional judge is included in both the verdict and cost; deterministic checks still run when it is disabled.

## Live gates and metering

A live invocation requires **all** of the following:

1. `--live` and the shell environment `AI_EVALS_LIVE=1`. Combining `--live` with `--dry-run` is refused.
2. `APP_PROJECT_REF` and `SUPABASE_URL` matching exactly the `test` entry in `fleet/companies.json`, plus `SUPABASE_SERVICE_ROLE_KEY` for the existing metering wrapper.
3. The relevant provider credential already present in the operator shell. The runner does not load environment files or print credentials.
4. A model listed for that job in `core.mjs` and priced in `price-book.json`.

Live mode defaults to three cases. `--limit` above 5 also requires `--allow-paid`. Independently, the runner stops at **three provider attempts**, including tool rounds and judge calls, unless `--allow-paid` is present. Thus a limit of five does not bypass the three-attempt smoke cap. The flag is only a technical guard, not authorization for a paid full run.

Anthropic calls use `trackedAnthropic`; Moonshot calls use `trackOpenAiCompat`. Every attempt uses the existing Wassel-own metering metadata, `meta.wassel_own: 'true'`, and `run_kind: 'operator_script'`. The existing billing path records this operator usage at Wassel's cost rather than billing a company, so AI-06 needs no new payer or migration. The test-company binding prevents another company's database from being used. The metering ledger, not the estimated report total, is authoritative for actual spend.

The live adapter is present for Claude's later smoke test but has not been exercised against a provider in this task. Contract tests use fake wrappers and the recorded documentation fixtures only.

## Estimated cost per complete run

These estimates use the local `ai_price_book` snapshot in `price-book.json`. They exclude cache reads/writes, optional judges, failed requests, and variation in prompt size or agent tool rounds. They are planning estimates, not incurred cost and not authorization for a paid run.

| Job and token assumption | Model | Input USD / M | Output USD / M | Estimated run cost |
| --- | --- | ---: | ---: | ---: |
| Agent: 100 calls × 6,000 input + 300 output tokens | Claude Opus 5.5 | $4 | $20 | **$3.000** |
| Agent: same assumption | Claude Sonnet 5.5 | $2 | $10 | **$1.500** |
| Summary: 30 calls × 6,000 input + 500 output tokens | Kimi K3 | $3 | $15 | **$0.765** |
| Summary: same assumption | Claude Sonnet 5.5 | $2 | $10 | **$0.510** |
| Summary: same assumption | Claude Haiku 5.5 | $0.10 | $0.50 | **$0.0255** |
| Files: 100 calls × 2,500 input + 500 output tokens | Claude Haiku 4.5 (including the dated alias) | $1 | $5 | **$0.500** |
| Files: same assumption | Claude Haiku 5.5 | $0.10 | $0.50 | **$0.050** |

The agent estimate assumes two model calls per case; actual tool loops can use more. Haiku 5.5's upper price band applies above 100,000 prompt tokens, including cached tokens, and is covered by tests. Update the reviewed snapshot when `ai_price_book` changes; unknown models are refused instead of being assigned an invented price.

## Owner report

Merge all run JSON files in `out/`:

```bash
node scripts/ai-evals/report.mjs
```

Or select explicit runs:

```bash
node scripts/ai-evals/report.mjs \
  out/agent-claude-opus-5-5-2026-11-12.json \
  out/agent-claude-sonnet-5-5-2026-11-12.json
```

This writes `out/owner-report-<Riyadh-date>.md`. The latest run per job and model is compared, with superseded-run counts disclosed. Dry runs and partial live runs remain visible but are ineligible. Only a complete live run—50 agent, 30 summary, or 100 file cases—can qualify. In particular, the three-call smoke test can never qualify.

For each job, the report recommends the cheapest eligible model by measured cost per case that passes every threshold. If none qualifies, it recommends keeping the current model and reviewing failures. Judge usage is included in measured cost.

## Offline checks

```bash
node --test scripts/ai-evals/test-run.mjs
node scripts/product/check-neutral.mjs
node scripts/verify.mjs
```

The `node:test` suite covers all three full dry paths, scored Markdown/JSON output, dataset counts and tag vocabulary, both live gates, the paid-limit and test-company guards, pricing bands, optional judging, report eligibility and cheapest-passing selection, and an Anthropic refusal fixture using a fake metered wrapper. Temporary report directories are removed after each test. No test invokes a successful live provider path.

Provider request fields that are not demonstrated by the recorded Anthropic reference are defensive mirrors of the existing application adapter and carry `// NOT VERIFIED against docs` comments in `provider.mjs`: `output_config.effort` and the basic tool-use request shape. See `docs/ai/providers/anthropic.md`. This harness makes no fal or Fly provider calls.
