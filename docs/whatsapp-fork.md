# Alkhoyool WhatsApp: cloud Android phone and linked CRM gateway

Owner-provided business number: **+966539488231**. Preserve this exact number; do not buy a replacement cloud number.
The owner confirmed on 6 October that this is a **new number with no existing WhatsApp account**, so no chat transfer is expected before primary registration.

## Where the actual Business app lives

The **WhatsApp Business Android app (`com.whatsapp.w4b`) runs on a dedicated DuoPlus cloud Android phone**. It is the primary registered device. A dedicated proxy provides the phone's network connection. The existing Saudi number receives WhatsApp verification through its actual SIM/account holder; a cloud Android device does not automatically provide ownership of that number or receive its SMS.

The **WAHA GOWS cloud server is a separate linked device**, paired from WhatsApp Business on the DuoPlus phone. It connects messaging to Wassel for Developers. The app does not run in WAHA, Vercel, or Supabase. This preserves the source integration rather than substituting an Android-only messenger for the CRM.

```text
Existing Saudi number +966539488231
  → dedicated DuoPlus Android 15 phone + dedicated proxy
      → WhatsApp Business (primary app)
          → Linked Devices: Alkhoyool WAHA / GOWS session app_sales
              → Wassel for Developers + its own chat mirror, Sales tasks, and separately reviewed agent
```

## Evidence and current state — 6 October 2026

- Source code/runbook inspected at `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`. `docs/runbooks/whatsapp.md` describes a Google Cloud VM hosting WAHA, a proxy/queue/watchdog worker, and signed inbound webhooks. Its July 29 correction requires GOWS in place of NOWEB. This is historical source evidence; Wassel production was not queried.
- The user's current browser shows the authenticated DuoPlus service. Its existing Android phone has **not** been started, opened, renamed or repurposed. The proxy inventory identifies DataImpulse as the existing provider. Its credentials have not been read or reused.
- Following the owner's explicit **US$3** phone/initial-setup approval, a **new Android 15 / 30-day / quantity-one device was purchased for US$2**, auto-renewal **off**. Device ID: **x0My7**; order: `2301ca68095b48b5807bc9a910d06b73`. Device name **Alkhoyool WhatsApp** is saved (DuoPlus limits names to 20 characters). Its own proxy configuration is saved and its Saudi connection test passed. The first temporary startup began at approximately **10:36 Riyadh time** on 6 October, using the 30 granted bonus minutes first. Quoted fees after bonus time: US$0.06 / 10 minutes, capped US$1.20 / provider billing day. The device/setup approval excludes indefinite runtime; power off after setup if waiting for account-holder action.
- The external source proxy provider is **DataImpulse**: DuoPlus shows an **imported** SOCKS5 endpoint `gw.dataimpulse.com:10000`. The original Mobile plan was created **4 October 2026** and its receipt confirms **US$5** paid through Stripe. DataImpulse documents this as a one-time introductory offer per proxy type, followed by a US$50 minimum for another plan or top-up of that type.
- The owner separately approved **US$50**, completed Stripe checkout, and confirmed payment. DataImpulse now shows a separate **Alkhoyool WhatsApp Business** Mobile plan with **25 GB**: `f6732d02-0bfe-4aea-a2e8-2f4863368741`. Saudi country targeting and sticky SOCKS5 were selected. Its freshly issued credentials were transferred only into the new DuoPlus proxy **Alkhoyool Mobile SA**, ID **yCLUl**, attached to device **x0My7**. Connection test passed with Saudi region and **Asia/Riyadh** timezone. Source credentials, proxy and phone remain untouched. No auto-recharge was enabled. Credentials were kept out of Git and screenshots.
- `config/whatsapp-cloud-phone.json` records the device as **primary_registered**, with the exact registered number and independent provider identifiers. Primary Android registration does not activate the separate gateway, inbound webhook, sending or agent; those flags remain off.
- Android startup and remote home-screen control were verified. The account holder completed Google Play sign-in directly on the new device. The official **WhatsApp Business / WhatsApp LLC** app was installed through Google Play and opened at approximately **10:46 Riyadh time**. The owner explicitly approved accepting the WhatsApp Business Terms of Service and registering **+966539488231**; **Agree and continue** was clicked. An SMS verification code was requested at approximately **10:47 Riyadh time**. The owner supplied the code and authorized its use in this registration flow; it was entered only in WhatsApp and is excluded from files/Git. Account setup completed, and **Edit profile → Contact information** showed **+966 53 948 8231** at approximately **10:52 Riyadh time**. Business name: **الخيول العربية**; category: **Property**; hours: **Always open**, explicitly selected by the owner. Address, website, description, recovery email and catalogue were left unspecified. No Google credentials were entered or copied by this session. Android notification permission was declined; phone/call-log access was avoided by selecting SMS verification; contacts/media access and backup restore were skipped for this new number. Proof: planning workspace `output/whatsapp-cloud-phone/whatsapp-registered-number.jpg`.
- Upload of the official logo was attempted through DuoPlus's file chooser, but failed before file transfer. After the browser reset, the numeric Chrome browser IDs referred to different profiles; an unintended recovery tab showed sign-in. The owner's screenshot identified the existing authenticated DuoPlus page, and controls were recovered in that original profile. The mistaken sign-in tab was closed. Device **x0My7** was verified **Powered On** at approximately **10:54 Riyadh time**. A retry opened the proper file chooser but reported that the ChatGPT Chrome extension needs **Allow access to file URLs**; the owner was asked to enable it or skip the logo. **Logo upload remains incomplete**. No continuous-runtime subscription was purchased; shut down the own phone if setup is paused.
- While waiting for the extension permission, **only x0My7 was powered off**, and its control window was closed. The provider row showed **Powered Off** at approximately **10:57 Riyadh time**; 10 temporary-startup bonus minutes remained in the account. The source device remained powered off and untouched. Proof: `output/whatsapp-cloud-phone/duoplus-paused-registered-phone.jpg`. Resume from the own phone row's **Power On** after the user addresses file-upload access. Shutdown preserves primary registration but the Android app cannot receive messages while off; continuous runtime and the linked gateway still require setup.
- The independent gateway hosting project, zone, HTTPS hostname and image digests remain unspecified. The locally selected Google Cloud project was not assumed to belong to Alkhoyool; the read-only Alkhoyool-project lookup requires sign-in again. No VM, cloud account, gateway session or CRM external activation was created. The primary WhatsApp Business app registration described above is complete.
- This fork owns `codex/whatsapp-fork-96219bde`, port 5190. The original `codex/whatsapp-structure-e7f1b59d` session still owns the application connection, registry, UI and AI-agent files. None were edited by this fork. Its unmerged migrations must be integrated/reviewed before the configuration here can become an active app connection. Do not duplicate its migrations or rewrite its capability files.

## Provisioning sequence

1. Device purchase and saved setup are complete: **Alkhoyool WhatsApp / x0My7**. Keep source devices untouched. If resuming configuration, use the device row's Initialize Proxy or settings action rather than the original purchase order URL.
2. Independent proxy purchase, import and connection check are complete: **Alkhoyool Mobile SA / yCLUl** backed by the own 25 GB DataImpulse plan. Preserve separate credentials and country targeting. Additional purchases or indefinite paid startup require their own budget.
3. Install the genuine WhatsApp Business app through an official app channel. Confirm package `com.whatsapp.w4b`. Register **+966539488231** with its account holder's verification code. If the account is already registered elsewhere, review backup/transfer behavior with the account holder before moving the primary registration. Preserve existing customer history deliberately. No OTP, PIN or credentials go in Git.
4. Confirm the Business app shows the intended company phone and company profile. Record installation/registration evidence; do not mark the phone ready from a provider purchase toast alone.
5. Separately provision the Alkhoyool WAHA gateway using the prepared immutable-image Compose + HTTPS template. Choose independent hosting/billing, fresh keys and a dedicated persistent disk; test restoring session/media storage. Source VM, session state, data and credentials are excluded.
6. Original connection and project-agent commits through `753be9a` are integrated locally in the WhatsApp fork after the owner's explicit handoff/reservation transfer approval. Chats adaptation and checks are documented in [whatsapp-chats.md](whatsapp-chats.md). The source checkout, branch, files and server were left untouched. Keep scheduled sends and the AI agent inactive until their separate execution paths are verified. Use Alkhoyool's release lock for remote schema/push/deploy, and reconcile live migration history before applying anything.
7. Register the own Sales connection with the supplied expected phone. On the **new DuoPlus phone**, open WhatsApp Business → Linked Devices and pair the own WAHA session. `WORKING` alone is insufficient: `me.id` must resolve exactly to **+966539488231**. An unexpected phone blocks activation.
8. Verify a deliberate inbound and outbound interaction, own chat mirror, client matching, Sales task creation, retries/deduplication, attachments, restart recovery and human takeover. Customer messages require explicit authorization. Only after evidence exists report a connected phone, active CRM messaging or active agent separately.

## Local helpers and status

- `node scripts/check-whatsapp-cloud-phone.mjs` checks the inactive number/component configuration.
- `node --test scripts/test-whatsapp-cloud-phone.mjs` tests independent-resource binding, activation rejection, immutable images, safe gateway origins, session-specific signed webhooks and exact phone verification.
- `node infra/whatsapp-cloud-phone/plan.mjs` prints a non-secret preparation plan. It makes no external calls and cannot provision, link or send.
- `infra/whatsapp-cloud-phone/compose.yaml`, `Caddyfile` and `.env.example` prepare the **gateway**, not the Android app. Image/domain/key placeholders deliberately prevent unattended launch. API port 3000 is not exposed publicly; HTTPS fronts it. Disable dashboard/Swagger, use fresh API/HMAC keys, and persist sessions/media. Secrets belong only in ignored files or independent secret managers.
- Primary phone provisioning and WhatsApp Business registration are verified. Logo setup, gateway provisioning and pairing are incomplete. No CRM inbound/outbound messaging or agent behavior has been verified.

## Official references

- [DuoPlus creation, proxy configuration and startup](https://help.duoplus.net/docs/Account-Registration-Cloud-Phone-Creation)
- [DuoPlus startup billing](https://help.duoplus.net/docs/what-is-temporary-startup-and-subscription-startup)
- [DuoPlus fees](https://help.duoplus.net/docs/cost)
- [DataImpulse proxy connection setup](https://help.dataimpulse.com/en/articles/9355731-how-do-i-setup-my-proxy-connection)
- [DataImpulse proxy parameters](https://docs.dataimpulse.com/proxies/parameters)
- [DataImpulse introductory and minimum plan sizes](https://help.dataimpulse.com/en/articles/15930995-minimum-payment-and-plan-sizes-explained)
- [Official WhatsApp Business Android app](https://play.google.com/store/apps/details?id=com.whatsapp.w4b)
- [WAHA sessions and linking](https://waha.devlike.pro/docs/how-to/sessions/)
- [WAHA GOWS](https://waha.devlike.pro/docs/engines/gows/)
- [WAHA security](https://waha.devlike.pro/docs/how-to/security/)
