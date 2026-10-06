# Alkhoyool WhatsApp: cloud Android phone and linked CRM gateway

Owner-provided business number: **+966539488231**. Preserve this exact number; do not buy a replacement cloud number.

## Where the actual Business app lives

The **WhatsApp Business Android app (`com.whatsapp.w4b`) runs on a dedicated DuoPlus cloud Android phone**. It is the primary registered device. A dedicated proxy provides the phone's network connection. The existing Saudi number receives WhatsApp verification through its actual SIM/account holder; a cloud Android device does not automatically provide ownership of that number or receive its SMS.

The **WAHA GOWS cloud server is a separate linked device**, paired from WhatsApp Business on the DuoPlus phone. It connects messaging to Alkhoyool OS. The app does not run in WAHA, Vercel, or Supabase. This preserves the source integration rather than substituting an Android-only messenger for the CRM.

```text
Existing Saudi number +966539488231
  → dedicated DuoPlus Android 15 phone + dedicated proxy
      → WhatsApp Business (primary app)
          → Linked Devices: Alkhoyool WAHA / GOWS session alkhoyool_sales
              → Alkhoyool OS + its own chat mirror, Sales tasks, and separately reviewed agent
```

## Evidence and current state — 6 October 2026

- Source code/runbook inspected at `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`. `docs/runbooks/whatsapp.md` describes a Google Cloud VM hosting WAHA, a proxy/queue/watchdog worker, and signed inbound webhooks. Its July 29 correction requires GOWS in place of NOWEB. This is historical source evidence; Wassel production was not queried.
- The user's current browser shows the authenticated DuoPlus service. Its existing Android phone has **not** been started, opened, renamed or repurposed. The proxy inventory identifies DataImpulse as the existing provider. Its credentials have not been read or reused.
- Following the owner's explicit **US$3** phone/initial-setup approval, a **new Android 15 / 30-day / quantity-one device was purchased for US$2**, auto-renewal **off**. Device ID: **x0My7**; order: `2301ca68095b48b5807bc9a910d06b73`. The provider confirmed one phone purchased and showed the new device in its setup form. No startup was performed. The name **Alkhoyool WhatsApp Business** is entered in the unfinished setup form and is not yet saved. Temporary startup is quoted at US$0.06 / 10 minutes, capped US$1.20 / day; 30 startup minutes were granted as a bonus. The approval excludes a new proxy and indefinite runtime.
- The external source proxy provider is **DataImpulse**: DuoPlus shows an **imported** SOCKS5 endpoint `gw.dataimpulse.com:10000`. DataImpulse's authenticated Plans page shows **Mobile Proxy / Plan 1**, created **4 October 2026**. The payment receipt confirms **US$5 paid through Stripe on that date**. A new Mobile plan form currently requires **US$50 minimum** (25 GB at US$2/GB); a US$5 draft was rejected by validation. No new proxy plan, payment, credential or source phone configuration was changed. Original purchase cost does not establish today's minimum.
- `config/whatsapp-cloud-phone.json` records the purchased device as **purchased_unconfigured**. Proxy and verified registration fields remain empty; WhatsApp Business has not been installed or registered.
- The independent gateway hosting project, zone, HTTPS hostname and image digests remain unspecified. The locally selected Google Cloud project was not assumed to belong to Alkhoyool; the read-only Alkhoyool-project lookup requires sign-in again. No VM, cloud account, gateway session, app registration or external activation was created.
- This fork owns `codex/whatsapp-fork-96219bde`, port 5190. The original `codex/whatsapp-structure-e7f1b59d` session still owns the application connection, registry, UI and AI-agent files. None were edited by this fork. Its unmerged migrations must be integrated/reviewed before the configuration here can become an active app connection. Do not duplicate its migrations or rewrite its capability files.

## Provisioning sequence

1. Device purchase is complete. Finish setup and save the intended label **Alkhoyool WhatsApp Business** on **x0My7** after configuring its independent proxy. Keep source devices untouched.
2. Prepare a separately identified Alkhoyool proxy on the chosen provider. Do not copy or attach a source phone's proxy credentials. Approve any additional price or subscription before charging it. Check its connection from the new phone.
3. Install the genuine WhatsApp Business app through an official app channel. Confirm package `com.whatsapp.w4b`. Register **+966539488231** with its account holder's verification code. If the account is already registered elsewhere, review backup/transfer behavior with the account holder before moving the primary registration. Preserve existing customer history deliberately. No OTP, PIN or credentials go in Git.
4. Confirm the Business app shows the intended company phone and company profile. Record installation/registration evidence; do not mark the phone ready from a provider purchase toast alone.
5. Separately provision the Alkhoyool WAHA gateway using the prepared immutable-image Compose + HTTPS template. Choose independent hosting/billing, fresh keys and a dedicated persistent disk; test restoring session/media storage. Source VM, session state, data and credentials are excluded.
6. Integrate the original connection branch through the shared session process; review only the WhatsApp capability. Keep scheduled sends and the AI agent inactive until their separate execution paths are verified. Use Alkhoyool's release lock for remote schema/push/deploy, and reconcile live migration history before applying anything.
7. Register the own Sales connection with the supplied expected phone. On the **new DuoPlus phone**, open WhatsApp Business → Linked Devices and pair the own WAHA session. `WORKING` alone is insufficient: `me.id` must resolve exactly to **+966539488231**. An unexpected phone blocks activation.
8. Verify a deliberate inbound and outbound interaction, own chat mirror, client matching, Sales task creation, retries/deduplication, attachments, restart recovery and human takeover. Customer messages require explicit authorization. Only after evidence exists report a connected phone, active CRM messaging or active agent separately.

## Local helpers and status

- `node scripts/check-whatsapp-cloud-phone.mjs` checks the inactive number/component configuration.
- `node --test scripts/test-whatsapp-cloud-phone.mjs` tests independent-resource binding, activation rejection, immutable images, safe gateway origins, session-specific signed webhooks and exact phone verification.
- `node infra/whatsapp-cloud-phone/plan.mjs` prints a non-secret preparation plan. It makes no external calls and cannot provision, link or send.
- `infra/whatsapp-cloud-phone/compose.yaml`, `Caddyfile` and `.env.example` prepare the **gateway**, not the Android app. Image/domain/key placeholders deliberately prevent unattended launch. API port 3000 is not exposed publicly; HTTPS fronts it. Disable dashboard/Swagger, use fresh API/HMAC keys, and persist sessions/media. Secrets belong only in ignored files or independent secret managers.
- Actual provisioning and pairing are incomplete. No live WhatsApp behavior has been verified.

## Official references

- [DuoPlus creation, proxy configuration and startup](https://help.duoplus.net/docs/Account-Registration-Cloud-Phone-Creation)
- [DuoPlus startup billing](https://help.duoplus.net/docs/what-is-temporary-startup-and-subscription-startup)
- [DuoPlus fees](https://help.duoplus.net/docs/cost)
- [DataImpulse proxy connection setup](https://help.dataimpulse.com/en/articles/9355731-how-do-i-setup-my-proxy-connection)
- [DataImpulse proxy parameters](https://docs.dataimpulse.com/proxies/parameters)
- [WAHA sessions and linking](https://waha.devlike.pro/docs/how-to/sessions/)
- [WAHA GOWS](https://waha.devlike.pro/docs/engines/gows/)
- [WAHA security](https://waha.devlike.pro/docs/how-to/security/)
