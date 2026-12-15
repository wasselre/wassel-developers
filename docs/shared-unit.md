# One shared unit

The owner approved these rules on 15 Dec 2026. The approved text lives with the research
(`research/shared-unit/APPROVED-RULES.md`, outside this repository). This page describes how the app carries them out.

A unit has one home, Projects & Inventory. Sales, Property Management and Marketing each show their own view of the
same unit and never keep a copy. Instead of one status, a unit has separate parts, and each part follows from the real
records.

## The parts

`app_unit_parts` (migration `20261218300000_shared_unit.sql`) works out every part when it is read. No part is
stored, so a part cannot drift from the records it comes from.

| Part | Values | Read from |
|---|---|---|
| Sale | not for sale · available · under offer · reservation requested · reserved · sold · transferred | the unit's `unit_status`, its reservations and its completed `ownership_transfer` |
| Rent | not for rent · available · lease being prepared · leased · lease ending | the unit's Property Management layer (`app_pm_units`) and its leases. «Lease ending» means within `lease_notice_days` (60 by default) |
| Owner | developer · buyer · managed landlord (with shares and history) | the completed transfer, else the current `app_pm_ownership`, else the project's developer. The history comes from `owner_changed` events |
| Management | managed or not, and under which agreement; the buyer's question after a transfer | `app_pm_agreements` and `app_unit_management_offers` |
| Condition | under construction · ready · under maintenance · not usable | PM `readiness`, open repairs that block letting, and the unit's `construction_status` |
| Marketing | the live campaigns of the unit's project | `mos_campaigns` |
| Hold | blocked, with its reason | the inventory block (`management_hold`) and its logged reason |

A unit that exists only in Property Management (an owner's own flat) has no sale part. Its rent, owner, management
and condition parts still show.

## The rules between the parts

Each rule has a check in `scripts/test-shared-unit-database.mjs`. The checks run against the real migration chain.

- **The owner's choice.** A unit can be offered for sale, for rent, both, or neither. The choice is stored in
  `app_unit_offers` and changed only through `app_unit_offers_set`, which needs `projects.units_offer`.
  - With no stored choice, a unit is for sale, and also for rent when Property Management has it, which matches how
    the app behaved before.
  - Choosing to rent a unit that Property Management does not have yet adds it to Property Management.
  - Every change is logged as `offers_changed`, with its reason.
- **The first firm commitment wins.** One advisory lock per unit means a reservation and a lease can never both win.
  - These count as a firm sale commitment: a reservation request with a payment receipt, a confirmed reservation, a
    sale, and a transfer. These count as a firm rent commitment: an approved or active lease. An inquiry, a visit or
    an unpaid reservation request does not count.
  - Only an open sale commitment closes renting. A finished sale holds nothing back: the transfer is done, or a sold
    unit already has its buyer recorded as a PM owner (`unit_sale_finished`). For older data, that is the sold
    reservation's client or an owner who took over on or after the sale; the seller still listed as owner does not
    count. The buyer's own unit can then be let.
  - After a finished sale, renting is the new owner's choice through PM: a yes at the deed offers it, and so does a
    later active or draft management agreement signed by an owner from the handover date on, even after a no. The
    seller's agreement never offers it. To stop renting, PM ends or cancels that agreement; Inventory no longer
    changes the offers of a transferred unit (`unit_transferred`).
  - At the transfer only the seller's agreements end: those whose signer owned the unit before and owns nothing from
    the transfer on. An agreement PM already made with the new owner stays.
  - A reservation whose receipt already made it firm is not asked again when it is confirmed, even if a repair or an
    untick came in between.
  - An open sale commitment closes renting: `zz_unit_lease_gate` refuses `unit_committed_to_sale`. A signed lease
    closes the sale: `zz_unit_reservation_gate` refuses `unit_leased`.
  - When a reservation is cancelled, the closed offer opens again by itself, because the parts are read from the
    records.
  - Renewals, continuations for the sitting tenant and imported leases are not new offers, so neither gate stops them.
- **The sale moves ownership.** When a transfer completes (`zz_unit_transfer_done`):
  - The unit leaves the offers.
  - The buyer becomes a person and a PM owner from the transfer date, and the old ownership ends the day before. A PM
    person who already has the buyer's phone, and no other Sales client, is the buyer. If the phone belongs to someone
    tied to another client, the move is left to PM's own `buyer_owner_add`, and a yes to the question below is refused
    with `buyer_needs_pm_confirmation` until PM confirms.
  - The seller's management of the unit ends the day before the transfer (`agreement_ended_at_sale`), and the unit
    comes off PM's market as PM's own end step does; this holds also while PM still confirms who the buyer is. An agreement
    that also covers other units stays, and PM is told to take this unit out of it (`agreement_needs_split`).
  - The change is logged as `owner_changed`.
  - The sale then asks «هل يرغب المشتري أن ندير وحدته؟». The answer goes through `app_unit_management_offer`, which
    needs `deals.management_offer`. A yes creates the buyer's owner record, a draft management agreement that PM
    approves as usual, and the rent offer. A no is recorded. The question is answered once.
- **A leased unit can still be sold.** Someone who holds the offers permission reopens the sale "with its tenant".
  Sales then sees «مؤجرة حتى …». At transfer the lease stays with the unit and is logged as `lease_carried_over`.
  Rent from the transfer date goes to the new owner because PM ownership changes on that date.
- **Maintenance pauses both offers.** While a unit is under repair or not usable, both gates refuse with
  `unit_paused` and the strip shows both offers as paused.
- **A price change is announced.** Changes to `total_price` and to the asking rent are logged as `price_changed` and
  `rent_price_changed`, and `app_unit_price_changes(since, project)` returns them. Marketing's outdated-materials
  warning does not read them yet: wiring it belongs to the Marketing workspace session, which was told about the feed
  on 15 Dec 2026. Until then its project-level freshness check stands alone.
- **Blocking is the one manual action.** It needs `projects.units_block` and a reason, and it is logged in
  `app_inventory_events`, as before. A blocked unit pauses both offers: a lease is refused with `unit_blocked`.
  The strip shows both offers as paused, beside the hold and its reason.
- **The sale part agrees with the inventory list** (`20261222800000_unit_parts_block_offer.sql`). For each list status
  the sale part reads: available → available; under offer («تحت العرض») → under offer, shown as «عليها عرض سعر»;
  reservation requested → reservation requested; reserved → reserved; sold → sold, or transferred once the transfer
  completes; blocked → both offers wait for the block to lift («تنتظر فك الإيقاف»), beside «الوحدة موقوفة» and its
  reason. Repairs pause an available or under-offer unit the same way. Imported Arabic statuses (مباع، محجوز) read
  sold and reserved; any other status the inventory does not know reads not offered.
- **A lease shows on the list.** A unit with an approved or active lease, not reopened for sale with its tenant,
  carries two server keys on its record, `sale_closed_by_lease` and `leased_until`. The database keeps them from the
  leases, the offer choice and the PM link; a person's save cannot set them. The list reads them
  (`commercialStatus` in `src/lib/inventory/commercial.ts`): the unit shows «مؤجرة», is counted apart, and is left
  out of what is open for sale (the reservation tool, the units browser in chats, the "open" filter and the sellable
  value). A reservation or sale already made keeps its own status.
- **A repair pause shows on the list** (`20261223100000_unit_repair_pause_list.sql`). A unit under repair or not fit to
  live in carries `sale_paused_for_repair`, kept from the PM unit's readiness and its open repairs that stop letting.
  The list shows an available or under-offer unit with it as «تحت الصيانة», not open for sale; a lease comes first.
  The project's `inventory_counts` count `leased` and `under_repair` apart the same way.
- **One sale status everywhere** (`20261223500000_unit_sale_status_everywhere.sql`). `app_private.unit_list_status(data)`
  is the one reading of whether a unit is for sale: available, under_offer, requested_reservation, reserved, sold,
  blocked, leased, under_repair, not_usable or unknown. The database stores it on every unit record as the server key
  `sale_status`, rewritten on every save with the keys it reads. `commercialStatus` reads it in the browser, and
  workers filter on `data->>'sale_status'`. `app_private.unit_offered(data)` (sale_status available) decides what
  is offered to anyone: the WhatsApp assistant's catalogue, its unit checks and media; the broker portal; tracked
  links; project material; the company website. Deals, reservation requests, home, Property Management's unit
  search, project rollups, the public project pages, market counts, Marketing's sold-out warnings and the project's
  `inventory_counts` read it too. The assistant tells a client only sold, reserved or "not available now"; a tenant
  is never mentioned. `scripts/product/check-unit-status.mjs` (verify and CI) fails on any new read of the raw
  `unit_status` for availability.
  - A reservation request made before a lease, a repair or an unfit reading reads leased, under_repair or
    not_usable and is not counted open; confirming it is refused (`unit_leased`, `unit_paused`). The deal list and
    the deal panel flag it «الوحدة متوقفة عن البيع الآن» (`unit_paused`, also for a held unit) so nobody asks the
    client to pay. A new request on such a unit is refused by the sale gate, as before; one from the website or
    the assistant is created as `unit_unavailable` (`reservation_request_create`).
  - Also on the sale status: Marketing's price-change warnings (`mkt_flag_price_trg`), the PM unit record's
    "developer's sales status" (`pm_unit_facts`), the worker's unit PDF (`worker/src/lib/unitView.ts`).
  - Left as they are, on purpose: the public project pages label a unit from its raw status option
    (`get_public_project_units`, `search_public_projects`); nothing calls them and only the service role can. A
    unit with no status at all reads unknown, not available, so Home no longer counts it as free.
  - **Not fit for use** (coordinator decision, 2026-12-15, polish RP-2/UI-P5B-2): a unit whose PM readiness is
    blocked carries `sale_paused_unfit` beside `sale_paused_for_repair` and reads `not_usable`,
    «غير صالحة للاستخدام» / "Not fit for use", not «تحت الصيانة»: it may be waiting for a decision, not a repair,
    and «للسكن» would be wrong for a shop or an office.
- The check reads the list's statuses from `src/lib/inventory/commercial.ts`, so a new status fails it until it has
  its reading.
## People

`app_people` holds one person or company. `app_person_links` joins it to the records that already exist: the Sales
client, the PM person, the developer and the broker. No existing list is rewritten.

- Roles are read from those links: buyer, owner, tenant, broker, developer, landlord. Read them with
  `app_person_roles(kind, id)`.
- New developers and brokers get their person automatically.
- When two person records turn out to be one (a client and a PM person found to share a phone), they merge into the
  earlier one, which keeps every link (`person_link`).
- The migration backfills every existing PM person (joined to its Sales client when PM had already linked them), every
  developer and broker, and every buyer.

## Inquiries

`app_inquiry_route(intent, person, unit, source, note)` sends an inquiry to the right workspace, using the same person.

- A buying inquiry goes to Sales: the client is found by id or phone.
- A renting inquiry goes to Property Management «التأجير والعقود»: it finds or adds the PM person (linked to the Sales
  client when there is one) and opens an enquiry.
- The staff route needs `clients.view` to buy and `pm.leasing.manage` to rent.
- The WhatsApp agent uses `app_inquiry_route_agent` (service role only), with the same rules.

### «تحويل لفريق التأجير» (staff, by hand)

Someone in Sales sends a person looking to rent to «التأجير والعقود», with
`app_inquiry_route_to_leasing(from, ref, name, note)` (migration `20261218800000`, `src/components/units/RouteToLeasing.tsx`).

- **Where:** in a chat, the fourth tool in «أدوات» when the chat has a client, or its own action beside «إضافة كعميل» when
  it has none (never in an internal operations chat); on a client's record, in «الأدوات».
- **Who:** Sales `clients.route_rent`, in the `property` module, so the action shows only in a company that has
  Property Management. The database also refuses with `no_property_workspace` when the module is off or there is no
  Property Management workspace.
- **Which person:** from a chat, one the person can open (the chats' own grant); its number and its linked client
  (when the person sees that client) go along, and a chat with no client asks for the name. From a client, one the
  person sees (`clients.view`, own / team / all).
- **What happens:** the same routing as the assistant: the same person record, the PM person found or added, and one
  open enquiry per person. A new enquiry is due now, so it shows in Property Management's «استفسارات حان موعدها». A
  repeat while it is open adds the new note to it, makes it due again, is logged (`enquiry_routed_again`) and is told
  to the person who sent it. These two apply to the assistant's routing as well.
- **In Sales:** the client's activity shows «حُوّل لفريق التأجير», with who sent it, when, from where (the client page,
  a chat, or the WhatsApp assistant), the note, and whether it went to the request already open
  (`app_client_leasing_handoffs`, migration `20261219500000`). The routing writes it itself, so a chat found by its
  number counts too. A person records it only on a client they see; the assistant always. Read by whoever can see the
  client; an open activity shows a new send at once.
- **Late:** a routed enquiry is due now («استفسارات حان موعدها») and gets a reply deadline: the property setting
  «دقائق الرد على استفسار إيجار جديد» (default 60, 0 to 1440) counted in the workspace's working hours, as Sales counts
  a new lead's deadline, or on the clock where no hours are set. Asked again before anyone has answered, the first deadline
  stands, so a person who chases stays late; asked again after an answer, it gets a fresh one. «التأجير
  والعقود» shows it «متأخرة» only once its next step and that deadline have both passed.
- **Refused before anything opens:** a chat with no number and no client (the action is hidden there), a client with no
  phone (`no_phone`). The answer holds only the route, the enquiry and whether it was reused, never a client or
  person id.
- **Who works it:** an enquiry nobody owns yet is for the Property Management roles with leasing scope "all", who see
  and assign it, as before (coordinator decision, owner may reverse).
- Coordinator decision, owner may reverse: the key is seeded to the Sales roles that hold `conversations.send` or
  `clients.edit`.

## Permissions

The migration seeds each new key to the roles that already had the access it replaces, so nobody's access changes.

| Key | Workspace | Opens | Seeded to |
|---|---|---|---|
| `projects.unit_parts_view` | Inventory | the strip in Inventory | holders of `projects.view` |
| `projects.units_offer` | Inventory | for sale / for rent / both | holders of `projects.edit` |
| `projects.units_block` | Inventory | blocking a unit (replaces `projects.edit` for this action) | holders of `projects.edit` |
| `deals.unit_parts_view` | Sales | the strip in Sales | holders of `deals.view` |
| `deals.management_offer` | Sales | the buyer's management answer | holders of `deals.view` |
| `pm.unit_parts.view` (scoped) | Property Management | the strip in PM | holders of `pm.properties.view`, same scope |
| `clients.route_rent` | Sales (module `property`) | «تحويل لفريق التأجير» | holders of `conversations.send` or `clients.edit` (new action) |

The database checks every key. The browser only hides what the person cannot use.

## The strip

`src/components/units/UnitPartsStrip.tsx` is the one line on every unit page. It reads, for example:
«للبيع: متاحة مع المستأجر · للإيجار: مؤجرة حتى مارس 2027 · المالك: شركة الأفق · الحالة: جاهزة».

- Each workspace's own detail follows the strip.
- Dates use Latin digits and a month name, per design standard B6.1. The approved example wrote «٣/٢٠٢٧».
- The strip shows two actions, each behind its permission: «غيّر عرض الوحدة» and the buyer's management question.
- A person who may not read the parts gets no strip; the page keeps its own access.
- Preview: `design-standard-unitparts-preview.html`. Rendered check: `scripts/product/rendered/unit-parts.mjs`.

## Migration

The migration adds tables and functions and does not change existing ones, except for two patches:

- the block permission in `inventory_action`;
- the new triggers on `records` and `app_pm_leases`.

The old fields stay as they were and are still readable. The strip carries them as `legacy_status` and
`legacy_readiness`.
