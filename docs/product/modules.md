# Product modules

**Proposed, awaiting the owner's approval (assumed 2026-11-11 per BUILD-DECISIONS).**

One schema serves every edition. Any company may buy any module; an edition changes only what it starts with.
Existing companies are grandfathered: every module is entitled for them, so nothing that works today stops working.

| Key | What it covers | Kind | Workspace kind | Developers | Marketers | Sold as | Owning stream |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `core` | Records, files, chats, roles, settings and shared system areas | core | — | always on | always on | always on | editions |
| `technical` | Team and access, connections and company settings | workspace | technical | always on | always on | always on | editions |
| `sales` | Clients, follow-ups, conversations and dashboards | workspace | sales | yes | yes | base | editions |
| `sales_developer` | Reservations that hold units, deals, brokers and broker registrations, commissions, collections and delivery | workspace | sales | yes | no | base | editions |
| `sales_marketer` | Lead portals, project updates and office outreach; registered, with no pages yet | workspace | sales | no | yes | base | editions |
| `marketing` | Campaigns, Content & Tasks and Organic Publishing | workspace | marketing | yes | yes | base | editions |
| `inventory` | Projects, units and commercial and legal fields; other developers' projects for marketers | workspace | inventory | yes | yes | base | editions |
| `website` | Company website and lead attribution | workspace | website | add-on | add-on | monthly add-on | editions |
| `property` | Portfolios, leasing, inspections, repairs, deposits and Today | workspace | property | add-on | add-on | add-on after pilot | editions |
| `procurement` | Requests, packages, quotes, awards, orders, variations and receiving | workspace | procurement | add-on | add-on | add-on after pilot | editions |
| `finance` | Budgets, bill matching, approved payments, exports and reconciliation | workspace | finance | add-on | add-on | add-on after pilot | editions |
| `legal` | Agreement versions, clearance, signed copies, duties, matters and purchase terms | workspace | legal | add-on | add-on | add-on after pilot | editions |
| `hr` | Employees, jobs, checklists, availability, leave and monthly pay-input packs | workspace | hr | add-on | add-on | add-on after pilot | editions |
| `whatsapp_line` | Unofficial WhatsApp line with the cloud phone and current gateway | service | — | add-on | add-on | monthly add-on | whatsapp |
| `whatsapp_official` | Official WhatsApp line, messages, templates, flows and broadcasts | service | — | add-on | add-on | monthly add-on + per use | whatsapp |
| `ai_agent` | WhatsApp AI agent | service | — | yes | yes | per use | whatsapp + ai-services |
| `ai_summary` | AI client summaries | service | — | yes | yes | per use | ai-services |
| `ai_file` | AI file reading and enrichment | service | — | yes | yes | per use | ai-services |
| `ai_transcription` | Audio transcription | service | — | yes | yes | per use | ai-services |
| `ai_writer` | AI marketing writing | service | — | no | yes | per use | ai-services |
| `ai_designer` | AI design generation and editing | service | — | no | yes | per use | ai-services |
| `ai_brochures` | AI brochure generation and editing | service | — | no | yes | per use | ai-services |
| `calling` | Hatif and Maqsam calling | service | — | add-on | add-on | monthly add-on + per use | calling |
| `social_publishing` | Organic social publishing and its results | service | — | yes | yes | per use | marketing |
| `paid_ads` | Paid-ad creation, management and results | service | — | yes | yes | per use | marketing |
| `recovery` | Point-in-time recovery | service | — | add-on | add-on | monthly add-on | fleet-ops |

## Entitlements and switches

There are two layers:

1. **Entitlement** is what Wassel sold. Only `app_private.entitlement_set` writes it, through
   `scripts/fleet/entitlements.mjs` or the wallet's purchase step.
2. **Switch** is what the company chooses to use, as the workspace and capability switches do today.

A company may use a module only when its entitlement and its switch both allow it. Permissions and capability
checks still apply.

**An edition is only a starting set of entitlements and defaults.** It is not a separate product or schema.

## Price-list group and pilots

**Operations pack is a price-list entry over `procurement`, `finance` and `legal`.** It is not another module.

HR, Procurement, Finance, Legal and Property management are offered as a free pilot month first and sold only
afterwards. Their rows above say "add-on after pilot".

Careers and Hire stay Wassel-only for now. Their possible future as an HR add-on is the first open entry in
`docs/product/contradictions.md`.
