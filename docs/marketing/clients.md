# Marketing clients and identities

Owner decision, 15 Dec 2026 (`research/marketing-product/APPROVED-STRUCTURE.md`, "Agencies"): a company that markets
for others keeps each client apart, in one account. A developer with no agency clients sees nothing new.

Migration `20261217700000_marketing_clients.sql`. Checks: `node scripts/test-marketing-clients-database.mjs`
(run by `scripts/marketing-clients-database.test.mjs`).

## Model

| Table | What it holds |
| --- | --- |
| `app_mkt_clients` | The clients. Exactly one default row, the company itself (`app_private.mkt_default_client()`, a fixed id). It stores no name: its name is its brand's, then its company profile's. It is always active. |
| `app_mkt_identities` | One or more identities per client, one of them main. `kind` is `company` or `project`. The default client's main identity (`app_private.mkt_default_identity()`) is the company's brand (`uses_company_brand`) and is edited in Brand, never here (product rule 4). An agency's other identities are more rows of the default client. |
| `app_mkt_client_staff` | Who is assigned to which client, with a free label (`duty`) that grants nothing. |
| `app_mkt_projects` | A project's client and how it publishes: `developer` (the client's identity), `agency` or `both` (adds one of the agency's own identities). A project with no row belongs to the company itself and publishes as its brand. |
| `app_mkt_approval_paths` | Per client and kind of work (`plan`, `content`, `publishing`, `spend`, `report`): ordered steps, each a Marketing role, a person or the client. No path means nothing beyond the workspace's own workflow. |
| `app_mkt_approvals` | The answers on that path. "Changes" starts a new round from the first step. |

## Every Marketing record belongs to a client and an identity

These root tables carry `mkt_client_id` and `mkt_identity_id`:

| Area | Tables |
| --- | --- |
| Accounts | `app_social_connections`, `app_ad_platform_accounts`, `mos_platform_accounts` |
| Plans, campaigns, rules | `app_content_batches`, `mos_campaigns`, `app_marketing_rules` |
| Posts | `mos_content` |
| Materials | `mos_assets`, `mos_writing_cards`, `mos_designs`, `mos_brochures` |
| Styles | `mos_writing_profiles`, `mos_design_profiles`, `mos_brochure_profiles` |
| Projects | `app_mkt_projects` |

Their defaults are the default client and its identity, so the columns filled every existing row when they were
added, and code that does not know about clients keeps writing to the company itself. A row given a client but not an
identity takes the client's main identity. A composite foreign key keeps an identity on its own client's rows.

**Children belong to their parent's client**: versions, events, comments and approvals of content; publications;
ad sets, ads and Meta objects of a campaign; insights, spend and results of an account or campaign; writing posts,
reads and learning runs of a style. A new area table that is a root (a plan, a competitor file, a report) adds the two
columns the same way and is added to the lists in the migration's pattern: the trigger `aa_mkt_owner`, the
restrictive policy `app_mkt_client_boundary` and, for its links, `ab_mkt_links`.

## Separation

1. **Row security.** A restrictive policy on every root table: a person reads and writes only the clients in
   `app_private.mkt_visible_clients()`.
2. **Write guard.** `aa_mkt_owner` refuses a signed-in caller's write (insert, update, delete) to a client they do not
   see, also inside `SECURITY DEFINER` functions, which skip row security. Workers and the service role are not signed
   in and pass. A row never changes client except through `app_mkt_owner_move` (accounts and styles, from the client
   file, refused while the old client's work uses them) or `app_mkt_project_save` (a project with no work yet).
3. **Link checks.** `ab_mkt_links` refuses a row pointing at another client's row: content at a campaign, plan,
   project or asset; a campaign or plan at a project; a design at a writing card, style or content; a brochure at its
   style; an ad account at its connection; a style's sample project. A publication goes out only on an account of the
   post's own identity, or on the agency identity the project chose when it publishes as the agency or both.

**Reading through a `SECURITY DEFINER` function skips row security.** Any such function that lists Marketing rows
must filter with `mkt_client_id = ANY (app_private.mkt_visible_clients())`, and with the chosen client when the
caller passes one. The existing list functions (`app_marketing`, the Studio and Paid ads readers) predate this and do
not filter yet; each area build that replaces a section adds the filter. Until then, a person whose scope is `own`
or `team` can see other clients' rows in those older screens. On a company with only its default client nothing
differs.

## Access

| Key (Marketing) | Allows | Seeded to |
| --- | --- | --- |
| `mkt_clients.view` (scoped) | See clients: own = assigned to me, team = assigned to anyone in my team, all | every Marketing role except the default role, scope all |
| `mkt_clients.manage` | Add clients and identities; move accounts and styles; move a project to another client | roles holding `studio.brand` |
| `mkt_clients.staff` | Assign staff to clients | roles holding `content.assign` |
| `mkt_clients.publishing` | Choose a project's client identity and publishing identity | roles holding `studio.brand` |
| `mkt_clients.approvals` | Set a client's approval paths | roles holding `content.override` |

A person without `mkt_clients.view` sees the default client only, which is all there was before. The default role is
left out on purpose: it reaches every active person, so giving it the key would widen the External agency role.
Coordinator decisions (owner may reverse): the `mkt_clients` prefix (Sales owns `clients.view`), the seeding above,
and that whoever adds a client is assigned to it.

**External agency role** (`external_agency`, «وكالة خارجية»): an outside agency inside the company's account. It
holds `mkt_clients.view` own, `content.view` own, `content.plan`, `studio.view`/`.make`, `designer.view`/`.make`,
`campaigns.view`, `performance.view` and `facts.view`. It approves, schedules, publishes, connects, spends and assigns
nothing. Nobody holds it until the owner gives it, and the agency must be assigned to the clients it works on (the
company itself included).

## Functions

| Function | Who | What |
| --- | --- | --- |
| `app_mkt_clients_me()` | anyone signed in | visible clients with identities, `has_agency_clients` (no picker when false), scope, what the caller may change |
| `app_mkt_client_file(client)` | client visible | identities, accounts, projects with publishing choice, staff, approval paths, counts |
| `app_mkt_client_save(p)` | `mkt_clients.manage` | add (with its main identity, in one step) or change a client; the company itself keeps its name and stays active |
| `app_mkt_identity_save(p)` | `mkt_clients.manage` | add, change, archive an identity or make it main |
| `app_mkt_client_staff_save(p)` | `mkt_clients.staff` | assign or unassign |
| `app_mkt_staff_candidates()` | `mkt_clients.staff` | active people |
| `app_mkt_project_save(p)` | `mkt_clients.publishing` (+ `.manage` to change client) | a project's client and publishing identity |
| `app_mkt_owner_move(p)` | `mkt_clients.manage` | move an account or style to another client and identity |
| `app_mkt_approval_path_save(client, subject, steps)` | `mkt_clients.approvals` | set a path |
| `app_mkt_approval_state(subject, id)` / `app_mkt_approval_decide(subject, id, decision, note)` | client visible / the step's approver | where work stands; answer the next step |

`app_private.mkt_subject_client(subject, id)` maps work to its client; an area that adds a kind of work (plans,
reports) replaces it with its own case.

## In the browser

`src/lib/marketingClients/` holds the state: `MarketingClientProvider`, `useMarketingClient()` (`clientId` null means
«كل العملاء») and `withClient(query, clientId)` for a section's reads. The picker (`MarketingClientPicker`) sits at
the top of every Marketing page and renders nothing while `has_agency_clients` is false. The client list and the
client file live under `src/pages/Marketing/clients/`.
