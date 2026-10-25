# Creating dashboards by business type

Owner request, 25 October 2026: creating a dashboard was too complicated, with one way for every kind of dashboard. Sales, marketing and broadcasts each need their own way, and there must be a way to combine them. Built on the dashboard builder (`docs/sales/dashboard-builder.md`); migration `20261025090000`.

## How it works

**«لوحة جديدة»** (home page, above the tabs) has four steps:

1. **Type**: مبيعات · تسويق · بث · خدمة عملاء · مختلطة.
2. **Settings**: the name and that type's questions, in plain words.
   - Sales: the period, which clients (active in the period, new, from ads, from broadcasts, everyone), and which reps (the client's owner; none chosen = everyone).
   - Marketing: the period and the Meta campaign (or every campaign).
   - Broadcasts: the period and which broadcasts (or every broadcast in the period).
   - Customer service: the period.
   - Mixed: nothing up front.
3. **Blocks**: tick what to show from that type's list. Each block has a small picture and one line about it. The usual ones are already ticked. A mixed dashboard lists every type's blocks under its name.
4. **Review and edit** (owner, 25 October 2026: "I should be able to edit cards before they are created"): the dashboard as it will look, with real numbers. Each card can be edited, moved up or down, or removed. The dashboard filters can still be changed here too.

«إنشاء اللوحة» works from step 3 or 4. The dashboard is pinned to «لوحاتي» and scrolled into view.

**Editing a card** (the pencil, while creating or on a dashboard) changes three things:

- its name;
- for a card block, what it shows: the measure, the breakdown and the view;
- whether it follows the dashboard's filters or has its own.

Changes apply on «تطبيق». «إرجاع الأصل» brings back the block as it came. A report block can change only its name and filter.

On the dashboard:

- **Dashboard filters** sit above the blocks and apply to every block. Only the filters some block follows are shown. Each block says which ones it follows (`يتبع: …`), or that it keeps its own filters.
- **«إضافة أو إزالة بطاقات»** opens the same list: tick to add, untick to remove.
- **«بطاقة مخصصة»** is the old detailed card editor: any group, measure, breakdown and view. Those cards keep their own period and group.
- A dashboard someone shared can be filtered by anyone. Only the owner's changes are saved.

## Blocks and what they follow

Blocks are defined in `src/lib/dashboards/blocks.ts`. Their keys are stored in dashboards, so never rename one.

There are two kinds of block:

- **Card blocks** are counted by `alk_dashboard_card`, like the builder's cards. They follow the period and the reps. The group of clients comes from the dashboard's choice:
  - sales: the clients question;
  - marketing: the campaign's linked ads, or everyone from an ad in the period;
  - broadcasts: the chosen broadcasts, or every broadcast in the period.
- **Report blocks** are the app's existing reports.
  - The key numbers follow the period.
  - The paid-ads blocks follow the period and the Meta campaign.
  - «ملخص اليوم», the detailed sales report, waiting, calls, WhatsApp and recent broadcasts keep their own filters.
  - A report the person may not see is not offered.

A Meta campaign reaches the people blocks through its linked ads. `alk_dashboard_ad_campaigns()` lists the campaigns, each with the `alk_ad_tags` whose Meta ad belongs to it. The ids are saved with the dashboard. A campaign with no linked ad says so instead of counting nobody.

## Storage

- `alk_dashboards.settings` (jsonb object, at most 4,000 characters): `{type, period, owners, audience, campaign, campaign_name, campaign_tags, broadcast_ids}`.
- `cards` holds blocks (`{kind: "block", id, block, title?, measure?, breakdown?, view?, settings?}`) next to builder cards. These are the edits made on that card; `settings` is its own filter.
- `alk_dashboard_save` takes `p_settings` (NULL keeps what is saved), so the app before this change still saves without losing them. `alk_dashboards_list` returns `settings`.
- Dashboards made before keep working: they have no type, so they add blocks from every type, and their cards are unchanged.

## Not yet done

Two things from the agreed design are missing:

- **Project filter.** Dashboards cannot be filtered by project yet. The card counts have no project filter; it belongs in `alkhoyool_private.dashboard_group`, which another session holds now.
- **Customer service line and people.** The customer service key numbers follow only the period. The calls and WhatsApp reports keep their own filters.
