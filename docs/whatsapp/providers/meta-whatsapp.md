# Meta WhatsApp Cloud API: provider spec

- **Graph API version:** `v27.0`. The Graph API changelog calls it the latest version, and the Embedded Signup implementation page says to set `FB.init` to "the latest API version: v27.0". The changelog table gives no release date for v27.0. Its newest dated row is v26.0 (released 2026-07-29). Some pages still show older versions in their samples: the Tech Provider onboarding page uses `v21.0` for code exchange, register and messages, and the Cloud API landing page uses `v17.0`. Build against `v27.0`.
- **Read 2026-11-11.** These are documentation reads only. No Graph API calls were made, and no apps or tokens were created.
- **Sources** (`/docs/whatsapp/...` redirects to `/documentation/business-messaging/whatsapp/...`):
  - https://developers.facebook.com/docs/whatsapp/embedded-signup
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/override
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/share-and-revoke-credit-lines
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
  - https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput
  - https://developers.facebook.com/docs/whatsapp/cloud-api and https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
  - https://developers.facebook.com/docs/graph-api/changelog and https://developers.facebook.com/docs/graph-api/overview/rate-limiting
  - https://whatsappbusiness.com/products/platform-pricing/ (Meta's own rate page; `business.whatsapp.com` redirects here)
- **Method:** Pages were read with WebFetch. Code and JSON blocks were copied from the same pages' `.md` source on developers.facebook.com, because WebFetch only returns summaries.

---

## 1. Embedded Signup

### Versions (versions page)

| Version | Released | Available until | Status |
|---|---|---|---|
| **v5** | 2026-10-20 | TBD | **Latest** ("The latest Embedded Signup Version is: `v5`") |
| v5-public-preview | 2026-10-20 | TBD | current |
| **v4** | 2025-10-08 | TBD | current |
| v4-public-preview | 2026-05-12 | TBD | current |
| v3, v3-public-preview | 2025-05-29 / 2025-08-14 | 2026-10-15 | deprecated |
| v2, v2-public-preview | 2023-01 / 2025-08-14 | 2026-10-15 | deprecated. v2 WABA-only sharing works until 2026-11-16 |

How each version is selected:
- Requests that name v2 or v3, name no version or name an invalid one are served as v4.
- **v4:** `extras: {}` is the base. Selecting products in a Facebook Login for Business configuration (login variation = Embedded Signup) sets the integration to v4 automatically.
- **v5:** `extras: { version: "v5" }`.
- **v4-public-preview:** `version: "v4-public-preview"` plus a new login configuration.
- `sessionInfoVersion` (value `3`) applies **only to v2 / v2-public-preview**. For v5 it "is not an input".
- `features: [{ name: "<FEATURE_NAME>" }]`. `app_only_install` (v3+, v4, v5) grants API access with a granular BISU token without creating a SUAT.

### SDK, `FB.init`, `FB.login`

The code below is verbatim from the implementation page.

```html
<!-- SDK loading -->
<script async defer crossorigin="anonymous" src="https://connect.facebook.net/en_US/sdk.js"></script>
```
```js
window.fbAsyncInit = function() {
  FB.init({
    appId: '<APP_ID>', // your app ID goes here
    autoLogAppEvents: true,
    xfbml: true,
    version: '<GRAPH_API_VERSION>' // Graph API version here
  });
};

const launchWhatsAppSignup = () => {
  FB.login(fbLoginCallback, {
    config_id: '<CONFIGURATION_ID>', // your configuration ID goes here
    response_type: 'code',
    override_default_response_type: true,
    extras: {
      setup: {},
    }
  });
}

const fbLoginCallback = (response) => {
  if (response.authResponse) {
    const code = response.authResponse.code;
    // send code to server
  }
}
```

| Param | Value / note |
|---|---|
| `appId` | App ID from the App Dashboard |
| `autoLogAppEvents` | `true` |
| `xfbml` | `true` |
| `cookie` | **not documented**. It is not in the sample. |
| `version` | `v27.0` |
| `config_id` | Facebook Login for Business configuration ID |
| `response_type` | `'code'` |
| `override_default_response_type` | `true` |
| `extras.setup` | `{}`. Pre-fill data goes in `setup` (for example `business: { name: ... }`), per the versions and pre-filled-data pages. |
| `extras.featureType` | `whatsapp_business_app_onboarding` (v2 to v4). `only_waba_sharing` and `marketing_messages_lite` are v2 only. Blank means the default flow. |
| `extras.sessionInfoVersion` | `"3"`, required only for v2 |
| `extras.version` | `"v5"` / `"v4-public-preview"` / `"v3"` |

The code is **30-second TTL**. It is returned only when the customer clicks **Finish**.

### Message event (session logging)

The origin check in Meta's sample is `if (!event.origin.endsWith('facebook.com')) return;`. Meta does **not** document an exact-origin list such as `https://www.facebook.com` or `https://web.facebook.com`. The sample uses a suffix match. After the check, run `JSON.parse(event.data)` and keep only `data.type === 'WA_EMBEDDED_SIGNUP'`.

```
{
  data: {
    phone_number_id: '<CUSTOMER_BUSINESS_PHONE_NUMBER_ID>',
    waba_id: '<CUSTOMER_WABA_ID>',
    business_id: '<CUSTOMER_BUSINESS_PORTFOLIO_ID>',
    ad_account_ids: [...],        // only if selected
    page_ids: [...],              // only if selected
    dataset_ids: [...],           // only if selected
    catalog_ids: [...],           // only if selected
    instagram_account_ids: [...], // only if selected
    waba_ids: [...]               // only multi-WABA flows
  },
  type: 'WA_EMBEDDED_SIGNUP',
  event: '<FLOW_FINISH_TYPE>',
}
```

| `event` | Meaning | `data` fields |
|---|---|---|
| `FINISH` | Cloud API flow completed | as above |
| `FINISH_ONLY_WABA` | Completed without a phone number | as above (no phone number) |
| `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` | Completed with a WhatsApp Business app number (coexistence) | as above. `waba_id` = the converted Messaging account ID. |
| `FINISH_GRANT_ONLY_API_ACCESS` | Grant-only API access flow | as above |
| `CANCEL` | Abandoned | `current_step` (for example `PHONE_NUMBER_SETUP`) |
| `ERROR` | The user reported an error | `error_message`, `error_code`, `session_id`, `timestamp` (Unix ms, as a string) |

Clicking Finish or closing the popup on the final screen both count as success, and both send the session info. Only Finish returns the code.

### Coexistence (WhatsApp Business app onboarding)

- v2 to v4: `extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" }`. This is Meta's sample. `sessionInfoVersion` matters only for v2.
- v5: on by default. To opt out, use `features: [{ name: "whatsapp_business_app_onboarding", enabled: false }]`.
- **Countries:** not documented on the page read. Error `3441042` ("feature unavailable in the number's region") exists.
- Limits:
  - Fixed 20 mps.
  - Not available on Cloud API: groups, disappearing messages, view-once, live location, voice and video calls, business tools, messaging tools, business profile, Channels.
  - Broadcast lists are disabled and existing ones become read-only.
  - Chat sync covers the last 6 months of 1:1 chats.
  - Windows and WearOS companions are unsupported.
  - Messages sent from the app do not open CSWs and do not affect pricing.
- After onboarding:
  - Subscribe to `account_update`, `history`, `smb_app_state_sync` and `smb_message_echoes`.
  - **Skip phone registration.**
  - Request contacts sync (`sync_type: smb_app_state_sync`) and history sync (`sync_type: history`). Each can be requested only once and must happen **within 24 h**. Otherwise the customer must re-onboard.
  - History covers 180 days in 3 phases, and `progress` 100 means done. Media IDs are sent only for the last 14 days.
  - Error `2593109` means history sharing was declined.

## 2. Code exchange

```
curl --get 'https://graph.facebook.com/v21.0/oauth/access_token' \
-d 'client_id=<APP_ID>' \
-d 'client_secret=<APP_SECRET>' \
-d 'code=<CODE>'
```
(Verbatim from the Tech Provider page. Use `v27.0`.)

| Item | Value |
|---|---|
| Params | `client_id`, `client_secret`, `code`, all required. Call server to server. |
| `redirect_uri` | **not documented**. It is not in the documented request. |
| `grant_type` | not documented |
| Response | `access_token`, `token_type` (`"bearer"`) |
| Token type | Business Integration System User access token ("business token"), scoped to that onboarded customer |
| Lifetime / expiry | **not documented** on the access-tokens or onboarding pages |
| Revocation | not documented |

## 3. Subscribe the app to the WABA

`POST https://graph.facebook.com/v27.0/<WABA_ID>/subscribed_apps` with header `Authorization: Bearer <BUSINESS_TOKEN>`. The response is `{"success": true}`.

| Body field | Rule |
|---|---|
| (none) | Subscribes to the app's default callback. Posting with no body also **removes** an existing override. |
| `override_callback_uri` | Required when overriding. Max 200 characters. |
| `verify_token` | Required when overriding. No maximum length. |

- `GET /<WABA_ID>/subscribed_apps` returns `data[]` with `whatsapp_business_api_data {id, link, name}` and `override_callback_uri`.
- Phone-level override: `POST /<PHONE_NUMBER_ID>` with `webhook_configuration: {override_callback_uri, verify_token}`. To clear it, send `override_callback_uri` as `""`. To read it, use `GET ?fields=webhook_configuration`.
- Precedence: phone override, then WABA override, then the app default.
- Template and account-level webhooks always go to the app default.
- An override requires the app to already be subscribed on the WABA.
- `subscribed_apps` counts toward the WABA management rate limit (see section 9).

## 4. Register the phone number

```
curl 'https://graph.facebook.com/v27.0/106540352242922/register' \
-H 'Content-Type: application/json' \
-H 'Authorization: Bearer EAAJB...' \
-d '{"messaging_product": "whatsapp", "pin": "212834"}'
```

| Field | Rule |
|---|---|
| `messaging_product` | `"whatsapp"`, required |
| `pin` | Required. A 6-digit two-step verification PIN. If 2SV is already on, use the existing PIN. |
| `data_localization_region` | Optional. ISO 3166 alpha-2 code for local storage: AU, ID, IN, JP, SG, KR, DE, CH, GB, BR, BH, ZA, AE, CA. **SA is not listed.** |
| Response | `{"success": true}` (Tech Provider page). The registration page shows no response body. |
| Limit | 10 register or deregister requests per number per 72 h moving window. Over the limit returns `133016`, and the number is blocked for 72 h. |

- Deregister: `POST /<PHONE_NUMBER_ID>/deregister`. It shares the same limit and is not allowed for coexistence numbers.
- Errors: `133005` (wrong PIN), `133006` (number must be verified first), `133008` (too many PIN guesses), `133009` (PIN entered too quickly), `133010` (number not registered), `133015` (number recently deleted, deletion pending), `133004` (server unavailable), `133016` (rate limit), `200` (deregister without `whatsapp_business_messaging`).
- Coexistence numbers: **do not register.**

## 5. Credit line sharing (Solution Partners only)

- The credit line page is written for Solution Partners only. It does not mention Tech Providers.
- The Tech Provider onboarding page has the **customer add their own payment method** in WhatsApp Manager instead (Step 6).
- Endpoints:
  - Get the credit line ID: `GET /<BUSINESS_ID>/extendedcredits`.
  - Share: `POST /<EXTENDED_CREDIT_LINE_ID>/whatsapp_credit_sharing_and_attach` with `waba_currency` and `waba_id`.
  - Legacy share sequence: `whatsapp_credit_sharing`, then `whatsapp_credit_attach`.
  - Revoke: look up `owning_credit_allocation_configs`, then `DELETE /<allocation-config-id>`.
- Rate limit: 5,000 calls/hour per app.

## 6. Status webhook `pricing` and `conversation`

| `statuses[]` field | Values / notes |
|---|---|
| `status` | `sent`, `delivered`, `read`, `played`, `failed` |
| `recipient_id` | User phone number (or group ID). Omitted when the message was sent to a BSUID and no phone number is available. |
| `recipient_user_id` | BSUID. Omitted in `failed` when the message was sent to a phone number. |
| `recipient_parent_user_id` | Present only when parent BSUIDs are enabled |
| `pricing.billable` | Boolean. **Slated for deprecation.** Use `type` and `category` instead. |
| `pricing.pricing_model` | `PMP` (per-message). `CBP` appears only in webhooks sent before 2025-07-01. |
| `pricing.type` | `regular` (billable). `free_customer_service` (to 2026-09-30: utility or non-template messages in a CSW; from 2026-10-01: 1:1 service within the free tier). `free_entry_point`. `free_group_customer_service`. |
| `pricing.category` | `authentication`, `authentication-international`, `group_marketing`, `group_service`, `group_utility`, `marketing`, `marketing_lite`, `referral_conversion`, `service`, `utility` |
| `pricing.subtype` | `paid_exempt` only (free service messages for eligible governments and non-profits) |
| `conversation` | **Still present, but narrowed.** For v24.0+ it is omitted unless the message is in an open free entry point window. Fields: `id`, `expiration_timestamp` (`sent` only), `origin.type` (`authentication`, `authentication_international`, `marketing`, `marketing_lite`, `referral_conversion`, `service`, `utility`). |

Pricing is sent on `sent`, or on `delivered`/`read`, never on both. A Meta Business Agent category value in status webhooks is **not documented**.

Documented example (marketing message, `sent`):
```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [
              {
                "profile": {
                  "name": "Pablo M."
                },
                "wa_id": "16505551234",
                "user_id": "US.13491208655302741918"
              }
            ],
            "statuses": [
              {
                "id": "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQUFERjg0NDEzNDdFODU3MUMxMAA=",
                "status": "sent",
                "timestamp": "1750030073",
                "recipient_id": "16505551234",
                "recipient_user_id": "US.13491208655302741918",
                "conversation": {
                  "id": "72b14d6bd5407799e66f64d1b338e567",
                  "expiration_timestamp": "1750116480",
                  "origin": {
                    "type": "marketing"
                  }
                },
                "pricing": {
                  "billable": true,
                  "pricing_model": "PMP",
                  "type": "regular",
                  "category": "marketing"
                }
              }
            ]
          },
          "field": "messages"
        }
      ]
    }
  ]
}
```

## 7. Business-scoped user IDs (BSUID) and usernames

**Format.** A BSUID is the ISO alpha-2 country code, a dot, then up to 128 alphanumeric characters, for example `US.13491208655302741918`. A parent BSUID adds `ENT`, for example `US.ENT.11815799212886844830`. BSUIDs are scoped to a business portfolio and regenerate when the user changes their number.

**Dates:**

| Date | Change |
|---|---|
| Early April 2026 | BSUIDs appear in webhooks |
| 2026-06-29 | Businesses can reserve and claim usernames |
| July 2026 | Sending to BSUIDs supported |
| Early July 2026 | `REQUEST_CONTACT_INFO` button available |
| 2026-11-05 | Latest changelog entry: errors 147006/147007, Block API accepts parent BSUID |

**When the phone number is still included.** The number is included if any of these hold:
- the business number messaged or called the user within the last 30 days;
- the business number received a message or call from the user within the last 30 days;
- the user is in the contact book.

These checks run **per business phone number**.

| Location | Field |
|---|---|
| Messages: contacts | `contacts[].user_id` (always present), `contacts[].wa_id` (may be omitted), `contacts[].parent_user_id` (when enabled), `contacts[].profile.username` (if the user has one) |
| Messages: message | `messages[].from_user_id` (always present), `messages[].from` (may be omitted), `messages[].from_parent_user_id` |
| Statuses | `statuses[].recipient_user_id`, `recipient_parent_user_id`, `recipient_id` (may be omitted). On `failed`, `contacts` is omitted entirely. |
| Send | `recipient: "<BSUID>"` with `recipient_type: "individual"`, without `to`. If both are sent, `to` wins. |
| ID change | System message `user_changed_user_id` on the `messages` field, with `system.previous_user_id` / `previous_parent_user_id`. `user_id_update` is not subscribable. |

Meta's guidance is to key users on `user_id` / `recipient_user_id`.

Documented example (user with a username, phone number withheld, parent BSUIDs enabled):
```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [
              {
                "profile": {
                  "name": "Sheena Nelson",
                  "username": "realsheenanelson"
                },
                "user_id": "US.13491208655302741918",
                "parent_user_id": "US.ENT.11815799212886844830"
              }
            ],
            "messages": [
              {
                "from_user_id": "US.13491208655302741918",
                "from_parent_user_id": "US.ENT.11815799212886844830",
                "id": "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=",
                "timestamp": "1749416383",
                "type": "text",
                "text": {
                  "body": "Does it come in another color?"
                }
              }
            ]
          },
          "field": "messages"
        }
      ]
    }
  ]
}
```

Username errors:

| Code | Meaning |
|---|---|
| `147005` | Transfer required but not requested |
| `147006` | Number is also used with the WhatsApp Business app |
| `147007` | Number already has a different username in `reserved` status |
| `130429` | Username change limit: 2 changes per rolling 14 days |

## 8. Pricing

- **Model.** Since **2025-07-01**, Meta charges per delivered business-to-user message, by category and by market (the recipient's calling code). Users are never charged.
- **Categories.** There are 5: marketing, utility and authentication (templates), plus service and Meta Business Agent (non-template). Meta Business Agent was added 2026-07-01.
- **CSW.** The window is 24 h. It opens and resets on each user message or call. Non-template messages are allowed only inside an open CSW.
- **Free entry point (FEP).** Opened by a Click to WhatsApp ad on Android or iOS. It lasts up to **7 days**. Marketing, utility, authentication and service messages are free inside it. Meta Business Agent messages are still charged. The window is tracked per business-number/user pair.
- **From 2026-10-01:**
  - 1,000 free service messages per business phone number per month. They do not roll over, and charging starts at the 1,001st.
  - Utility messages in a CSW are now **charged**. Before that date, service messages and utility-in-CSW were free.
  - Government and non-profit service messages stay free beyond the tier until 2027-12-31.
- **Volume tiers.** Utility and authentication only. Tiers are per market and category, counted across the portfolio, and reset monthly.
- **Rate cards.** The rate card covers 47 markets (39 countries and 8 regions), effective 2026-10-01 in the Messaging account timezone.
  - Interactive rates: https://business.whatsapp.com/products/platform-pricing#rates
  - Per-currency CSV and PDF files are on https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing#rate-cards-and-volume-tiers. A **SAR** rate card has been available since 2026-04-01.
- **Saudi Arabia.** It is a **standalone market on Meta's own rate card** (SA, +966).
  - Utility and authentication rates were lowered 2025-10-01.
  - The marketing rate was raised 2026-04-01 and again 2026-10-01.
  - **The rate values themselves were not readable.** The docs page links to CSV/PDF files whose URLs are not in the page text, and the whatsappbusiness.com page loads values dynamically. Read them manually from the USD or SAR CSV. No third-party figures are used here.
- **Billing currency.** Set at account creation. Currency Migration APIs can change it.

## 9. Errors and rate limits

| Code | Meaning |
|---|---|
| `0` / `190` | Token invalid or expired |
| `3`, `10`, `200`–`299` | Permission or capability not granted |
| `4` | App call rate limit |
| `80007` | WABA rate limit (Cloud API error-codes page) |
| `80008` | WhatsApp Business Management API BUC rate limit (Graph rate-limiting page) |
| `130429` | Message throughput exceeded |
| `131056` | Pair rate limit (same sender to same recipient) |
| `131057` | Throughput upgrade in progress (up to 1 minute) |
| `133016` | Register/deregister limit |
| `368`, `131031` | Integrity: account restricted |
| `100` | Invalid parameter |
| `131047` | More than 24 h since the user's last message. Send a template. |
| `131026` | Undeliverable |
| `132000`, `132001` | Template parameter count mismatch / template does not exist |
| ES `2655093`, `2655049`, `2494028` | WABA already shared with another partner |
| ES `3441030`, `3441049` | Number already registered / already connected to another platform |
| ES `3441042` | Coexistence feature unavailable in the number's region |
| ES `2388098`, `2494067` | WABA count caps |

The full Embedded Signup list is on the errors page.

| Limit | Value |
|---|---|
| WABA management API | 200 calls/hour per app per WABA. 5,000/hour for active WABAs (at least one registered number). Endpoints counted include `subscribed_apps`, `phone_numbers` and `message_templates`. Usage is reported in the `X-Business-Use-Case-Usage` header. |
| Credit line APIs | 5,000 calls/hour per app |
| Throughput | 80 mps per number by default. Coexistence numbers are fixed at 20 mps. The automatic upgrade to 1,000 mps requires: unlimited messaging limit, at least 100K unique users outside CSWs in a 24 h window, and quality YELLOW or better. |
| Registration | 10 requests per 72 h per number |
| Code TTL | 30 s |
| Coexistence sync | Within 24 h, once per sync type |

## Open questions

1. **v4 or v5?** v5 (2026-10-20) is the latest, and its coexistence option is on by default. Wassel needs to decide which to target. The v5 session-info object and event payload differences are not documented on the pages read.
2. **Business token lifetime and refresh.** Not documented. Confirm whether it ever expires.
3. **`redirect_uri` in code exchange.** It is absent from Meta's sample. Confirm that the JS SDK popup flow never needs it.
4. **Exact origin allow-list.** Meta only shows `endsWith('facebook.com')`. Decide whether to tighten it to `https://www.facebook.com` / `https://web.facebook.com`. Neither is documented.
5. **Coexistence country list.** Not on the page read. KSA eligibility is unconfirmed.
6. **Saudi rate values.** Need a manual read of the USD/SAR CSV rate card.
7. **WABA rate-limit error code.** The pages conflict: `80007` vs `80008`. Handle both.
8. **`billable` deprecation date.** Not given.
9. **Meta Business Agent `pricing.category` value.** Not listed in the status reference.
10. **Wassel's role (Tech Provider or Solution Partner).** This determines credit-line sharing versus the customer's own payment method.
