# National Address verification (Saudi Post)

Owner decision, 6 Dec 2026: Wassel checks a Saudi National Address against Saudi Post's (SPL) own National Address
API, using one platform key that Wassel holds. Only the building number, postal code and additional number are
checked. The feature has no "address by phone" lookup, no lookups, maps or district boundaries, no scraping, and no
reseller (Wathq, Elm/Rowad or others).

It only shows information. No deal or Ejar step waits for it.

## Where it appears

- **Sales → a deal → «العنوان الوطني للمشتري».** This shows the buyer's confirmed address, or three boxes for the
  numbers from the buyer's National Address certificate with a secondary «تحقق لدى سبل» button. The deal's current
  step keeps the page's one main button.
  - A verified answer is kept as the buyer's address. «تحقق من عنوان آخر» checks new numbers. The confirmed address
    stays on screen, and stays the buyer's address until Saudi Post finds the new one.
  - The section sits after the deal's steps, before the team's notes, so the current step is never pushed down by
    the numbers form (decision 6 Dec 2026).
  - A person who may only see the address (`national_address.view`) gets the address, with no boxes or button.
- **Property → a building's Ejar details → «العنوان الوطني».** «تحقق من الأرقام لدى سبل» checks the numbers typed
  in that card, saved or not.
  - The building's details show «موثّق من سبل» while the card still holds the numbers that were checked.
  - When the street Saudi Post returns differs from the street box, the screen offers to copy it in. The person then
    saves the Ejar details as usual. The check itself changes no building field.

## Access

| Key | Workspace | Scope | Seeded to |
| --- | --- | --- | --- |
| `national_address.view` | Sales | own / team / all (by the buyer, as `sales_client_scope`) | every role with `deals.view`, same scope |
| `national_address.verify` | Sales | own / team / all (by the buyer); also lets the person see the address | every role with `deals.view`, same scope |
| `pm.ejar.address_verify` | Property | not scoped; the building must be one the person sees under `pm.properties.view` | every role with `pm.properties.manage` |

Each key is checked at every layer:

- `/api/national-address` checks it with `requirePermission`.
- The endpoint then calls `app_national_address_may_verify` under the caller's own access, which refuses with
  `WS403` without the key and `WS404` for a buyer or building outside the person's scope.
- `app_national_address_saved` runs the same check before it returns the saved address, accepting
  `national_address.view` or `national_address.verify` for a buyer.
- In the browser, `useHas` and `serviceOn('/api/national-address')` hide both screens, and the deal's boxes and
  button need `national_address.verify`.

Seeing a stored address costs nothing; a check spends Wassel's shared calls. That is why the two Sales keys are
separate: the owner can keep checks to the people who hold the buyers' certificates.

## Switches

1. **Product switch:** `src/lib/isolation/nationalAddress.ts` `enabled` (on in code since the owner approved the
   release to the test company, 6 Dec 2026). Set to false, the route answers 503 and both screens are hidden.
2. **Deployment switches:** `APP_NATIONAL_ADDRESS_ENABLED=true` and `APP_SPL_ADDRESS_API_KEY` on the server. Until
   both are set, the route answers «الربط مع سبل غير مهيأ في هذا الخادم بعد» and makes no outbound request.
3. **Egress:** `permitsNationalAddress` (in `api/_lib/networkIsolation.ts`) allows only:
   - a GET to `https://apina.address.gov.sa/NationalAddress/v3.1/Address/address-fixed-params`;
   - the query keys `buildingnumber`, `zipcode`, `additionalnumber`, `language`, `format`, `encode` and `page`;
   - no credentials or fragment in the address.

The key travels in the `api_key` header, so it can never appear in a URL or log line.

## Data

Every check is one row of `app_national_address_checks` (migration `20261208073201_national_address.sql`).

- **Contents:** the target (a client record or a building), the three numbers, and the outcome (`verified`,
  `not_found` or `failed` with its reason). For a verified check it also holds the address Saudi Post returned:
  street, district, city, region, latitude, longitude and the three numbers. It records who checked and when.
- **Who writes:** only service-role functions (`app_national_address_begin`, `app_national_address_record`), after
  Saudi Post has answered. Nobody can record an address Saudi Post did not confirm. Row security is on with no
  policies, and the browser has no grants on the table.
- **What counts:** the buyer's or building's address is its latest verified check.
- **Deletion:** a client's or building's checks are deleted with it.
- **Language:** Saudi Post is always asked in Arabic. That is the address's official form, and everyone gets the
  same answer.

## Protecting the quota

Saudi Post's free **Development** plan allows 100 calls a month, at one call every 5 seconds. Every company shares
Wassel's single key, so `app_national_address_begin` decides before each call, in this order:

1. **Reuse:** a definitive answer (verified or not found) for the same three numbers within 24 hours is given again,
   with no call. It is recorded for the new buyer or building with `reused = true`.
2. **Pause:** for 24 hours after Saudi Post answers 403 (its call limit), and for 1 hour after it answers 401 (it
   refused the key), no call is made. Reused answers are still given.
3. **The company's monthly share:** the company may make `monthly_calls` calls in a Riyadh calendar month.
4. **Each person's hourly calls:** `hourly_calls_per_person` calls in the last hour.
5. Otherwise the call is reserved in `app_national_address_calls` and counted. One company step runs at a time (an
   advisory lock), so parallel requests cannot pass a limit together. When Saudi Post answers "busy" (429, ASSUMED to
   cost nothing), the call is given back, so «إعادة المحاولة» does not spend the person's or the company's calls.
   Every other answer stays counted. The month is Riyadh's calendar month, whatever the database session's time zone.

The shares live in the company's one row of `app_national_address_settings`, which only the service role changes
(Wassel's fleet, by SQL). Defaults: 15 calls a month and 5 an hour, so about six companies fit in Saudi Post's free
plan. Raise them once Saudi Post approves a larger plan.

Each refusal says what to do, and offers «إعادة المحاولة» only where trying again now can help (Saudi Post busy or
not answering, the connection, the database). The allowance used up, the company's month, the person's hour, a
refused key and a missing connection say so with no retry, and tell the person they can carry on with their work.

Nobody at Wassel is told automatically yet when Saudi Post's limit or a refused key stops checking. The fleet
monitor (`app_private.fleet_monitor_summary`) does not report this feature; adding it is a follow-up for the fleet.
Until then, `SELECT reason, max(checked_at) FROM app_national_address_checks WHERE outcome = 'failed' GROUP BY 1`
on a company shows it.

For real use, ask Saudi Post to approve **Business** (4M calls a month) or **Unlimited** from the portal's
Products page. Saudi Post publishes no prices.

## What is built to the published documentation and not observed live

This was built on 6 Dec 2026 from Saudi Post's OpenAPI export and its Fixed Search page, then tested against
stand-ins (`api/_lib/nationalAddress/spl.test.ts`). It has not been observed live. Assumptions are marked ASSUMED in
`api/_lib/nationalAddress/spl.ts`:

- What Saudi Post sends when nothing matches. The documentation does not show it. The code treats an empty or
  missing `Addresses` list, `totalSearchResults: "0"`, `success: false` with "no records" or "not found" wording, or
  addresses whose numbers can be read but none match as *not found*. Any other answer, including a list of addresses
  none of whose three numbers can be read, counts as unreadable and is shown as a failure, never as not found (which
  would be reused for a day).
- Saudi Post's monthly period. The plan says "per month"; whether that is the calendar month or the subscription's
  month is not published. The 24-hour pause after its 403 does not depend on it.
- 429 for the per-second limit. Only 401 (a wrong key) and 403 (the call limit) are documented.
- Field names keep their case. They are read case-insensitively anyway.
- Only an address whose three numbers exactly match the ones asked for counts as verified.

Saudi Post's terms of use for storing returned addresses were not published on the portal: the link is "#". Before
the feature is turned on for a customer, read the terms shown at subscription.

## Turning it on for the test company

1. In Saudi Post's portal (api.address.gov.sa), signed in as Wassel, subscribe to **Development** as «Wassel
   Platform». The owner accepts the terms and creates the key.
2. Put the primary key in Secret Manager in the test company's project, as the secret
   `wd-test-app-app-spl-address-api-key` (the service's naming), readable by the Cloud Run service's runtime account.
   On the service, set `APP_SPL_ADDRESS_API_KEY` from that secret and `APP_NATIONAL_ADDRESS_ENABLED=true`. Settings on
   the service survive later deploys.
3. Apply `20261208073201_national_address.sql` to the test company with `node scripts/fleet/release-test.mjs`.
4. In a reviewed commit, set `enabled: true` in `src/lib/isolation/nationalAddress.ts` (done in the release commit).
   A company on that code without step 2 sees the section, and a check says checking with Saudi Post is stopped.
5. Check one real address on a test deal and on a test building, and record what Saudi Post actually answered for
   a match and for a no-match. Then correct the ASSUMED points above.
