# The broker portal and tracked links

Owner approval, 2026-11-02: build plan wave 5, "Campaigns and brokers" (the Claude Doc "Build plan: Wassel for Developers and property management"). Nuzul audit tests B01, B02 and C02. Migrations `20261103400000_tracked_links.sql`, `20261103400100_broker_portal_access.sql` and `20261103400200_broker_review.sql`.

## What a broker sees

An outside broker opens `/brokers/<token>` with no account. The link is the only credential. What leaves is decided in the database by `app_broker_portal_public` (service role only); `api/broker-portal.ts` and `api/broker-portal-send.ts` only reshape its answers for the page.

| | Rule |
| --- | --- |
| Projects | Only projects with a live **mandate** for that broker: a person chose the project, a start day and an end day. Nothing else exists for the broker: another project's id, unit or file answers "not available". |
| Units | Only units open for sale (`unit_status = 'available'`) and not held by management. Reserved and sold units are never sent, nor are their counts. |
| Fields | Only the listed fields (`app_private.bp_card`, `bp_unit`): name, status, place, unit types, areas, bedrooms, handover date, marketing text, features, services, warranties, landmarks; for a unit its code, number, building, model, type, floor, rooms, area and components. Notes, costs, owners, sources, analyses and external links never leave. |
| Prices | Prices, price ranges, price per metre, the down payment and payment plans show only while the mandate shares prices (`show_prices`), and only until its "prices until" day. |
| Files | Only files a person **approved for brokers** on that project (`app_broker_files`), and only while they stay active, unarchived, unrestricted and sendable. A file of another project cannot be approved under this one. |
| Revocation | A withdrawn link, a suspended broker, a withdrawn or ended mandate, or an expired link answers the next request with "not available". A broker with no live mandate sees nothing at all, and cannot even be given a link. |

Files never reach the page as storage addresses. The page holds addresses on our own route (`/api/broker-portal?t=…&f=…&v=…`); each open asks the database again and is redirected to a storage address that lives one minute and is never cached (`api/_lib/publicFiles.ts`). So a withdrawn link opens no more files from the next tap. What a broker already downloaded or has on screen cannot be taken back.

Links are stored as SHA-256 hashes (`app_broker_portal_links.token_hash`). The link itself is shown once, when it is issued, with a copy button; afterwards only its last four characters show.

## What a broker can do

- **Copy a project message** with tracked links (`message`), or **share one unit's page** with a client (`unit-link`). These make tracked links marked `sent_via = 'broker'` and the broker's id. A broker's customer page follows the broker: it closes with their access, shows only files approved for brokers, and shows prices only while the mandate shares them. At most 60 such links an hour per broker and 300 an hour in all.
- **Ask to register a client** for a project (`register`). This is only a request (`app_broker_registration_requests`). It answers the same whether or not the company already knows the client, so the portal reveals nothing. At most 30 requests a day per broker.
- **Send from the company's WhatsApp line**: not built. `brokerPortalCapability.sending` is false and the route answers `sending_off`, recording that the broker tried. Turning it on needs the WhatsApp work and a reviewed capability change.

Everything a broker does is recorded in `app_broker_portal_events`, which cannot be changed: opening the portal, opening a project or the library, downloading a file, making a message or a unit page, a refused send, a registration request, and trying a link that no longer opens. Repeats of an open within 30 minutes are recorded once. **Nothing reads this log to grant anything**: a view, a click, a download, a copied message or a request never creates a registration or a commission.

## Who decides (the Brokers workspace «الوسطاء»)

Since 2026-11-17 these are Brokers keys (migration `20261117800000_brokers_workspace.sql`, [brokers-and-collections.md](brokers-and-collections.md#the-brokers-workspace-owner-2026-11-17)); the old Sales keys in the second column are answered from them.

| Key | Was (Sales) | Opens | Seeded to (before the move, in Sales) |
| --- | --- | --- | --- |
| `brokerage.portal.view` | `brokers.portal.view` | Brokers → «البوابة والتفويض»: each broker's links, mandates and what they did | Roles holding `brokers.manage` (the Sales Manager) |
| `brokerage.portal.manage` | `brokers.portal.manage` | Issuing and withdrawing portal links | Same |
| `brokerage.mandates.manage` | `brokers.mandates.manage` | Choosing the projects a broker may market, the dates and whether prices show | Same |
| `brokerage.files.manage` | `brokers.files.manage` | Approving and removing files for brokers, per project | Same |
| `brokerage.registrations.review` | `brokers.registrations.review` | Brokers → «الطلبات»: approving or rejecting registration requests and conflicts | Roles holding `brokers.settings` (the Sales Manager) |

Changing a mandate's terms makes a new mandate and keeps the old one as "replaced by new terms". Withdrawing a mandate or a link needs a reason. Every grant, withdrawal and file approval is written to `app_access_audit`.

### Registration requests

A request becomes a registration only when someone holding `brokers.registrations.review` approves it (`app_broker_review_action`). The reviewer sees, as of that moment, for each client with the request's phone number: whether the client existed before the request (and who owns them), whether the phone matches, and other brokers' live registrations. Any of those needs a written reason. Under the one-broker rule, approving over another broker's registration needs the explicit choice to replace it, which ends the earlier registration with that reason. What the reviewer saw is kept on the request (`review`), and the registration records the request and the reviewer.

A colleague whose registration is refused because another broker has the client can send it to review with a reason (`request_file`).

When no client has the request's number yet, the reviewer adds the client in Clients first, then approves.

## Tracked links

`/v/<token>` (a unit) and `/v/<token>/<section>` (photos, videos, brochure, units, location) are customer pages. `api/tracked-link.ts` serves them through `app_tracked_link_public`; `api/tracked-links/create.ts` makes a link for someone who holds Sales `conversations.send` and can see that conversation (a conversation that does not exist yet is allowed).

- The project's name, place, readiness and handover date; the price range of its available units only.
- Available units only; a link made for chosen units shows those that are still available.
- Customer-safe files only, by the WhatsApp send rules (`src/pages/Chats/lib/projectFilePicker.ts`): active, not archived, not restricted, usage rights that allow sending, no collected posters, no marketing designs. Photos are real images, not plans, price lists or icons; the brochure is a PDF named as one, never a price list.
- What the customer does is recorded in `tracked_link_events`: known events only, bounded values (a time beat at most 2 minutes, video progress 0 to 100), at most 40 a call and 2,000 an hour per link. No address or device detail is stored.
- A link lasts a year (old links without an expiry: a year from when they were made) and can be revoked (`revoked_at`).

## What waits on others

- `src/lib/isolation/policy.ts` and `config/api-isolation-inventory.json` (reserved by the official WhatsApp session) must allow and list the four routes; `scripts/product/check-access.mjs` (reserved by the dead-service session) must list the three public ones. These one-line additions are kept in their own commit, «Dependency for release: allow and list the four new routes», for the owner to approve at release.
- The broker portal route is hidden by the dead-service session's guard until `/api/broker-portal` is allowed.

## Checks

- `node scripts/test-broker-campaigns-database.mjs` (PGlite, the real migration chain, synthetic data): mandates and their history, links shown once and kept as hashes, the listed fields only, prices only while shared, approved files only, scope by project, revocation of link, broker, mandate and expiry, a broker without approval seeing nothing, a broker's customer page following the broker, requests that entitle nothing and reveal nothing, the review of requests and conflicts, and the tracked link pages, files and events.
- `npx vitest run api/_lib/publicFiles.test.ts api/_lib/brokerPortal api/_lib/trackedLinks src/lib/isolation/brokerPortal.test.ts`: the hash is all the database sees, the same 404 for everything that does not open, files through our route only, the staff route's permission and conversation checks.
- Preview: `/brokers-campaigns-preview.html` (development only, no requests).
