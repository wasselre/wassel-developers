# Product modules

**Proposed, awaiting the owner's approval (assumed 2026-11-11 per BUILD-DECISIONS).**

One schema serves every edition. Any module can be entitled for a company; an edition changes only what it starts with.
Existing companies are grandfathered: every module is entitled for them, so nothing that works today stops working.

| Key | What it covers | Kind | Workspace kind | Developers | Marketers | Sold as | Sale status | Owning stream |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `core` | Records, files, chats, roles, settings and shared system areas | core | — | always on | always on | always on | `always` | editions |
| `technical` | Team and access, connections and company settings | workspace | technical | always on | always on | always on | `always` | editions |
| `sales` | Clients, follow-ups, conversations, dashboards and tracked links | workspace | sales | yes | yes | base | `base` | editions |
| `sales_developer` | Reservations that hold units, deals, brokers and broker registrations, commissions, collections and delivery | workspace | sales | yes | no | base | `base` | editions |
| `sales_marketer` | Lead portals, project updates and office outreach; registered, with no pages yet | workspace | sales | no | yes | base | `not_built` | editions |
| `marketing` | Campaigns, Content & Tasks and Organic Publishing | workspace | marketing | yes | yes | base | `base` | editions |
| `inventory` | Projects, units and commercial and legal fields; other developers' projects for marketers | workspace | inventory | yes | yes | base | `base` | editions |
| `website` | Company website and lead attribution | workspace | website | add-on | add-on | monthly add-on | `addon` | editions |
| `property` | Portfolios, leasing, inspections, repairs, deposits and Today | workspace | property | add-on | add-on | add-on after pilot | `pilot` | editions |
| `procurement` | Requests, packages, quotes, awards, orders, variations and receiving | workspace | procurement | add-on | add-on | add-on after pilot | `pilot` | editions |
| `finance` | Budgets, bill matching, approved payments, exports and reconciliation | workspace | finance | add-on | add-on | add-on after pilot | `pilot` | editions |
| `legal` | Agreement versions, clearance, signed copies, duties, matters and purchase terms | workspace | legal | add-on | add-on | add-on after pilot | `pilot` | editions |
| `hr` | Employees, jobs, checklists, availability, leave and monthly pay-input packs | workspace | hr | add-on | add-on | add-on after pilot | `pilot` | editions |
| `whatsapp_line` | Unofficial WhatsApp line with the cloud phone and current gateway | service | — | add-on | add-on | monthly add-on | `addon` | whatsapp |
| `whatsapp_official` | Official WhatsApp line, messages, templates, flows and broadcasts | service | — | add-on | add-on | monthly add-on + per use | `addon` | whatsapp |
| `ai_agent` | WhatsApp AI agent | service | — | yes | yes | per use | `base` | whatsapp + ai-services |
| `ai_summary` | AI client summaries | service | — | yes | yes | per use | `base` | ai-services |
| `ai_file` | AI file reading and enrichment | service | — | yes | yes | per use | `base` | ai-services |
| `ai_transcription` | Audio transcription | service | — | yes | yes | per use | `base` | ai-services |
| `ai_writer` | AI marketing writing | service | — | no | yes | per use | `base` | ai-services |
| `ai_designer` | AI design generation and editing | service | — | no | yes | per use | `base` | ai-services |
| `ai_brochures` | AI brochure generation and editing | service | — | no | yes | per use | `not_built` | ai-services |
| `calling` | Hatif and Maqsam calling | service | — | add-on | add-on | monthly add-on + per use | `not_built` | calling |
| `social_publishing` | Organic social publishing and its results | service | — | yes | yes | per use | `base` | marketing |
| `paid_ads` | Paid-ad creation, management and results | service | — | yes | yes | per use | `base` | marketing |
| `recovery` | Point-in-time recovery | service | — | add-on | add-on | monthly add-on | `not_built` | fleet-ops |

## Sale status and dependencies

`Sold as` is the proposed commercial model. `Sale status` copies the module's current `sale` value in
`config/modules.json`. The add-ons tab offers only `addon`; `pilot` and `not_built` rows are not offered there.

`requires` in `config/modules.json` records module dependencies. For example, `ai_agent` needs a WhatsApp line:
`whatsapp_line` or `whatsapp_official`.

## Social publishing, paid ads and connections (2026-11-12)

- **`paid_ads`** owns the ad page (`marketing_spend`), the `ads.*` Marketing
  permissions (`ads.spend_view`; `ads.review` is retired since the ad review was removed on 13 November 2026) and the ad configs (`config/ad-platforms.json`,
  `config/ads-billing.json`, `config/marketing-compliance.json`, `config/meta-ads.json`).
  `config/ad-platforms.json` also carries the TikTok and Snapchat `organicEnabled` switches, but a config has
  one owner and most of the file is about ads.
- **`social_publishing`** owns organic publishing (`/api/instagram`, `/api/tiktok-media`, `publishing.*`, `config/social-adapters.json`).
  Every adapter from `getSocialAdapter` (`api/_lib/social/adapters/registry.ts`) asks the module before
  `prepare`, `publish` and `metrics`; `status` and `cancel` stay open so a post sent before the module went
  off can still be settled or stopped.
- **Connections belong to `marketing`.** The connections page (`marketing_connections`),
  `marketing.connections_manage`, `/api/connect/` and `config/social-connect.json` serve organic and ad
  accounts alike, and `check-modules` allows one owner per item; under `social_publishing` a company with
  paid ads only could not connect Google Ads. Each login is then gated by the service modules its requested
  scopes serve (`connectModulesFor`, `api/_lib/connect/platforms.ts`): ad scopes need `paid_ads`, organic
  scopes `social_publishing`, and an unclassified scope needs both. Today TikTok and X need
  `social_publishing`, Google Ads needs `paid_ads`, and Meta, LinkedIn and Snapchat need both, because each
  of their logins asks for organic and ad scopes together. `/api/connect/start` answers 403
  `MODULE_NOT_IN_PLAN` and the callback redirects with `error=module_not_in_plan` before the nonce, the
  token exchange or any write. Disconnect needs only the Marketing module, so an account can always be removed.
- Migration `20261112301000_social_ads_modules.sql` sets the catalogue's `module` column for these three keys.

## Entitlements and switches

There are two layers:

1. **Entitlement** is what Wassel sold. Only `app_private.entitlement_set` writes it, through
   `scripts/fleet/entitlements.mjs` or the wallet's purchase step.
2. **Switch** is what the company chooses to use, as the workspace and capability switches do today.

A company may use a module only when its entitlement and its switch both allow it. Permissions and capability
checks still apply.

**An edition is only a starting set of entitlements and defaults.** It is not a separate product or schema.

## Price-list group and pilots

**Operations pack is a price-list entry over `procurement`, `finance` and `legal`.** It is not another module. Its
designated configuration key is `packs.operations` in `config/editions.json`.

HR, Procurement, Finance, Legal and Property management are offered as a free pilot month first and sold only
afterwards. Their rows above say "add-on after pilot".

Careers and Hire stay Wassel-only for now. Their possible future as an HR add-on is the first open entry in
`docs/product/contradictions.md`.

## Owner question: grandfathering and money (2026-11-11)

Open for the owner: What does "grandfathered" mean for money — free until when? How does an existing customer
company move to an edition plus add-ons? What does a wallet purchase do over a grandfathered row?

**ASSUMED until the owner decides:** Grandfathered rows stay in place, with no free-until date, until the owner
converts the company with
`scripts/fleet/entitlements.mjs apply-edition --slug <slug> --allow-company <slug> --edition <developers|marketers> --replace-grandfathered --keep-current-as custom --reason "<reason>"`.
Every currently entitled grandfathered module outside the edition stays on as `custom`, with note
`kept at conversion`; its existing `paid_until` is preserved. A wallet purchase planned over an entitled,
open-ended `grandfathered` or `custom` row returns `{ skipped: 'open_ended', log }`, leaves that row open-ended
with no `paid_until`, and inserts `app_entitlement_log` with note `purchase <reference> over open-ended row`.
