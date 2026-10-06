# WhatsApp connection structure

Local implementation, 6 October 2026. No company phone supplied, gateway provisioned, QR scanned, remote migration applied, message sent, or live provider behavior verified. This work does not activate integrations.

## Source audit

The main Wassel checkout was at `167f4b2ba7b6d49b9eff7b69c04821cb981ba188` (June); the additional export checkout was at `4a6cdc0bfae8497736b7347448be223afdbc8e59` (August). The relevant later implementation was inspected through Git objects at `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`, also recorded by Alkhoyool provenance. Source files and documentation only were read; source environments, credentials, production resources and business rows were not accessed.

Actual paths traced: `api/whatsapp/session.ts`, `api/_lib/waha.ts`, `api/_lib/whatsappGateway.ts`, `api/webhook/waha.ts`, `api/_lib/chatIngest.ts`, `src/lib/waha/client.ts`, Settings connection/number components, app-store number persistence, and worker gateway/proxy/watchdog/scheduler code. The July direct-gateway guide still described NOWEB. The later runbook and incident material moved to a separate proxy secret and GOWS after a NOWEB pairing failure. The structure follows the later implementation, without copying its hosting addresses or accounts.

| Retained Wassel mechanism | Alkhoyool adaptation |
| --- | --- |
| WAHA gateway, persistent sessions/media, GOWS, QR session lifecycle | Independent gateway templates; own `alkhoyool_` session names; no number invented |
| Server-side provider API key; direct or proxy transport | Reviewed HTTPS origin binding to the independent project; separate non-AI proxy secret |
| Session status/QR polling and restart; per-session webhook configuration | Active administrator checks; registered session and company-phone checks; creation supported when a session is missing |
| Raw-body HMAC-SHA512 webhooks and `message.any` event stream | Reject foreign sessions, malformed signatures and oversized bodies; receipts, edits, revocations and reactions retained |
| Message mirror, private media, phone/LID matching, original attribution | Existing history preserved; unresolved ad IDs retained; existing Alkhoyool Sales intake and waiting RPCs reused |
| Customer line versus internal operations line | Draft purpose retained; operations/group conversations avoid lead intake |
| Immediate send and scheduled queue interfaces | Both explicitly inactive; no worker started; scheduling activation remains a later reviewed change |

Pairing configuration failures now propagate rather than being ignored. Webhook failures return a retryable response; success-only event deduplication prevents a failed delivery being consumed. A retry after message persistence still invokes the idempotent Sales intake event. Plain `message` notifications cannot suppress `message.any`. These are targeted reliability corrections to the inherited path.

## Prepared components

- `config/whatsapp.json`: provider, GOWS, own sales session, null gateway/proxy origins, all capabilities off.
- Settings → WhatsApp → Connection & numbers: Arabic/English draft form; phone optional now, normalized/validated when entered; separate sales and operations lines. Missing database installation or insufficient permissions is reported honestly.
- `20261006060242_alkhoyool_whatsapp_connection_structure.sql`: additive connection registry, manager-only draft RPCs and RLS; no numbers seeded and no historical records changed. Optimistic versions plus a transaction advisory lock protect competing saves. Browser writes cannot enable pairing, receiving, or alter an activated identity.
- Registry pairing and inbound approval are separate. Receiving requires an explicitly approved, matching `paired_phone`; saving a draft cannot create that approval. Administrator status responses verify WAHA's actual identity against the expected company phone.
- Existing guarded session/webhook/send routes remain guarded. No isolation inventory, shared policy or worker startup changes were made.
- `infra/whatsapp`: manual-profile gateway/HTTPS compose template with persistent volumes, private gateway port, blank required image/hostname/key inputs, and an optional restricted proxy module. These files have not been run or deployed.
- `whatsapp-preview.html`: development-only synthetic in-memory UI fixture; not a production build entry and does not save to Supabase.

## Later connection procedure

1. Supply the exact company phone and line purpose. Reserve integration work and coordinate the release with fresh main and the shared session board.
2. Review independent hosting, an explicitly pinned WAHA image and HTTPS hostname. Issue fresh Alkhoyool-only gateway, HMAC and optional proxy secrets. The template deliberately has no default source host, credentials or image tag. Confirm current [WAHA session](https://waha.devlike.pro/docs/how-to/sessions/) and [security](https://waha.devlike.pro/docs/how-to/security/) requirements for the selected image.
3. Under the Alkhoyool release lock, inspect the bound project's actual migration history before applying only the reviewed pending migration. Never reapply another session's Marketing, Sales, Inventory or Maqsam migration. Deploy through the repository release procedure.
4. Bind reviewed origins in configuration and server environment. Direct transport uses `WAHA_URL` and `WAHA_API_KEY`. Optional proxy transport uses `WAHA_PROXY_URL` and `ALK_WHATSAPP_PROXY_SECRET`; it never falls back silently to direct transport. `WAHA_WEBHOOK_SECRET` signs webhooks and `APP_URL` must match the own application. No browser secrets.
5. Make a reviewed capability change to the shared isolation policy/inventory and the connection flags. Initially approve pairing only for the saved registry session. QR pairing is administrator-only. Verify the actual `WORKING` identity; approve `paired_phone` and inbound processing separately through privileged reviewed configuration. No public draft RPC can perform activation.
6. Verify a disposable incoming interaction, history linkage, Sales assignment and duplicate retry, then one explicitly authorized outgoing message, delivery receipt and waiting/reply transition. Check the wrong-phone and foreign-session denial paths. Record actual results separately from local tests.
7. Enable scheduled sends/watchdogs only after their independent service, database permissions and worker routing are reviewed. AI replies, portal relay and media workers remain outside this initial connection scope.

The optional proxy is a handler module, not a running service. It needs wiring into an independently provisioned service. The inherited worker still contains its original proxy/startup path and remains disabled; do not assume it uses the new secret/module without a reviewed adaptation.

## Verification and remaining boundaries

Local checks cover draft persistence without a phone, phone normalization, stale saves, manager/agent/anonymous boundaries, forbidden activation/secret inputs, matching inbound approval, historical preservation, exact webhook signatures, provider/project binding, inactive capabilities, proxy route restrictions, and failed-delivery retries. The embedded PostgreSQL test serializes requests within one local connection; it proves version behavior, not contention between independent production connections.

The inherited chat mirror and conversation update are several writes, not one transaction. Unread counters and multi-process delivery races require real-provider/independent-connection reconciliation before activation. The outbound waiting reconcile still logs an inherited RPC failure; verify and harden that path during send activation. Inbound task creation itself uses Alkhoyool's authoritative idempotent Sales event ledger. No test here establishes live gateway reliability, provider license/image compatibility, media object transfer, worker availability or end-to-end sending.

Screenshots in `screenshots/` show the actual setup component using a labelled synthetic local preview. They are UI evidence, not live phone pairing evidence.
