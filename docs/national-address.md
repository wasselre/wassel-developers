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
  - A verified answer is kept as the buyer's address. «تحقق من عنوان آخر» checks new numbers, and the confirmed
    address stays until Saudi Post finds the new one.
- **Property → a building's Ejar details → «العنوان الوطني».** «تحقق من الأرقام لدى سبل» checks the numbers typed
  in that card, saved or not.
  - The building's details show «موثّق من سبل» while the card still holds the numbers that were checked.
  - When the street Saudi Post returns differs from the street box, the screen offers to copy it in. The person then
    saves the Ejar details as usual. The check itself changes no building field.

## Access

| Key | Workspace | Scope | Seeded to |
| --- | --- | --- | --- |
| `national_address.verify` | Sales | own / team / all (by the buyer, as `sales_client_scope`) | every role with `deals.view`, same scope |
| `pm.ejar.address_verify` | Property | not scoped; the building must be one the person sees under `pm.properties.view` | every role with `pm.properties.manage` |

Each key is checked at every layer:

- `/api/national-address` checks it with `requirePermission`.
- The endpoint then calls `app_national_address_may_verify` under the caller's own access, which refuses with
  `WS403` without the key and `WS404` for a buyer or building outside the person's scope.
- `app_national_address_saved` runs the same check before it returns the saved address.
- In the browser, `useHas` and `serviceOn('/api/national-address')` hide both screens.

## Switches

1. **Product switch:** `src/lib/isolation/nationalAddress.ts` `enabled` (off). While it is off, the route answers
   503 and both screens are hidden.
2. **Deployment switches:** `APP_NATIONAL_ADDRESS_ENABLED=true` and `APP_SPL_ADDRESS_API_KEY` on the server. Until
   both are set, the route answers «الربط مع سبل غير مهيأ في هذا الخادم بعد» and makes no outbound request.
3. **Egress:** `permitsNationalAddress` (in `api/_lib/networkIsolation.ts`) allows only:
   - a GET to `https://apina.address.gov.sa/NationalAddress/v3.1/Address/address-fixed-params`;
   - the query keys `buildingnumber`, `zipcode`, `additionalnumber`, `language`, `format`, `encode` and `page`;
   - no credentials or fragment in the address.

The key travels in the `api_key` header, so it can never appear in a URL or log line.

## Data

Every check is one row of `app_national_address_checks` (migration `20261206091544_national_address.sql`).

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
Wassel's single key.

- **Reuse:** a definitive answer (verified or not found) for the same three numbers is reused for 24 hours, with no
  new call. It is recorded for the new buyer or building with `reused = true`.
- **Per-person limit:** each person may make 20 calls to Saudi Post per hour. Failed calls count toward the limit;
  reused answers do not.
- **Quota exhausted:** when Saudi Post answers 403, the screen says Wassel's allowance is used up and to tell the
  system administrator.

For real use, ask Saudi Post to approve **Business** (4M calls a month) or **Unlimited** from the portal's
Products page. Saudi Post publishes no prices.

## What is built to the published documentation and not observed live

This was built on 6 Dec 2026 from Saudi Post's OpenAPI export and its Fixed Search page, then tested against
stand-ins (`api/_lib/nationalAddress/spl.test.ts`). It has not been observed live. Assumptions are marked ASSUMED in
`api/_lib/nationalAddress/spl.ts`:

- What Saudi Post sends when nothing matches. The documentation does not show it. The code treats an empty or
  missing `Addresses` list, `totalSearchResults: "0"`, or `success: false` with "no records" or "not found" wording
  as *not found*. Any other answer counts as unreadable and is shown as a failure, never as not found.
- 429 for the per-second limit. Only 401 (a wrong key) and 403 (the call limit) are documented.
- Field names keep their case. They are read case-insensitively anyway.
- Only an address whose three numbers exactly match the ones asked for counts as verified.

Saudi Post's terms of use for storing returned addresses were not published on the portal: the link is "#". Before
the feature is turned on for a customer, read the terms shown at subscription.

## Turning it on for the test company

1. In Saudi Post's portal (api.address.gov.sa), signed in as Wassel, subscribe to **Development** as «Wassel
   Platform». The owner accepts the terms and creates the key.
2. Put the primary key in Secret Manager for the test company's Cloud Run service as `APP_SPL_ADDRESS_API_KEY`, and
   set `APP_NATIONAL_ADDRESS_ENABLED=true`.
3. Apply `20261206091544_national_address.sql` to the test company, through the release process.
4. In a reviewed commit, set `enabled: true` in `src/lib/isolation/nationalAddress.ts`.
5. Check one real address on a test deal and on a test building, and record what Saudi Post actually answered for
   a match and for a no-match. Then correct the ASSUMED points above.
