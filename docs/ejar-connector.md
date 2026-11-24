# Ejar (ECRS) connector

Status: **built against a fake Ejar, switched off.** `/api/ejar` exists behind `config/ejar.json` `enabled` (false) and answers 503; the server reaches Ejar only with `APP_EJAR_ENABLED=true` and Ejar's hosts and credentials in its environment, none of which are set. No migration is applied anywhere. Nothing calls Ejar.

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
| `src/lib/ejar/routeActions.ts` | What `/api/ejar` does (see Routes), free of Vercel and Supabase types, tested against the fake in `routeActions.test.ts`. |
| `src/lib/ejar/serverConnection.ts` | The server's connection from its environment. Server only. |
| `src/lib/ejar/routeClient.ts` | The browser's side of `/api/ejar`, with every refusal in Arabic and English. |
| `src/lib/isolation/ejar.ts` | The switch (`ejarPathEnabled`) and the egress allowlist (`permitsEjar`). |
| `api/ejar.ts` | The route. |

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
| Activation status after SMS | No endpoint to read it | `check_link` tries one documented read with the BO UUID: an answer means approved, a 403 means pending. Ask NHC |
| Activation refusal HTTP status | Not given | Any status. The E1.x code decides. |
| 2.5% brokerage fee | Only `max_brokerage_fee_percentage: "2.5"` | Warning against total rent. Not blocking. |
| Mandatory terms | Catalogue marks 25, 26, 35, 37, 42 as mandatory. | Checked before sending. |
| Error codes | Placeholders (`EXXXX`) | Classified by HTTP status. Ejar's text is shown as is. |
| Renew, amend, terminate | Not in the API | Not built |
| Contract PDF | UAT-02 lists `download_pdf`; UAT-13 documents `GetContractDocumentDownload` for signed copies | `downloadContractDocument` returns the bytes of a contract document |
| Guarantor role | None in the API | Not offered |
| `PatchContractUnitService` | URL has no service id, and UAT-14 is unsure of the key ("Not sure UnitId= or UnitId=") | `UnitId` as documented. The fake matches the service by its type |
| `DeleteContractUnitService` | Uses `ContractUnitId`, unlike the other service calls (`UnitId`) | As documented |
| Electronic and registry deeds | Flat body, not JSON:API; 409 when owners mismatch | Flat body; 409 is an `EjarError` of kind `conflict`. `allow_owners_mismatch` is false unless the caller sets it |
| `PostProperty` layout | Multipart; exact form in a Postman file NHC has not sent | The caller builds the `FormData`. The fake accepts a flat `ownership_document_id` |
| Office wallet top-up | Creates an Ejar invoice | `rechargeOfficeWallet` refuses non-whole or zero amounts and an empty purpose. Never call it without a person confirming the amount |

## Routes (2026-11-24)

`POST /api/ejar`, one action per call. Each checks its permission in the route and again in the database under the caller's own access; what Ejar answers is written only by service-role functions (migration `20261124110000_pm_ejar_link_and_status.sql`).

| Action | Permission | Ejar call | Records |
|---|---|---|---|
| `activate` | `pm.ejar.office` | CreateActivationRequest (UAT-03, UAT-06) with the CR, else the unified number, and `ecrs` | `pending` with the BO UUID and request number, or `refused` with Ejar's E1.x code and its own words. Refused before calling Ejar when the office is missing what Ejar checks, or a request is open |
| `check_link` | `pm.ejar.office` | GetBrokerageAgreements (UAT-33) with the office's BO UUID | `approved` when Ejar answers; a 403 means still pending. **Assumed**: no call publishes the request's state |
| `contract_status` | `pm.ejar.send` | GetContractStatus (UAT-22) for a step registered on Ejar with its number | Ejar's status as an event in the step's history; the outcome the person recorded never changes |

Screens: the office link shows "Send the link request to Ejar" and "Check the manager's approval", and a registered contract in the Ejar log shows "Check on Ejar", only while `serviceOn('/api/ejar')` and to holders of the key.

The server needs (`.env.example`): `APP_EJAR_ENABLED`, `APP_EJAR_GATEWAY_URL`, `APP_EJAR_DIRECT_URL` (both on `config/ejar.json` `providerOrigins`), `APP_EJAR_EP_ID`, `APP_EJAR_AUTH_MODE` and its credentials, and `APP_EJAR_APPROVAL_PATH` once NHC publishes it.

**Not built, because the documents leave it open:** sending a whole lease to Ejar. It needs who pays Ejar's fee (`ejar_fees_paid_by`, asked of NHC), the answers to the mandatory terms, and the form for adding a property (in a Postman file NHC has not sent). The contract PDF (A12) and the brokerage agreement check before sending (A11) wait with it.

**The manual log (A9):** renew, amend and terminate are always recorded by hand, whatever `ejar_mode` says, because the API has none of them. Registering keeps its rule.

## Every documented operation (2026-11-22)

All 73 gateway operations in UAT-01 … UAT-33 are in `operations.ts`, plus activation, verify OTP and the unpublished approve/reject. `ejar-operations.test.ts` fails if one is missing. Each has a typed method in `client.ts` and a stateful answer in `fake.ts`:

- **Title deeds and owners:** `listDeeds`, `getDeed`, `createDeed`, `findOrCreateDeed` (paper, hojjat, other), `findOrCreateElectronicDeed`, `findOrCreateRegistryDeed`, `updateDeed`, `getDeedOwners`, `getDeedOwner`, `addDeedOwner`, `updateDeedOwner`, `removeDeedOwner`.
- **Properties and units:** `listProperties`, `addProperty`, `getPropertyUnits`, `addUnit`.
- **Correcting a draft:** `listContracts`, `removeUnit`, `removeProperties`, `getParty`, `updateParty`, `removeParty`, `getProxyDocuments`, `updateProxyDocument`, `removeProxyDocument`, `downloadProxyDocument`, `replaceSignedCopy`, `removeSignedCopy`, `downloadContractDocument`, `getFinancialInformation`, `updateFinancialInformation`, `getUnitServices`, `updateUnitService`, `removeUnitService`, `getRentalFee`, `updateRentalFee`, `getCustomTerms`, `setCustomTerms`, `getCommercialExtraInfo`, `updateCommercialExtraInfo`.
- **People, IBANs, office:** `updateIndividual`, `getIbans`, `updateIban`, `getBrokerageAgreement`, `rechargeOfficeWallet`.
- **Tenant rental score (Tech Hub):** separate client, see `docs/ejar-techhub.md`.

## Phase 2: data (migration `20261122100000_pm_ejar_connector_fields.sql`, **not applied anywhere**)

| What | Where |
|---|---|
| The office's Ejar link: CR or unified number, FAL number and expiry, "registered on Ejar", the manager who gets the SMS, activation state, Ejar's request number, BO UUID, and Ejar's last refusal (code plus its own Arabic and English text) | `app_pm_ejar_office`, one row per company |
| Ejar's "property" fields: National Address (4/5/4 digits), Ejar region/city/district ids, property type and use, facilities, title deed (type, number, Hijri issue date, place), Ejar ids | new columns on `app_pm_buildings` |
| Ejar unit type (41 values) and use, rooms, amenities, Ejar unit id | new columns on `app_pm_units` |
| Date of birth and its calendar, organisation registration date, Ejar entity id and verification time | new columns on `app_pm_parties` |
| IBAN with account holder name | `app_pm_ejar_ibans` |
| Ejar contract id | `app_pm_leases.ejar_contract_id` |

**Permissions:**
- `pm.ejar.office` sets up the office's link.
- `pm.ejar.send` prepares, sends and submits leases, and starts party approvals.

Both are seeded to the Manager role only; the owner gives them to other roles in Roles. Editing a record's Ejar fields uses the key that already edits that record (`pm.properties.manage`, `pm.parties.manage`, plus `pm.parties.identity` for date of birth and IBANs). Without `pm.parties.identity`, dates of birth are hidden and IBANs are masked.

**Functions:**
- `app_pm_ejar_office` and `app_pm_ejar_office_save` read and save the office's link.
- `app_pm_ejar_details` and `app_pm_ejar_details_save` read and save a building's, unit's or person's Ejar fields. Only the fields sent change.
- `app_pm_ejar_iban_action` adds or archives an IBAN.
- `app_pm_ejar_office_activation` records Ejar's answer about the link. It is **service role only**, so a browser can never mark an office as linked.

The office's CR and FAL cannot change while a request is pending or linked. A person Ejar has verified keeps their identity locked. The app wrapper is `src/lib/propertyManagement/ejar.ts`.

Not verified on a database yet: there is no local Postgres on the build machine. The offline chain and compatibility checks pass.

## Phase 3: readiness (migration `20261122100100_pm_ejar_readiness.sql`, **not applied anywhere**)

`app_pm_ejar_readiness(lease)` lists everything a lease still needs before it can go to Ejar. It follows Ejar's journey area by area: office, lease, unit, property and deed, owner (Ejar's lessor) and IBAN, tenants. Each item gives:
- a code;
- `error` (blocks sending) or `warning`;
- the record to open to fix it.

It returns no identity numbers, dates of birth or IBANs, only what is missing. It also works out what the connector will send: the contract type (commercial when the unit's Ejar use is commercial) and Ejar's billing type, mapped from the payment cycle (semiannual becomes `bi-annual`).

`app_pm_ejar_readiness_list()` returns the open leases not yet on Ejar, worst first. Both need `pm.ejar.send` and visibility of the lease.

Arabic and English wording for every code is in `READINESS_WORDS` (`src/lib/propertyManagement/ejar.ts`). A test fails if the migration returns a code without wording.

Judgement calls, which are warnings until NHC confirms:
- missing date of birth;
- missing region, city or district ids;
- a paper deed (Ejar does not check it);
- a guarantor (Ejar has no such role);
- a representative (needs a proxy document);
- a version that is not approved;
- a FAL expiring within 30 days.

## Phase 4: screens (Property management → إيجار)

`src/pages/PropertyManagement/EjarConnector.tsx`, shown on the existing Ejar page above the manual ledger. It uses the standard pieces only: `ScreenState`, `TextField`, `PhoneField`, `DatePicker` (with Hijri), `Switch`, `StatusChip`, `DataList`, `FailureBanner` and `Button`.

**Office link to Ejar** (shown to `pm.ejar.office` or `pm.ejar.send`; the form needs `pm.ejar.office`):
- the link's status as a chip, and the approval deadline while pending;
- Ejar's refusal in plain words: Ejar's own text when it sent one, otherwise our wording for its E1.x code, never the code itself;
- the details Ejar checks: CR or unified number, FAL number and expiry, "registered on Ejar", plus the manager who gets the SMS;
- what is still missing before a request can go.

The CR and licence lock while a request is pending or linked.

**The send button is not shown.** It needs `/api/ejar/activation`, which the product does not serve (rule 10), so the screen says the direct connection is not switched on yet. Adding that route is part of the capability change once the sandbox opens.

**Leases ready for Ejar** (`pm.ejar.send`): open leases not yet on Ejar, the ones missing something first. Opening one lists what it lacks, grouped by area in Ejar's order, blocking items before warnings, all in words.

**Checked:**
- In the local preview (`/property-management-preview.html?section=ejar&ejar=pending|refused|approved|fail`) at 1366 × 900 and 390 × 844, in Arabic and English.
- The loading, failed, empty and saved states.
- No sideways scroll.
- The new controls are at least 44 px tall on a phone.
- Locked fields are really disabled.
- `check-design.mjs` baseline unchanged.
- Render tests in `EjarConnector.test.tsx`.

**Not done:** the independent UI, workflow and release reviews (FEATURE-REVIEW), and a check on a deployed target.

## Next phases
4. Screens: office activation and refusal messages.

When the sandbox opens:
- put the UAT hosts, EP ID and credentials in the environment;
- add the Ejar capability (route switch, `guardedFetch` allowlist for Ejar's hosts only);
- run the journey test against the sandbox and fix the differences.
