# Ejar (ECRS) connector

Status: **phase 1 built against a fake Ejar.** No route, no egress allowlist, no credentials, no database change. `config/ejar.json` `enabled` is false. Nothing calls Ejar.

Built to NHC's UAT documents v2.25 (2026-11-09). Ejar's sandbox opens only after the agreement is signed. The connector has **not** been run against the real Ejar.

## Where it is

| File | What it does |
|---|---|
| `src/lib/ejar/transport.ts` | The only HTTP code. It handles both auth styles the documents describe, logs in again once when a token expires, applies timeouts, and retries only calls that cannot create something twice. The caller passes `fetch` in: `guardedFetch` in the app, the fake in tests. |
| `src/lib/ejar/operations.ts` | Every operation, with its gateway name, query keys and source document. |
| `src/lib/ejar/client.ts` | One method per journey step. `forOffice(boUuid)` binds an office, and calls that need an office refuse to run without one. |
| `src/lib/ejar/validators.ts` | Checks run before sending, with Arabic and English messages: National Address digits, unit types and rooms, IBAN, dates, the 2.5% fee (warning only), rent and service caps, utility accounts, mandatory terms. |
| `src/lib/ejar/errors.ts` | Reads Ejar's error envelope and keeps Ejar's Arabic and English text. Maps the E1.1–E1.6 activation refusals. |
| `src/lib/ejar/fake.ts` | A stateful fake Ejar for tests and local work. |
| `src/lib/ejar/ejar.test.ts` | Tests covering the full journey and the safety rules. |

The module uses no Vercel, Supabase or browser APIs, so it can move unchanged to the in-Kingdom Ejar environment.

## Safety rules enforced in code

- **Approval always sends `otp: "true"`.** Ejar texts the party a code, and approval completes only through `verifyOtp`. `otp=false` would claim we verified the party through Nafath. We have no Nafath, and Ejar's default is false, so the field is always sent. An approval answer without an OTP challenge is treated as a fault.
- **The party types the SMS code**, never staff. This is a screen rule for phase 4.
- **No business call without an activated office.** `X-Client-BO-UUID` is required and checked before anything is sent.
- **No submit until every journey step is `success`.**
- **POSTs are retried only on 429 or 503**, so a contract is never created twice.

## Assumptions (to confirm with NHC; see items 11–22 of the reply draft)

| Point | What the documents say | What the connector does |
|---|---|---|
| Host and auth | UAT-04 uses a direct host with an API user and JWT. UAT-03 §7 uses the MoHo gateway with a Client ID and Secret. | Both are supported. `auth.mode` is `api_user` or `gateway`, and the gateway header names are configurable. |
| Operation addresses | Almost all are documented only as `gateway/{Operation}?ContractId=…`. | Gateway form. Login, activation and verify OTP use the direct host. |
| Approve/reject address | "Update soon" | Must be set in `pathOverrides.UpdateContractStatus`. The connector refuses until it is set. |
| Activation body envelope | Not shown | JSON:API `{data:{attributes:{cr_number, requested_services}}}` |
| `requested_services` values | Only "ECRS" is named. | Passed through. The fake accepts `ecrs`. |
| Activation status after SMS | No endpoint to read it | Not built. Ask NHC. |
| Activation refusal HTTP status | Not given | Any status. The E1.x code decides. |
| 2.5% brokerage fee | Only `max_brokerage_fee_percentage: "2.5"` | Warning against total rent. Not blocking. |
| Mandatory terms | Catalogue marks 25, 26, 35, 37, 42 as mandatory. | Checked before sending. |
| Error codes | Placeholders (`EXXXX`) | Classified by HTTP status. Ejar's text is shown as is. |
| Renew, amend, terminate, contract PDF | Not in the API | Not built |
| Guarantor role | None in the API | Not offered |

## Next phases

2. Migration: office FAL, CR, Ejar membership, BO UUID and activation state; Ejar-format fields; permission keys.
3. Readiness check per lease.
4. Screens: office activation and refusal messages.

When the sandbox opens:
- put the UAT hosts, EP ID and credentials in the environment;
- add the Ejar capability (route switch, `guardedFetch` allowlist for Ejar's hosts only);
- run the journey test against the sandbox and fix the differences.
