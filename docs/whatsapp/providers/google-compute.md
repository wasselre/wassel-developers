# Google Cloud — gcloud commands used by the cloud-phone/WAHA setup

- Provider: Google Cloud (gcloud CLI; GA track unless noted)
- API version: gcloud reference current on read date; budgets GA uses `billingbudgets/v1`
- Read 2026-11-11 (docs only; nothing created or called)
- Sources (cloud.google.com/sdk/gcloud/reference/* now 301-redirects to docs.cloud.google.com/sdk/gcloud/reference/*):
  - .../projects/create, .../billing/projects/link, .../services/enable
  - .../compute/networks/create, .../compute/networks/subnets/create, .../compute/firewall-rules/create
  - .../compute/addresses/create, .../compute/addresses/describe
  - .../iam/service-accounts/create
  - .../secrets/create, .../secrets/add-iam-policy-binding, .../secrets/versions/add
  - .../compute/resource-policies/create/snapshot-schedule
  - .../compute/instances/create, .../compute/instances/describe, .../compute/instances/reset
  - .../compute/disks/add-resource-policies, .../compute/disks/snapshot
  - .../billing/budgets/create, .../beta/billing/budgets/create, .../beta/monitoring/channels/create
  - https://docs.cloud.google.com/compute/docs/regions-zones
  - https://docs.cloud.google.com/compute/docs/general-purpose-machines

## Zones and machine types

| Zone | Location | Series listed include E2? |
|---|---|---|
| me-central1-a | Doha, Qatar | yes (C3, C4, E2, N2, N2D, T2D, Z3-metal) |
| me-central1-b | Doha, Qatar | yes (C4, E2, M3, N2, N2D, N4, T2D) |
| me-central1-c | Doha, Qatar | yes (C3, C4, C4A, E2, M3, N2, N2D, N4, T2D, Z3-metal) |
| me-central2-a | Dammam, Saudi Arabia | yes (C2, C3, C3D, C4, C4A, E2, G2, G4, M2, M3, N2, N2D, N4, T2D) |
| me-central2-b | Dammam, Saudi Arabia | yes (C2, C3, E2, M2, M3, N2, N2D, T2D) |
| me-central2-c | Dammam, Saudi Arabia | yes (C2, C3, C3D, C4, E2, G2, M2, M3, M4, M4N, N2, N2D, N4, T2D) |

All six zones exist. The regions page lists series, not individual types; the E2 section of general-purpose-machines states "Machine types in this series are available in all regions and zones." E2 shared-core: `e2-small` 2 vCPU / 0.5 fractional / 2 GB; `e2-medium` 2 vCPU / 1 fractional / 4 GB. So e2-small/e2-medium are available in all six zones per the docs (stock/quota not documented).

## Commands

### Project and billing
```
gcloud projects create PROJECT_ID [--name=NAME] [--labels=KEY=VALUE,...] [--folder=ID | --organization=ID] [--set-as-default] [--no-enable-cloud-apis]
```
- PROJECT_ID: 6–30 chars, starts with lowercase letter, lowercase letters/digits/hyphens; immutable.
- `--name`: display name; defaults to project ID. `--labels`: keys start lowercase letter; keys/values lowercase letters, digits, `-`, `_`.
- No parent unless `--folder`/`--organization`. `cloudapis.googleapis.com` enabled by default.

```
gcloud billing projects link PROJECT_ID --billing-account=0X0X0X-0X0X0X-0X0X0X
gcloud services enable SERVICE [SERVICE ...] [--async]
```
Services: multiple per call; no maximum stated. Acts on current project unless `--project`.

### Network
```
gcloud compute networks create NAME --subnet-mode=custom [--bgp-routing-mode=regional|global] [--mtu=1300..8896]
```
`--subnet-mode`: `auto` (default), `custom`, `legacy` (deprecated). MTU default 1460.

```
gcloud compute networks subnets create NAME --network=NETWORK --range=10.10.0.0/24 --region=REGION [--enable-private-ip-google-access] [--stack-type=IPV4_ONLY|IPV4_IPV6|IPV6_ONLY]
```
Only `--network` is formally required; `--region` prompts if unset (interactive only). Stack default `IPV4_ONLY`.

```
gcloud compute firewall-rules create NAME (--allow=PROTO[:PORT[-PORT]],... | --action=ALLOW|DENY --rules=...) [--network=NET] [--direction=INGRESS|EGRESS] [--source-ranges=CIDR,...] [--target-tags=TAG,...] [--priority=0..65535] [--description=TEXT]
```
Defaults: network `default`; direction ingress; **source-ranges 0.0.0.0/0 when neither it nor `--source-tags` is given**; priority 1000; no target tags = all instances in network.

### Static address
```
gcloud compute addresses create NAME --region=REGION [--network-tier=PREMIUM|STANDARD] [--subnet=SUBNET] [--addresses=IP,...]
gcloud compute addresses describe NAME --region=REGION [--format=...]
```
Regional external may be PREMIUM (default) or STANDARD. `--labels` on `addresses create`: not documented on the GA page read. Getting only the IP: page only lists generic `--format` (e.g. `--format="value(address)"` is the usual form but that exact expression is not on these pages).

### Service account
```
gcloud iam service-accounts create NAME [--display-name=TEXT] [--description=TEXT]
```
NAME generates the account email (IAM_ACCOUNT). Name constraints not stated on that page.

### Secret Manager
```
gcloud secrets create SECRET --replication-policy=user-managed --locations=LOC1,LOC2 [--data-file=PATH|-] [--labels=K=V,...]
gcloud secrets add-iam-policy-binding SECRET --member=serviceAccount:EMAIL --role=roles/secretmanager.secretAccessor [--condition=...|None]
gcloud secrets versions add SECRET --data-file=PATH|-
```
- `user-managed` requires `--locations`. `-` reads stdin; PowerShell adds a trailing newline.
- `versions add` errors if the secret doesn't exist. Size limit not stated.

### Snapshot schedule
```
gcloud compute resource-policies create snapshot-schedule NAME --region=REGION --daily-schedule --start-time=HH:MM --max-retention-days=N [--on-source-disk-delete=keep-auto-snapshots|apply-retention-policy] [--storage-location=LOCATION] [--snapshot-labels=K=V] [--guest-flush] [--description=TEXT]
gcloud compute disks add-resource-policies DISK --zone=ZONE --resource-policies=POLICY[,...]
```
- `--start-time` is **UTC**, 24-hour `HH:MM`. Exactly one of daily/hourly/weekly. `--max-retention-days` required.
- `--on-source-disk-delete` default `keep-auto-snapshots`.
- `--storage-location` regional or multi-regional; if omitted, chosen near the disk.
- Policy must be in the same region as the disk.

### Instance
```
gcloud compute instances create NAME --zone=ZONE --machine-type=e2-small --boot-disk-size=20GB --boot-disk-type=pd-balanced --no-boot-disk-auto-delete --network=NET --subnet=SUBNET --address=ADDRESS_NAME_OR_IP --tags=TAG,... --labels=K=V,... --image-family=FAMILY --image-project=PROJECT --service-account=EMAIL --scopes=cloud-platform --metadata-from-file=startup-script=./startup.sh
```
| Flag | Documented behaviour / default |
|---|---|
| `--machine-type` | default `n1-standard-1` |
| `--boot-disk-size` | integer + KB/MB/GB/TB, multiple of 1 GB; unit default GB |
| `--boot-disk-type` | list with `gcloud compute disk-types list` (value `pd-balanced` above is illustrative, not from page) |
| `--[no-]boot-disk-auto-delete` | auto-delete on by default |
| `--network` / `--subnet` | subnet must belong to network; default network `default` |
| `--address` | IP or address resource name/URI; single instance only; exclusive with `--no-address` |
| `--tags` | network tags for firewall/routes |
| `--labels` | same rules as project labels |
| `--image-family` | latest non-deprecated image; default family `debian-12` |
| `--image-project` | project resolving image family |
| `--service-account` | default: project default SA |
| `--scopes` | `cloud-platform` = `https://www.googleapis.com/auth/cloud-platform`; `default` alias = storage-ro, logging write, monitoring write, pubsub, service mgmt ro, service control, trace append |
| `--metadata-from-file` | `KEY=LOCAL_FILE_PATH,...`; `-` = stdin; `startup-script` runs on start |

```
gcloud compute instances describe NAME --zone=ZONE [--format="yaml(name,status,disks)"]
gcloud compute instances reset NAME [NAME ...] --zone=ZONE
```
`reset` is a hard reset: "This will not perform a clean shutdown of the guest OS".

### Manual snapshot
```
gcloud compute disks snapshot DISK --zone=ZONE [--snapshot-names=NAME] [--storage-location=LOC] [--guest-flush] [--labels=K=V] [--description=TEXT] [--async]
```
Needs `compute.disks.createSnapshot`, `compute.snapshots.create`, `compute.snapshots.get`, `compute.zoneOperations.get`. Waits for READY/FAILED unless `--async`.

### Budget alerts
GA (`gcloud billing budgets create`):
```
gcloud billing budgets create --billing-account=ACCOUNT_ID --display-name="NAME (<=60 chars)" --budget-amount=100.75USD \
  --threshold-rule=percent=0.50 --threshold-rule=percent=0.75,basis=forecasted-spend \
  [--notifications-rule-monitoring-notification-channels=projects/P/notificationChannels/ID,...] \
  [--notifications-rule-pubsub-topic=projects/P/topics/T] [--disable-default-iam-recipients] \
  [--filter-projects=projects/P] [--calendar-period=month|quarter|year]
```
- Currency in `--budget-amount` must match the billing account's; omitted = account currency.
- `percent` 0.0–1.0; `basis` `current-spend` (default) or `forecasted-spend`.
- Up to 5 Monitoring channels, **in addition** to default IAM recipients (Billing Account Administrators and Users) unless `--disable-default-iam-recipients`.
- Beta track (`gcloud beta billing budgets create`) names the flags `--all-updates-rule-monitoring-notification-channels` (max 5) and `--all-updates-rule-pubsub-topic`; no deprecation note. GA page does not list the `all-updates-rule` names. Use the GA `--notifications-rule-*` names on GA.

**Email recipients = Monitoring email channels.** Create one channel per address, then pass its resource name:
```
gcloud beta monitoring channels create --display-name="Budget owner" --type=email --channel-labels=email_address=ADDRESS [--description=TEXT]
```
Beta command; the page does not document the output format, so read the created name with `gcloud beta monitoring channels list` (list command page not read). Name form `projects/{project_id}/notificationChannels/{channel_id}`.

## Open questions (docs silent)

1. Whether a GA `gcloud monitoring channels create` exists (page read was beta only).
2. Output of `channels create` (how to capture the channel name in a script).
3. `--labels` support on `compute addresses create` (GA).
4. Exact `--format` expression to return only the IP from `addresses describe` (generic `--format` only).
5. Service-account NAME length/charset constraints (not on that page).
6. Secret payload size limit.
7. Actual capacity/quota for e2-small/e2-medium in me-central1/2 (docs only say E2 is in all zones).
8. Whether budget emails to default IAM recipients are emails (page says "notifications").
</content>
</invoke>

### SSH for the rolling upgrade (read 12 November 2026)
Source: https://docs.cloud.google.com/sdk/gcloud/reference/compute/ssh
```
gcloud compute ssh [USER@]INSTANCE [--command=COMMAND] [--zone=ZONE] [--internal-ip | --tunnel-through-iap] [--strict-host-key-checking=yes|no|ask] [-- SSH_ARGS ...]
```
- `--command=COMMAND` runs one command on the VM, then the connection exits.
- `--tunnel-through-iap` tunnels SSH through Identity-Aware Proxy TCP forwarding; it excludes `--internal-ip`.
- `--zone` names the instance's zone; without it and without `compute/zone`, gcloud prompts (interactive only).
- The page does not say what happens without an external IP and without IAP. Our firewall admits port 22 only from the IAP range `35.235.240.0/20`, so `scripts/whatsapp-gateway/upgrade.mjs` always passes `--tunnel-through-iap`. Built to the published spec, not observed live.
