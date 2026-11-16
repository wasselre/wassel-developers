# Meta data deletion callback (B12)

Build item B12 of the platform applications plan: Meta's **Data Deletion Request Callback** on the connect relay,
deleting the person's stored platform data in each company, a status page, and an in-app way for a company admin
to delete everything stored for one connection.

**Status: built to the published spec, not observed live.** Everything is off by default (§7). It must not be
switched on before the release gate in §10 passes.

## 1. Sources (read 13 November 2026)

| Source | What it gives |
| --- | --- |
| [Data Deletion Request Callback](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback) | Method, `signed_request`, parsing, payload example, response `{ url, confirmation_code }`, status page rule, 21-day list (FAQ) |
| [Fields in signed_request](https://developers.facebook.com/docs/reference/login/signed-request) | `algorithm` ("normally HMAC-SHA256"), `issued_at` (number), `user_id` (string) |
| [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business) | Token types (user token, business integration system user token); `GET /me` returns an `id` labelled `<APP_SCOPED_ID>` |
| [Basic settings](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings?locale=en_US) | Field for the deletion callback URL or instructions URL |

The page shows no "last updated" date. Meta's page has a PHP sample only.

## 2. What Meta sends and expects

- **Request:** HTTPS `POST` to the URL in App Dashboard → Settings → Basic → **Data Deletion Request URL**,
  with form field `signed_request`.
- **Format:** `<signature>.<payload>`, both base64url (`-`→`+`, `_`→`/`). Split on the first `.`.
- **Signature:** HMAC-SHA256 with the **app secret**, over the **encoded** payload string, raw bytes; compare with
  the decoded signature. Reject on mismatch.
- **Payload example from Meta's page:** `{ "algorithm": "HMAC-SHA256", "expires": 1291840400, "issued_at": 1291836800, "user_id": "218471" }`.
  `user_id` is the app-scoped user id.
- **Response:** `Content-Type: application/json`, `{ "url": "<status page>", "confirmation_code": "<alphanumeric>" }`.
  The code is unique per request. The status page must give a human-readable status, including a justification
  if deletion is refused.
- **Not documented:** retries, timeouts, or what Meta does with a failed callback.
- **Backstop:** Meta also emails a list of user ids every 21 days, downloadable from App → Advanced settings →
  "User Data Deletion Requests" for 60 days. Ids not in our records can be ignored.

What we check, in this order: exactly one `.`; both parts base64url (padding tolerated); the signature (constant time)
**before reading any field**; payload is a JSON object; `algorithm` is `HMAC-SHA256` (Meta's sample does not check it;
we do); `user_id` is a string of 1–32 digits; `issued_at` is a positive integer. `expires` is not used: it is the
expiry of a login token, not of the request. No freshness check is needed because a repeat is idempotent (§4).

## 3. How a company knows a Meta person's data

The registry (`app_social_connections`) did not record who at Meta granted a login: a Meta login's own row uses the
Wassel user id as `external_id`. So:

- After every Meta login stores its rows, `api/connect/callback.ts` reads `GET /{version}/me?fields=id` with the login
  token (`api/_lib/platformData/metaIdentity.ts`, egress permit `permitsMetaIdentity`: exactly that GET) and records the
  id against every row that login stored, in `app_social_connection_identities` (`app_social_identity_link`).
- This runs **whenever Meta Connect is on**, not only when deletion is on, so the links build up from the first login.
- A row the login stores again (a Page two people manage) **moves to the newer person**: the link function deletes that
  row's old links before adding the new one, because the row now holds the newer person's token. A's later deletion
  therefore does not delete B's live Page.
- This never fails a connection. If the id cannot be read, the rows stay unlinked, and §5 then reports `unverified`.
- **NOT CONFIRMED:** with a *business integration system user* token, whether `/me`'s id is the same id Meta puts in
  the deletion `signed_request` for the person who removed the app. This is release gate 1 (§10).

## 4. Routing: the stateless relay fans out (design)

The relay stores nothing (status/marketing.md judgment call 3) and the control project does not exist yet, so the
relay cannot look up which company holds a person. It asks every company:

1. Meta posts to `https://connect.wassel.re/data-deletion/meta`.
2. The relay verifies `signed_request` with `META_APP_SECRET`, then computes
   `confirmation_code = first 20 hex of HMAC-SHA256(K, "meta:<user_id>:<issued_at>")`, where
   `K = HMAC-SHA256(APP_CONNECT_STATE_SECRET, "wassel/platform-data-deletion/v1")`. The same request always gets the
   same code, so a retry or a replay (§10) finds the first result. No company or id can be read from the code.
3. It posts, concurrently (10 s timeout each), to `<origin>/api/platform-data/deletion` of every origin in
   `DATA_DELETION_COMPANY_ORIGINS`:
   `{"action":"delete","platform":"meta","provider_user_id":"<user_id>","confirmation_code":"<code>","requested_at":"<issued_at ISO>"}`
   with header `X-Wassel-Deletion-Signature: t=<unix>,v1=<hex HMAC-SHA256(K, "<t>.<body>")>`. Companies accept ±300 s.
   `K` is derived, so these signatures can never pass as Connect state tokens signed with the same secret.
4. Each company deletes what it holds and records the code; it answers `{ known: true, status, held }` (§5).
5. Only when **every** company recorded the request (`completed`, or `unverified` held for a check by hand) does the
   relay answer Meta 200 `{ "url": "https://connect.wassel.re/data-deletion/status?code=<code>", "confirmation_code": "<code>" }`.
   The code is a tracking code: whether the data is gone is what the status page says. If any company did not answer,
   did not know the code or failed, the relay answers 502 `{ "error": "deletion_incomplete" }` and the replay (§10) is
   the recovery.

Why this design: no new store and no new secret, the relay's existing company-origin rule
(`https://company.app.wassel.re` or `CONNECT_ALLOWED_ORIGINS`), and each company decides only about its own database.
The cost: every company learns the app-scoped id of a deletion request, even when it held nothing for that person.
They are all Wassel's own deployments and keep nothing from it (the log has the code only).

`DATA_DELETION_COMPANY_ORIGINS` is the list of every company deployment (fleet operations keeps it in step with the
fleet registry; up to 200). When `wd-control` exists, a small lookup there can replace the fan-out.

## 5. In each company

- `POST /api/platform-data/deletion` (`api/platform-data/deletion.ts`, `api/_lib/platformData/deletion.ts`): machine-only,
  timestamped HMAC as above. In the always-on core module, so a deletion works even if the plan drops marketing.
  Answers `{ known, status, held }` only, never accounts or counts.
- `app_platform_data_delete_person(platform, provider_user_id, code, requested_at)`, idempotent on the code
  (advisory lock + log row):
  - deletes every connection linked to that person, plus the accounts under them (an Instagram account under its
    Page) unless another person's login stored them last, dropping each Vault token;
  - the identity rows go with them (`ON DELETE CASCADE`);
  - a repeat with the same code returns a `completed` or `failed` result unchanged; an `unverified` one runs again and
    updates its log row (status, `held` stays true once true, `connections_deleted` adds up, `unlinked_remaining`, `completed_at`);
  - returns `completed` with `held` true or false; or **`unverified`** when client-owned Meta rows with no recorded
    person remain (stored before identities were recorded, or whose `/me` read failed). It never claims completion
    while such rows exist; Wassel checks them by hand (§10);
  - writes one `app_platform_data_deletions` row: code, platform, source `platform_request`, status, `held`,
    `connections_deleted`, `unlinked_remaining`, times. **No user id.**
- `{"action":"status","confirmation_code":...}` → `app_platform_data_deletion_status(code)` → `{status, held}` or unknown.
- **Deleted:** tokens in Vault, registry rows, the discovered Pages and Instagram accounts (the discovery cache is those
  rows), identity links.
- **Kept, and why:**
  - ad spend, holds, insights and billing rows: the company's financial records, about its own ad account, with no
    data about the person;
  - CRM leads and contacts: the company's own customer records, which it holds as controller under its own policy
    (leads retrieval is not built yet; B11 must revisit this);
  - published posts: the company's own content on its own Page, not data received from the person's Meta account;
  - `connected_by` on rows that stay: a Wassel user id, not Meta data; it goes when the row goes;
  - one-use Connect nonces: random values that expire.
- Token deletion: Supabase Vault 0.3.1 on the companies has `create_secret` and `update_secret` but **no
  `delete_secret`**. This migration replaces `app_private.social_token_drop` with `DELETE FROM vault.secrets WHERE
  name = …`, which also fixes the released disconnect and token rotation.

## 6. Admin: delete all stored data for one connection

- `POST /api/connect/erase` with `{ id }` (`api/connect/erase.ts`), permission **`marketing.connections_erase`**
  ("Delete all stored data for a connected account"). **Seeded to no role**: it cannot be undone, so system owners
  (who pass every check) give it to a role in that workspace's Roles settings.
- `app_social_connection_erase(id, by)` returns `{erased: true, confirmation_code}` after dropping the tokens and
  deleting the row and the accounts under it, with a log row (source `company_admin`, `requested_by`). It refuses
  (409) a **Wassel-managed** account, and a set that includes an **ad account while campaigns on that platform still
  hold wallet money** (open `app_ad_holds`), listing those campaigns. Holds do not record their ad account, so the
  check is per platform, the stricter side. Scheduled posts keep their account inside job payloads that SQL cannot
  read reliably, so they are not checked: the dialog says publishing and ads from the account stop (as disconnect does).
- Disconnect drops the token, marks the row `revoked` and sets `revoked_at`; reconnecting or reviving clears it. Erase removes the rows too.
- **Automatic purge within 30 days (migration `20261112302100`, built; applies with the next migration release):** the guarded pg_cron job `app-connection-purge` runs daily at 22:20 UTC (01:20 Riyadh), in the always-on core module so no marketing entitlement is required. It purges client-owned rows whose `revoked_at` is more than 29 days old, keeping the nightly job within the 30-day promise. Within each set found by `app_private.social_connections_with_children`, it deletes only revoked client-owned members: revoked children may go with an eligible parent even if revoked more recently, while live and Wassel-managed members stay untouched. A revoked child of a live parent becomes eligible on its own clock.
- A team-revoked Google customer purged while its login stays live leaves a suppression containing only platform, parent/customer ids and timestamps, not its name or a token, unless it still carries the re-add mark. Later sign-ins skip a suppressed customer. Re-add keeps `revoked_at` and clears suppression by registry UUID; after the row is gone, `app_google_ads_customer_readd_by_external_id` accepts the customer id and clears suppression without recreating a row, allowing the next sign-in to do so. Each purge also removes suppressions whose parent login no longer exists.
- Meta holds wait only for campaigns linked to the deleted ad account through `app_ad_holds.external_campaign_id`, or `campaign_ref` via `app_ad_platform_objects.external_id`, to `app_meta_objects.meta_id/ad_account_id`. Google holds follow `app_google_ads_campaign_account.connection_id`, including the selected customer's parent login. If the relevant campaign/account link is absent, that hold keeps the safer per-platform wait. Each waiting set/platform writes a `held` log row at most once per UTC day, deduped by a deterministic code from root id, platform and date.
- The purge calls `app_private.social_connections_erase`, so any token secret still referenced by a legacy revoked row is dropped and the registry/identity rows go exactly as in admin erase. A run that deleted something writes one completed `app_platform_data_deletions` row per platform with source `retention_purge`, that platform's count and no person id; an empty run writes no row. Connect details and Meta picker rows cascade, while campaign identity/account selections become null. Spend, holds, insights and billing records remain (§5). The job makes no outbound request and is not gated by the callback switches in §7.
- Screen: `src/components/platformData/EraseConnectionData.tsx`, on the design standard:
  - the button is hidden without the permission or while `/api/connect/erase` is off; `disabledReason` shows under it (W7);
  - `ConfirmAction` with **type the account name** before the red button works (P3.3), naming the accounts under it and
    "publishing and ads from this account stop";
  - 403 says who can give the permission; 409 lists the campaigns; any other failure says nothing is confirmed deleted
    yet and the red button retries (P5.3); all in the dialog's failure banner, nothing deleted;
  - 404 calls `onGone` (show `eraseGoneText`, reload the list);
  - success calls `onErased(code)`: show `EraseConnectionNotice` (lasting `role="status"`, the code in groups of four,
    "Copy code"), then reload the list.
- **Mounted on `/m/connections` (16 Nov 2026, `ConnectionsPage.tsx`)** as planned below. `accountsUnder` is every row whose
  `parent_external_id` is the account's `external_id`, on any platform, matching `app_private.social_connections_with_children`:
  - shown with `marketing.connections_manage` alone (not the connect switch), so a platform that was switched off can still be erased;
  - not shown when the account or any account under it is Wassel-managed (the server always refuses those);
  - the success notice names the account, takes focus and scrolls into view; the Meta picker and Google account choice reload;
  - a row's buttons wait (with the reason) only while that row or its card's connect is in progress.
  Where the steps below differ (separate `goneNotice` state, the `controls &&` guard), the points above apply.
  1. In `ConnectionsPage`, add state `erasedCode` and `goneNotice`; render `EraseConnectionNotice` above the cards when
     `erasedCode` is set, and the `goneNotice` text in the existing `notice` banner.
  2. In `ConnectionCard`'s live account `<li>`, right after «فصل الحساب», inside the same `controls &&` guard:
     `<EraseConnectionData connection={account} accountsUnder={rows.filter(r => r.parent_external_id === account.external_id)} ar={ar} disabled={Boolean(busy)} disabledReason={busy ? <busy text> : undefined} onErased={code => { setErasedCode(code); void load(); }} onGone={() => { setNotice(eraseGoneText(ar)); void load(); }} />`.
  3. The same on each «فُصلت سابقاً» row, guarded by `controls`.
  4. Keep `platformDataDeletionCapability.enabled` false until it is mounted and reviewed.
- Language: `ConfirmAction` reads the app language through `useStandardLanguage`, while `EraseConnectionData` takes
  `ar`. When mounting, pass `ar` from the same app-store language the page uses (`useAppStore(state => state.language === 'ar')`),
  so the dialog's own words and the erase texts never differ.
- Not changed: the shared `ConfirmModal` in `src/components/ui` (claimed by another session); the erase uses the
  standard `ConfirmAction` instead.

## 7. Switches and environment

| Where | Switch | Default |
| --- | --- | --- |
| Company | `src/lib/isolation/platformDataDeletion.ts` `enabled` (serves `/api/platform-data/deletion`, `/api/connect/erase`) | `false` |
| Company | env `APP_PLATFORM_DATA_DELETION_ENABLED=true`, and `APP_CONNECT_STATE_SECRET` | not set |
| Company | identity record (`/me`): `APP_CONNECT_ENABLED=true` and Meta enabled in `config/social-connect.json` | off |
| Relay | env `META_DATA_DELETION_ENABLED=true`, `META_APP_SECRET`, `APP_CONNECT_STATE_SECRET`, `DATA_DELETION_COMPANY_ORIGINS`; optional `CONNECT_RELAY_ORIGIN` (default `https://connect.wassel.re`) | not set |

`META_APP_SECRET` is the secret of the Meta app that holds the callback (the planned "Wassel Marketing" app). It lives
only on the relay and is never logged or returned.

## 8. Status page

`GET https://connect.wassel.re/data-deletion/status?code=<20 hex>`. The relay asks every company for the code and shows,
in Arabic and English, one of:

| State | When |
| --- | --- |
| Deletion complete | every company completed, at least one held data |
| No data held ("We hold no data linked to this Meta account") | every company completed, none held data |
| Request under review | a company holds the request as `unverified` (§5): deleted what it found, checking the rest by hand |
| In progress | some companies have the code, others not yet |
| Not completed | a company reported failure: contact us with the code |
| Request not found | no company knows the code |
| Status unavailable right now | the feature is off, a company did not answer, or the view limit was reached |
| Incomplete link | the code is missing or malformed (no company is asked) |

It never names a company. Layout: a "وصل · Wassel" line, a `role="status"` card, Arabic first then English, the code in
groups of four in a monospace block, a link to https://wassel.re/data-deletion. One small inline `<style>` allowed by its
SHA-256 hash in the CSP; system Arabic fonts; only B1 colours; 40rem wide, centred, 17px text. A 405 page for other methods.

Throttles (best effort, per edge instance): each code's result is kept for 30 seconds, and an address may make 20 views
a minute that ask the companies (then "Status unavailable", HTTP 429).

## 9. To register in Meta's App Dashboard (owner)

- **Data Deletion Request URL:** `https://connect.wassel.re/data-deletion/meta`
- Privacy policy and the public page `https://wassel.re/data-deletion` as before.

## 10. Enabling: release gates and recovery (owner and fleet operations, not done)

Release gates, in order. Do not switch the company capability or the relay on before each passes:

1. **Identity match (live).** On the test company, with Meta Connect on, connect a Wassel test Facebook account; confirm
   a row in `app_social_connection_identities`. Remove the app from that account (Settings → Apps and websites) so Meta
   calls the callback. **The `user_id` Meta sends must equal the recorded `/me` id.** If it does not (for example with
   system-user tokens), stop: the design in §3 needs a different routing key.
2. **Unlinked rows.** Count client-owned Meta rows with no identity on each company. While any exist, every deletion
   answers `unverified`. Reconnect those accounts (that records the person) or erase them, then re-check.
3. Deploy the relay with the environment in §7; set `DATA_DELETION_COMPANY_ORIGINS` to every company.
4. Apply the migration (it also fixes disconnect on Vault 0.3.1), mount the erase button (§6), switch the company
   capability and env on (test company first).
5. Open the returned status link; confirm the rows and Vault secrets are gone.

**Recovery when a company was down** (the callback answered 502, or the status page stays "in progress"), and for
Meta's 21-day list:

```bash
# Dry run first: prints each id, code and company, sends nothing.
node scripts/fleet/meta-data-deletion-replay.mjs --user-id <id> --issued-at <unix seconds>
node scripts/fleet/meta-data-deletion-replay.mjs --ids-file <one id per line> --issued-at <date of the list, unix seconds>
# Then send, with APP_CONNECT_STATE_SECRET and DATA_DELETION_COMPANY_ORIGINS set:
FLEET_ALLOW_PROVIDER_WRITES=1 node scripts/fleet/meta-data-deletion-replay.mjs ... --apply
```

It sends exactly what the relay sends (same signature and code), so companies that already finished answer with their
first result. It reports each company as deleted, held nothing, unverified (check by hand) or not confirmed, and exits
1 while any is not confirmed. Run it again for those.

**Unverified requests:** an operator lists `app_platform_data_deletions` rows with status `unverified` and resolves the
unlinked rows (gate 2); the code's status stays "under review" until then. After resolving, re-run the replay for the
listed codes' ids (same `--issued-at`, so the same codes): a replay re-runs an `unverified` request and completes it, while
a completed one is returned unchanged.

## 11. Tests

- `infra/connect-relay/api/deletion.test.ts`: Meta's documented payload signed as documented; valid, bad signature,
  tampered payload, wrong algorithm, malformed requests; fan-out and its signature; incomplete or unknown → 502;
  `unverified` still gets a tracking code; switches; every status state, the style hash, grouping, 405, the memo and
  the per-address limit; the shared signature vector.
- `api/_lib/platformData/deletion.test.ts`: the same vector, request parsing, signature, stale and unsigned requests, outcomes.
- `api/_lib/platformData/metaIdentity.test.ts`, `erase.test.ts`, `src/components/platformData/EraseConnectionData.test.tsx`
  (typed confirmation, disabled reason, 403/404/409/other, the lasting code notice and copy).
- `api/_lib/platformData/platformDataDeletion.database.test.ts` (PGlite with Vault 0.3.1, no `delete_secret`): disconnect
  and rotation drop secrets; deletion with Vault and children; idempotency; held false; `unverified`; two people on one
  Page; status; admin erase, its refusals; no access for signed-in people.
- `scripts/social-foundation-database.test.mjs` now models Vault 0.3.1 too and applies this migration.
- `scripts/fleet/meta-data-deletion-replay.test.mjs`: the replay matches the relay's signature and code, dry run by
  default, write switch, unconfirmed companies reported.
