# WhatsApp pairing capability prepared for release

The owner approved dedicated hosting and the gateway is verified separately in
`gateway-activation.md`. This change prepares the application to link its existing
registered company number. It has not yet been deployed or activated in the database.

## Reviewed boundaries

`config/whatsapp.json` approves pairing through the exact independent HTTPS relay
`https://alkhoyool-34-18-30-200.sslip.io`. Direct gateway access is unconfigured.
The only newly permitted application route is `/api/whatsapp/session`; its
handler requires an active administrator and an approved registry row. Phone-code
requests use that row's `expected_phone`, never a caller-provided phone.

Server egress permits only session listing/creation, the exact
`alkhoyool_sales` session's status/config/start/restart/stop, and its QR or
phone-code endpoints. The relay validates the session in create bodies as well.
Other hosts/sessions, sending, deletion/logout and arbitrary query parameters
remain denied. Requests cannot follow redirects. Configuration stays server-side;
the browser sees only sanitized status or expiring pairing material.

Inbound, outbound, scheduled sending, media workers, portal relay, AI and generic
external actions remain disabled. No session autostart/watchdog is enabled.
Pairing does not prove chat ingestion or AI quality. Receiving and manual sending
need a subsequent reviewed change after the exact phone identity is verified.

## Release procedure

1. On an explicit deployment request, acquire the release lock, fetch/rebase,
   inspect and pass full checks against the independent resource bindings.
2. Configure production server-only `WAHA_PROXY_URL`,
   `ALK_WHATSAPP_PROXY_SECRET`, `WAHA_WEBHOOK_SECRET`, `APP_URL`, and
   `ALK_WHATSAPP_WEBHOOK_BYPASS` from independent settings. The bypass is the
   existing Alkhoyool automation key; keep deployment protection enabled. Do not
   copy the WAHA API key into Vercel or put credentials in URLs/logs.
3. Inspect actual migration history and the `alkhoyool_sales` registry row.
   No new schema migration is required. Approve only that row for pairing after
   verifying `expected_phone=+966539488231`, purpose sales, unpaired/inbound off.
   Use a transaction/version check, increment version and update its timestamp;
   preserve every other row and historical record. Rollback disables that row
   again, without deleting phone credentials or client history.
4. Release and verify the exact production SHA/alias. Check unauthenticated and
   nonadministrator denial, then administrator pairing status through the app.
5. Power the dedicated DuoPlus phone within its approved allowance. Link once
   through WhatsApp Business Linked devices, using code or QR. Require WORKING
   and the exact registered phone identity. Stop on failure/expiry; no retry loop.
6. Record live evidence and release the lock. Keep inbound/sending off until the
   identity and their separate capability changes are reviewed and verified.

Local tests cover the route and host/method/path restrictions, disabled and
foreign bindings, redirects, administrator/registry checks, expected-phone
selection, pairing deadlines, and provider error privacy. UI captures use
DEMO-CODE and are not live linking evidence.
