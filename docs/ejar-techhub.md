# Ejar Tech Hub v3: tenant rental score

Part of the Ejar connector (`docs/ejar-connector.md`). Built to NHC's UAT documents v2.25 against a fake; **not yet run against Ejar's sandbox**.

## What it is

Ejar's "Rental behaviour inquiry" (UAT-02) gives a score of a tenant's past rental behaviour. The office asks, Ejar asks the tenant to consent, and once they do Ejar prepares a score and a PDF report.

## Files

| File | What it holds |
| --- | --- |
| `src/lib/ejar/techhub.ts` | `TechHubClient`: `requestScore`, `checkStatus`, `getScoreReport`, `getReportIfReady`; checks `checkRentalScoreRequest`, `normaliseMobile`, `rentalScoreState` |
| `src/lib/ejar/fakeTechHub.ts` | `FakeTechHub`: a stateful fake of the three calls, with its own login |
| `src/lib/ejar/techhub.test.ts` | Tests against the fake |

## The three calls (UAT-07)

Base URL: `https://uat-ejar3.housingapps.sa/api/e3co/`, which is the connection's `directBaseUrl` + `/api/e3co`. Change it with `TechHubOptions.baseUrl`.

| Method | Path | Client method | Meaning |
| --- | --- | --- | --- |
| POST | `/tech-hub/v3/rental-score/submitConsentRequest` | `requestScore` | Starts an inquiry; Ejar asks the tenant to consent |
| GET | `/tech-hub/v3/rental-score/checkRequestStatus` | `checkStatus` | Polls the inquiry ("polling fallback") |
| GET | `/tech-hub/v3/rental-score/getScoreReport` | `getScoreReport` | Downloads the report PDF |

Headers are the ECRS ones (UAT-04): the JWT in `Authorization` with no `Bearer`, `X-EPID`, and `X-Client-BO-UUID`. A `TechHubClient` is made for one office, so every call carries that office's BO UUID. Pass the `EjarClient`'s `EjarTransport` to `new TechHubClient(transport, boUuid)` to share one login token.

## Safety built in

- Refused before sending (kind `safety`, messages in Arabic and English): an ID that is not 10 digits, a national ID not starting with 1, a residence permit not starting with 2, any other ID type, a mobile that is not Saudi, an empty request id, or a request id with characters that could change the URL.
- `getReportIfReady` checks the status first and asks for the PDF only when it is `ready`. A status word we do not know is `unknown`, never `ready`.
- A download that is not a PDF (does not start with `%PDF-`) is refused, not stored.
- Retries follow `EjarTransport`: GETs may repeat, the POST repeats only on 429 or 503.
- We never mark consent for the tenant. Ejar collects it.

## Not wired into the app

Nothing calls this yet. `repos/_onboarding/EJAR-INTEGRATION-PLAN.md` keeps the rental score **out of version 1** unless the owner wants it, with legal advice first, because it is personal data about the tenant. Wiring it needs its own permission (product rule 1), its own capability switch (`pm.ejar.score` in the plan) and an egress allowlist entry for the `/api/e3co/tech-hub/v3/rental-score/*` paths.

## Doc gaps and contradictions

Check each of these in the sandbox on day one. Where the code had to guess, the guess is marked `ASSUMED` in `techhub.ts`.

1. **No fields at all.** UAT-07 shows only the three paths and their one-line summaries; the `tech_hub_v3.yml` swagger it names is not in the pack. Request body, response body, status words and error codes are all unknown. Assumed: a JSON:API body with `id_number`, `id_type` and an optional `mobile_number`; answers carrying `request_id` (or the resource `id`), `status` (or `request_status`) and an optional `score`. `requestScore` accepts `extraAttributes` for fields the sandbox turns out to need (a date of birth, a contract id, a purpose).
2. **Query parameter name unknown.** `checkRequestStatus` and `getScoreReport` must identify the inquiry somehow. Assumed `request_id`; changeable through `TechHubOptions.requestIdParam` without a code change.
3. **UAT-08 is not about the score.** Its title is "Score API Reference" and it names `score_swagger.yml`, but its content is the general ECRS endpoint list (properties, contracts, IBANs and so on). It has no rental score endpoint. Ask NHC for the real score swagger.
4. **Two hosts.** UAT-07 puts Tech Hub on the direct host (`uat-ejar3.housingapps.sa/api/e3co/`). Every other business call goes through the MoHo gateway (`integration-gw.housingapps.sa/nhc/uat/v1/ejar/ecrs`). It is not said whether Tech Hub is also reachable through the gateway, or which host production uses. The client defaults to the direct host and takes a `baseUrl` override.
5. **"Polling fallback" implies a push channel that is not documented.** `checkRequestStatus` is described as a fallback, so Ejar probably calls back (webhook) when the status changes. No callback URL, payload or signature is documented, so only polling is built.
6. **How consent is collected is not said.** Whether Ejar sends the tenant an SMS, uses Nafath, or expects us to send a link; how long the tenant has; whether the tenant's mobile must be sent. The fake's statuses (`pending_consent`, `consented`, `completed`, `rejected`, `expired`) are its own choice.
7. **Which IDs are allowed is not said.** We allow only national ID and residence permit (the IDs with a Saudi rental history). If Ejar also accepts GCC IDs or passports, widen `RentalScoreIdType`.
8. **Report format is assumed from the summary only** ("Download Score Report PDF"). Content type and whether the PDF comes as raw bytes or base64 inside JSON are not given; the client expects raw bytes. If it is base64 JSON, the PDF check will refuse it with a clear error instead of storing bad data.
9. **Cost, limits and duplicates are not given.** Whether each inquiry costs the office's wallet, any daily limit, and what happens when an inquiry for the same tenant is already open (the fake answers 409).
10. **Version note vs content.** UAT-01 (15/09/2026) says Tech Hub v3 was made "from `tech_hub.yml`" and describes it as "contract details under the Tech Hub namespace", yet the only endpoints published are rental score ones. Ask whether contract-detail endpoints also exist under Tech Hub v3.
11. **The service code for activation is not given.** UAT-03 activation asks for `requested_services`; the only service name we know is `ecrs` (the contract fake accepts nothing else). The name of the rental score service (if separate) is not documented, so an office may need a new activation request to use it.
