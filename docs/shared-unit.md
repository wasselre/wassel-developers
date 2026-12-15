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
| Sale | not for sale · available · reservation requested · reserved · sold · transferred | the unit's `unit_status`, its reservations and its completed `ownership_transfer` |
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
  - A firm sale commitment closes renting: `zz_unit_lease_gate` refuses `unit_committed_to_sale`. A signed lease
    closes the sale: `zz_unit_reservation_gate` refuses `unit_leased`.
  - When a reservation is cancelled, the closed offer opens again by itself, because the parts are read from the
    records.
  - Renewals, continuations for the sitting tenant and imported leases are not new offers, so neither gate stops them.
- **The sale moves ownership.** When a transfer completes (`zz_unit_transfer_done`):
  - The unit leaves the offers.
  - The buyer becomes a person and a PM owner from the transfer date, and the old ownership ends the day before. One
    exception: if the buyer's phone belongs to another PM person, the move is left to PM's own `buyer_owner_add`.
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
  `rent_price_changed`. Marketing reads them with `app_unit_price_changes(since, project)` for its outdated-materials
  warnings, alongside its project-level freshness check.
- **Blocking is the one manual action.** It needs `projects.units_block` and a reason, and it is logged in
  `app_inventory_events`, as before.

## People

`app_people` holds one person or company. `app_person_links` joins it to the records that already exist: the Sales
client, the PM person, the developer and the broker. No existing list is rewritten.

- Roles are read from those links: buyer, owner, tenant, broker, developer, landlord. Read them with
  `app_person_roles(kind, id)`.
- New developers and brokers get their person automatically.
- The migration backfills every existing PM person (joined to its Sales client when PM had already linked them), every
  developer and broker, and every buyer.

## Inquiries

`app_inquiry_route(intent, person, unit, source, note)` sends an inquiry to the right workspace, using the same person.

- A buying inquiry goes to Sales: the client is found by id or phone.
- A renting inquiry goes to Property Management «التأجير والعقود»: it finds or adds the PM person (linked to the Sales
  client when there is one) and opens an enquiry.
- The staff route needs `clients.view` to buy and `pm.leasing.manage` to rent.
- The WhatsApp agent uses `app_inquiry_route_agent` (service role only), with the same rules.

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
