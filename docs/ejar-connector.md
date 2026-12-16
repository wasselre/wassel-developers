# Ejar (ECRS) connector

Status: **built against a fake Ejar, switched off.** `/api/ejar` exists behind `config/ejar.json` `enabled` (false) and answers 503; the server reaches Ejar only with `APP_EJAR_ENABLED=true` and Ejar's hosts and credentials in its environment, none of which are set. The Ejar migrations up to `20261216200000` are applied on TEST only; `20261228300000_pm_ejar_journey.sql` (sending a lease) is not applied anywhere. Nothing calls Ejar.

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
| `src/lib/ejar/journey.ts` | Sending one lease as one job (see Sending a lease), pure, tested against the fake in `journey.test.ts`. |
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
| Renew, amend, terminate | Not in the API | Recorded by hand in the Ejar log in every mode (A9) |
| Brokerage agreement's owner | UAT-33 gives no sample of an agreement | **Assumed**: each agreement carries the owner's identity number as `owner_id_number` and a `state`; only `active` counts |
| Registered contract's PDF | UAT-02 lists `download_pdf` without an address | **Assumed**: the contract's details carry `contract_document_id`, downloaded with `GetContractDocumentDownload`. Without it the send says the file is not offered yet |
| Individual entity fields | UAT-25 lists them; names not confirmed | **Assumed**: `id_number`, `id_type`, `date_of_birth`, `date_of_birth_type` |
| Unit rent | Ejar's `unit_rent` is not said to be yearly or for the whole period | **Assumed**: the lease version's yearly rent |
| Commercial term type | UAT-15 lists `unified_contract` and `open_contract` | **Assumed**: `unified_contract` for a commercial lease |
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
| `send_lease` | `pm.ejar.send` | The whole contract journey for one lease (see Sending a lease) | Each step and Ejar id through `app_pm_ejar_journey_save`; on registration the lease's Ejar number; the contract PDF once through `app_pm_ejar_journey_pdf` |
| `cancel_send` | `pm.ejar.send` | DeleteContract (UAT-20) for the send's draft, when there is one | The send cancelled, with a history line; the next send starts afresh |

Screens: the office link shows "Send the link request to Ejar" and "Check the manager's approval", and a registered contract in the Ejar log shows "Check on Ejar", only while `serviceOn('/api/ejar')` and to holders of the key.

The server needs (`.env.example`): `APP_EJAR_ENABLED`, `APP_EJAR_GATEWAY_URL`, `APP_EJAR_DIRECT_URL` (both on `config/ejar.json` `providerOrigins`), `APP_EJAR_EP_ID`, `APP_EJAR_AUTH_MODE` and its credentials, and `APP_EJAR_APPROVAL_PATH` once NHC publishes it.

## Sending a lease (A5, A11, A12; migration `20261228300000_pm_ejar_journey.sql`, not applied anywhere)

Built 16 Dec 2026 against the fake Ejar only. Behind the same switch: `config/ejar.json` `enabled` stays false, so `/api/ejar` answers 503 and the screens show no send button.

**The job** (`src/lib/ejar/journey.ts`, `runLeaseJourney`), for one lease version, in Ejar's order: the brokerage agreement, the draft contract, the unit, the tenants (found or created on Ejar), the financial information, the unit's rent, the rental fee, the mandatory terms (who pays Ejar's fee is chosen on the send's confirmation), submit, the parties' SMS approval, then the contract PDF.
- **Each step is saved** with Ejar's ids (`app_pm_ejar_journeys`, service role only), so a send resumes from its step after a crash.
- **Nothing twice.** Before a step that creates something, the journey saves which step it is sending (`attempting`). Any failure while that write is in flight (a lost, cut-off or unreadable answer, a conflict, even a refusal) leaves the send `unknown` with the write kept, and the next send reads Ejar first: the contract's units and parties, its financial information and rental fee. After a lost "make the draft", a draft is adopted only when exactly one on Ejar is surely this lease's (its dates and type, no other lease's, no units but this lease's, no tenants but this lease's people), reading every page of drafts up to 20; none, more than one, or too many pages leave the send `unknown` for a person, and the journey never makes a second draft by itself. A database or storage failure part way keeps the last saved step and ids: the end of a run releases only the lock (`app_pm_ejar_journey_release`).
- **The 7-day archive.** Ejar archives a draft not updated for 7 days. The send says when (`archive_by`) and warns from day 5; an archived draft stops the send, and the next send starts a new draft.
- **A11, the brokerage agreement, first.** The send reads the office's agreements (`GetBrokerageAgreements`, every page) and needs an active one for every owner. Without one nothing is sent, the refusal names the owner, and "What the lease lacks" shows it as its own item (`brokerage_agreement_missing`, naming the owner to whoever may see them) until a send finds the agreement. It is made only on Ejar's website.
- **A12, the PDF once.** Once Ejar registers the contract, the lease takes Ejar's number (`ejar_source` `connector`), and the PDF is downloaded once and kept in the company's own storage (`wassel-files`, `pm-ejar/<file id>.pdf`, the id fixed when the send starts) as a lease paper (`item_key` `ejar_contract`, origin `property_management`, so File AI never reads it). A repeat keeps nothing new. It opens to whoever sees the lease, in the lease's papers and in Papers.

**Before a send** (`app_pm_ejar_journey_claim`): connected mode (`ejar_mode` not `manual`, so manual mode is exactly as before); the office is linked; the lease is ready apart from the brokerage agreement (and the start date, once the draft exists); the building and unit already have their Ejar ids; the lease is not registered or being registered by hand; no other send of it is running (a 3-minute lock); and the lease version is the one the draft was made from. A lease changed after its draft was made is refused (`ejar_lease_changed`): cancel the send and send again, so the new values go in a new draft. After submit a change goes through Ejar's own amendment, and the send says so (`lease_changed_after_submit`). Who pays Ejar's fee is asked until the terms are on Ejar, then kept with the version that was sent.

**Stopping and starting again.** The last reason a send stopped and its next step (`refusal.code`, `refusal.next`) stay on the send record, and the panel shows them after any reload, with Ejar's own words. A draft Ejar archived, or a contract the parties rejected or that expired after submit, makes the next send start a new draft. `cancel_send` (`pm.ejar.send`, after a confirmation that says the draft is archived for good) closes a send not yet submitted. It reads the contract on Ejar first: a draft is archived (a refusal to archive is never swallowed: nothing is cancelled), an archived or vanished one needs nothing, and any other state (submitted after an unanswered submit, or by hand on Ejar's site) is refused with `ejar_send_submitted` and the send moves to waiting for the parties, so the next send can never submit a second contract and is never stuck. A send whose submit is in flight is not cancellable at all; it counts as submitted, so a lease change after it is a warning (`lease_changed_after_submit`) and the next send reads Ejar and moves on. Then the send is marked cancelled (with a history line) and the next send starts afresh. A draft the send never learned of (a lost "make the draft" no read could tie to the lease) may remain on Ejar until Ejar archives it after 7 days. A registered contract whose PDF Ejar does not offer or give yet keeps the send open (`pdf_not_offered`, `ejar_pdf_not_given`): «جلب ملف العقد» fetches only the file. Ejar refusing outright to make the draft (400/422 with its own words) is a refusal, not unknown.

**On the screen.** The step shows its loading and failed states (with Try again); it is hidden only from someone without `pm.ejar.send`. Every send that may reach submit shows the confirmation with the required notices (the fee question only while the payer is open); checking the parties and fetching the file go straight. "Cancel the send" is shown once a send exists, greyed with its reason when it cannot be used, and asks first (a danger button). In manual mode the send button is greyed with the reason; the manual log keeps "Register the contract" listed but greyed for a linked office in connected mode. Refusals another try cannot fix say what to do instead and offer no Try again. The day-5 archive warning names the day. Preview: `?screen=ejar-send&send=<state>` in `src/dev/screens/property/preview.tsx` (`ejarSendFixture.tsx`), checked by `property.mjs` (PM-EJAR-SEND-1, group money) at 390 and 1366 in Arabic and English. In manual mode, registering by hand a lease whose send waits for the parties shows a warning that it may be registered twice, and stays allowed.

**The manual log (A9).** Renew, amend and terminate are recorded by hand in every mode, because the API has none of them. In connected mode (`ejar_mode` not `manual`) registering by hand is refused for a linked office (`ejar_register_by_send`) and while a send of the lease is open (`ejar_send_open`), so a lease is never registered twice; the lease row is locked, so registering by hand never races a send's claim. The step picker leaves "Register the contract" out in the same case. Manual mode is exactly as before. **Owner question:** in connected mode with an office not yet linked, registering by hand is allowed (it is then the only way); confirm that this is wanted.

**Required notices (agreement articles 4.11 and 4.12).** Shown under the office link and on the send's confirmation (`EJAR_LEGAL_NOTICES` in `src/lib/propertyManagement/ejar.ts`). **Draft wording, awaiting the owner's approval:**
- «يُبرم العقد في نظام وصل ويُوثَّق في شبكة إيجار عبر الربط التقني.» / "The contract is made in Wassel and documented on the Ejar network through the technical link."
- «البيانات المرسلة إلى إيجار مملوكة لإيجار وفق أنظمتها.» / "Data sent to Ejar is owned by Ejar under its regulations."

**Checked:** `journey.test.ts` (happy path, timeout → unknown → no duplicate contract or tenant, resume after a crash, the 7-day warning and an archived draft, no agreement → nothing sent and the owner named, an agreement → the send goes ahead, Ejar's own words on a refusal, the PDF kept once after a lost answer), `routeActions.test.ts` (`send_lease`), `routeClient.test.ts`, `EjarConnector.test.tsx`, and the PGlite checks in `scripts/test-pm-ejar-journey-database.mjs` (only the server takes and saves a send, one at a time, each refusal, the named readiness item, the number written once, the PDF once and only for the lease's team, the manual log in both modes).

**Not done:**
- Tenant and owner portals do not show the Ejar contract (`file_pm_visible` and `app_pm_portal_files` leave out `ejar_contract`). The plan suggests offering it there; that is a later decision.
- Registering the building and unit on Ejar (deed, `PostProperty`, `PostUnit`): the property form is in a Postman file NHC has not sent, so a send refuses until they carry their Ejar ids (`ejar_property_not_on_ejar`). Proxy documents and deed scans (A14) are not sent.
- Representatives, several units in one contract, unit services and a brokerage fee are not sent.
- Nothing sets `ejar_mode` to `connector` yet; it is a workspace setting.
- No run against Ejar's sandbox; every assumption above is to be checked there.
- The Ejar contract PDF is owned by the company's first active system owner, so the sender gains no access outside the lease's rule. A company without a system owner falls back to the sender; a dedicated system account is not built.
- Changes to the lease's people (tenants) without a new lease version are not detected after the draft is made; only a new version is.
- `api/ejar.ts` still carries `regions: ['bom1']`, a Vercel leftover that Cloud Run ignores; left as is.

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
