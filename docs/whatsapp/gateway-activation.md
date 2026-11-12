# Alkhoyool WhatsApp gateway

## Source audit

Wassel's tracked source at `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`
in `C:/Users/rayan/Claude/wassell-files-phase3` contains the relevant deployment
guide (`docs/waha-doha-gateway.md`) and subsequent incident runbook
(`docs/runbooks/whatsapp.md`). No source production systems, credentials or
business records were accessed.

The July 24 guide moved the gateway from Fly to Google Compute Engine:
Doha `me-central1-a`, `e2-medium`, 30 GB persistent disk, startup script,
Caddy TLS and an IP-based sslip.io hostname. The July 29 incident runbook
replaced NOWEB with GOWS after number-linking refusals. The latter is the
engine baseline. Wassel kept its relay in general workers, separate from
the AI singleton. Its unrelated worker fleet is unnecessary for this gateway.

The retained structure is: WhatsApp Business on a dedicated Android cloud
phone; WAHA as its linked device; application requests through an authenticated
relay; HMAC-signed inbound events into the application's existing intake path.
The cloud phone's Saudi proxy is independent of the gateway VM.

Alkhoyool adapts the relay to a small service alongside WAHA on its own VM.
Only Caddy ports 80/443 are public; WAHA port 3000 stays inside Docker.
This closes the historical plain-HTTP public gateway hop. Only configured
tenant session routes are accepted. API keys and webhook configuration stay server-side.
Pairing attempts expire after two minutes and never restart automatically.
Stopping an attempt preserves credentials; logout and deletion are excluded.

## Implemented structure; application activation pending

The primary runtime is **`infra/whatsapp/compose.yml`**. The older
`infra/whatsapp-cloud-phone/compose.yaml` is a preparation reference, not the
provisioning target. The phone plan now agrees on `e2-medium`.

Prepared here:

- Immutable WAHA GOWS, Caddy and Node image digests in `images.json`.
- Persistent sessions, media and TLS volumes; bounded container logs.
- Scoped relay, private gateway authentication, request size/time limits.
- Two-phase Google Cloud provisioning with explicit independent project IDs,
  custom network, IAP-only SSH, VM identity limited to one Secret Manager bundle,
  retained boot disk and daily snapshots retained for seven days.
- Admin-only phone-code linking for registered `+966539488231`, QR fallback,
  no-store responses, identity verification and manual retries.
- Protected webhook configuration: HMAC plus an existing Alkhoyool Vercel
  automation bypass header. The key must never appear in a query, browser,
  source file or log. Project-wide deployment protection stays enabled.

The registry session remains `app_sales`. The independent application
bindings remain Supabase `bcarvwvdwybriatohjoz` and Vercel
`prj_3JCxT3zGMQ1nKh955sobce5A2HAx`.
The independent gateway was provisioned on 2026-10-06 after the owner approved
US$40/month hosting. No pairing was attempted, no migrations were applied, and
no application capabilities were enabled by this build. Docker execution was
verified on the cloud host; no Docker runtime is installed locally.
The subsequent local pairing-only capability diff is recorded in
`pairing-capability.md`; its production release and privileged registry update
are still pending. Private bundle/settings are preserved outside the checkout
under the session's private directory; no credentials are tracked in Git.

### Verified hosting, 2026-10-06

- Project: `app-whatsapp-261006` (number `740918563526`).
- Billing: `01C4B2-C0CB46-1AE540`, selected under the owner's instruction to
  inspect available credit. Its console showed US$300 available (100%), with
  expiry 2027-01-03. The other three accounts showed no promotional credit.
- VM: `app-whatsapp`, Doha `me-central1-a`, `e2-medium`, 30 GB standard
  persistent disk. Boot-disk auto-delete is disabled; daily snapshots retain
  seven days. VM identity can read only its independent bootstrap secret.
- Origin: `https://app-34-18-30-200.sslip.io`. Normal TLS validation and
  `/healthz` returned 200 with `gatewayReachable=true`. Authenticated relay
  session listing returned `[]`; unauthenticated access returned 401.
- A full VM reset recovered to healthy HTTPS through its startup script.
- Manual snapshot `app-whatsapp-recovery-261006` reached READY. A temporary
  VM restored from that snapshot passed the same TLS, health, authenticated
  empty-session and unauthorized-access checks, using `curl --resolve` to
  target the clone while retaining certificate validation. This proves boot
  recovery of the prepared empty gateway, not recovery of a paired phone's
  credentials or customer history. The disposable clone is removed afterward.
- Project-scoped monthly gross-cost budget
  `d9cf9a5a-55dc-421a-b2db-49ec87aebbd3` tracks US$40 excluding credits.
  It has no email recipients or threshold notifications and is not a hard cap.

The production application's registry remains unpaired and its WhatsApp flags
remain off. No inbound/outbound customer activity or live AI behavior has been
verified. Operator SSH identity was verified, but noninteractive `sudo` was
unavailable; container administration through that identity remains to resolve.

## Reviewed cost candidate, 2026-10-06

Google's public calculator, with Doha, regular on-demand `e2-medium`, 730 hours
and a 30 GiB **standard** persistent disk, showed **US$29.72/month**.
An active VM IPv4 costs US$0.005/hour: **US$3.65/month** at 730 hours.
That gives **US$33.37/month before snapshots, Secret Manager, traffic and tax**.
The calculator's separate IP item showed zero and is not used as pricing evidence.

The approved budget is **US$40/month**, subject to renewed verification of
snapshot and traffic assumptions and the selected billing account. This is
an approval threshold, not a guaranteed provider billing cap. No commitments
or negotiated discounts were selected. Phone/proxy purchases are separate;
their costs are separate from this approved recurring server expense.

Pricing evidence:

- [Google Cloud calculator](https://cloud.google.com/products/calculator)
- [Public IPv4 pricing](https://cloud.google.com/vpc/network-pricing)
- [Disk and snapshot pricing](https://cloud.google.com/compute/disks-image-pricing)
- Local screenshots: `output/whatsapp-gateway-build` in the planning workspace.

Google CLI and billing-console authentication were renewed by the owner.
The CLI's historical default project must never be used; every provisioning
command passes the independent Alkhoyool project explicitly.

## Mac provisioner (Node)

`provision.mjs` is the macOS provisioner. The older `provision.ps1` remains
available for the existing Windows runbooks. Both have `project` and `host`
phases. The Node version is a dry-run unless `--apply` is present: it prints one
JSON gcloud argument list per line and runs no gcloud, tar, Git or lock command.
Every applied gcloud call uses `execFile` without a shell and includes the
explicit project and `--quiet`.

```sh
node scripts/whatsapp-gateway/provision.mjs --plan <local-plan> --phase project
node scripts/whatsapp-gateway/provision.mjs --plan <local-plan> --phase project --apply
node scripts/whatsapp-gateway/provision.mjs --plan <local-plan> --phase host --address <verified-own-ip> --bundle-dir <absolute-private-directory>
node scripts/whatsapp-gateway/provision.mjs --plan <local-plan> --phase host --address <verified-own-ip> --bundle-dir <absolute-private-directory> --apply
```

The plan allows only Doha regions `me-central1` and `me-central2`, a zone in the
selected region, `e2-small` or `e2-medium`, and a gateway ID such as `gw-01`.
Snapshots use the same region. Wassel creates an email Cloud Monitoring
notification channel once, in the console or with
`gcloud beta monitoring channels create --display-name="Budget owner" --type=email --channel-labels=email_address=ADDRESS`,
then reads its full resource name. The private plan must list one to five of those
existing names as `budgetNotificationChannels` (an empty list is refused, so no
gateway exists without its spending alert); the provisioner does not create
channels. The project phase always creates a monthly, project-filtered
budget with spend and forecast alert thresholds using the GA
`--notifications-rule-monitoring-notification-channels` flag. This is notification
only, not a spending cap. Applying requires the
release lock owned by this exact worktree and branch. The host phase checks the
project labels and refuses an existing VM. The bundle must be absolute and
outside the checkout.

For a reviewed WAHA upgrade, put the ordered gateway/session list in a private
JSON file and inspect `node scripts/whatsapp-gateway/upgrade.mjs --gateways
<file> --digest sha256:<64-lowercase-hex>`. Only `--apply` snapshots, pins
`infra/whatsapp/images.json`, restarts one gateway and waits for every session
to become `WORKING` before moving to the next.

## Tenants

List each company in the plan as `tenants: [{tenant: "company"}, ...]`. Tenant
names use lowercase letters and digits. A normal tenant's sessions must start
with `app_<tenant>_`; its key cannot list, create, control, send through or read
files from another tenant's sessions. Session listings are filtered on the
relay even if the caller asks for `all=true`. Each tenant has its own session
limit and token-bucket request rate.

Prepare the bundle with
`node scripts/whatsapp-gateway/prepare.mjs <verified-own-ip> <absolute-private-directory> <local-plan>`.
The relay reads the hash-only table from `GATEWAY_TENANTS_FILE` (a `tenants.json`
path) or `GATEWAY_TENANTS` (the same JSON inline). `tenants.json` contains SHA-256
key hashes, never plain keys. `tenant-keys.json` contains one random plain key
per tenant, is written with mode `0600`, is never printed and is not packed for
the VM. Deliver each key only to its own company's server configuration.

An existing single-company server can use one entry with `legacy: true`; its
prefix is `app_`, so an existing session such as `app_sales` keeps working. A
legacy entry is refused when any second tenant exists. The previous single
`APP_WHATSAPP_PROXY_SECRET` configuration also remains accepted in that mode.
Relay logs contain only tenant names, route names and counters, never keys,
message bodies, pairing codes or phone numbers.

## Provision after approval and authentication

Follow `docs/session-process.md`: fresh main, clean rebase, checks, then an
Alkhoyool release lock covering this branch/worktree for remote changes.
If another session owns the lock, wait. Do not clear it by age alone.

1. Renew the owner's Google login. List only the candidate independent project
   and billing accounts; never inspect Wassel's project. Confirm the selected
   billing account with the owner and check permissions/quota for Doha.
2. Produce a starting plan with `node scripts/whatsapp-gateway/plan.mjs` from
   this company's own environment. Save the approval, verified quote, timestamp,
   billing selection, gateway ID and tenants in an ignored local plan. It
   intentionally starts with budget zero, no billing account and no tenants.
   The validator rejects stale estimates, changed resource bindings, mutable
   images, over-budget plans and invalid tenant, region or machine settings.
3. Review the exact project-phase argument lists with the Node dry-run above.
4. After authorization, apply the project phase. This creates the dedicated
   project/network/identity/static IP, then stops. Record actual resources; do
   not blindly repeat after a partial failure.
5. Verify that new static IP and prepare the bundle with the tenant command
   above. Fresh random secrets stay outside the source checkout; existing keys
   cannot be overwritten. On Windows, verify local NTFS access; Unix mode bits
   alone do not enforce Windows permissions. Neither `.env.vercel` nor
   `tenant-keys.json` is bundled onto the VM. Add only the independently issued
   existing Alkhoyool deployment bypass key to that local server configuration
   through a private operation.
6. Review the host-phase dry-run, then apply it under the same lock. The startup
   script reads its one secret bundle and starts the containers. The disk and
   snapshots stay in the dedicated project.
7. Verify TLS, unauthorized denial, own session route access, container restart,
   disk persistence, snapshot creation and a **real snapshot restore** using
   only synthetic state before linking. Disk snapshots are crash-consistent;
   the restore must prove the engine state is usable. WAHA's session autostart
   remains off during preparation. Review its recovery setting separately when
   enabling a live session. Monitor disk and snapshot growth before approval.

## App wiring and bounded live acceptance

Provisioning does not activate the app. Prepare and review a separate capability
diff with the actual own origin and selected transport, and integrate on fresh
main. Do not broadly enable disabled workers, arbitrary HTTP, AI or schedules.
The server settings use `WAHA_PROXY_URL`, `APP_WHATSAPP_PROXY_SECRET`,
`WAHA_WEBHOOK_SECRET`, `APP_URL` and `APP_WHATSAPP_WEBHOOK_BYPASS`.
Check the existing isolation/API checks against the exact target before release.

Create/update only the registered session with its signed webhook configuration.
Power on the dedicated Alkhoyool phone within its approved runtime allowance.
Link using the phone's **Linked devices** menu. Phone-code requests are single
POSTs while `SCAN_QR_CODE`; code failure offers QR instead of a retry loop.
The owner handles any account verification. Do not re-register or buy a new number.

Require `WORKING` and an exact `me.id` match to the registered phone before
reporting connected. With approved test participants, verify inbound text/media
and acknowledgements, original history access, duplicate-event intake, returning
client tasks, authorized outbound messages, agent/admin boundaries and a gateway
restart. Never resend unknown-delivery messages blindly. Stop and investigate
after a refused/expired link. No blanket retry watchdog is introduced.

Record app deployment SHA, own host/identity and each actual live observation
separately from local checks. Keep the release lock until verification/recovery
is recorded. AI replies remain disabled; their project catalog, model credentials,
runtime and evaluations need their own reviewed activation.

## Local verification

`scripts/verify-session.ps1` covers isolation, service factories, build,
application tests, synthetic local database checks, session-tool tests, worker
typecheck and dependency audits. The application tests cover pairing deadlines,
webhook configuration, role/capability gates, registered phone selection, wrong
identity, working-session preservation and provider error privacy.
`node --test control/whatsapp/test/*.node.mjs infra/whatsapp/tenancy.node.mjs scripts/whatsapp-gateway/test.mjs`
adds 26 focused plan, provisioner, upgrade and tenant-relay tests. UI screenshots
use the actual bilingual help component with **DEMO-CODE**, not a real linked
session. Hosting observations are listed above; application integration and live
WhatsApp behavior are still pending.

The rolling upgrade (`scripts/whatsapp-gateway/upgrade.mjs`) reaches each host with
`gcloud compute ssh INSTANCE --zone=ZONE --tunnel-through-iap --command=COMMAND`: the
firewall admits port 22 only from Identity-Aware Proxy (`35.235.240.0/20`). Its snapshot
step uses `gcloud compute disks snapshot DISK --zone=ZONE --snapshot-names=NAME`. Both are
checked against docs/whatsapp/providers/google-compute.md; built to the published spec,
not observed live.
