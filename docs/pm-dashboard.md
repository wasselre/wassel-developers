# Property management: Dashboard «لوحة المؤشرات»

Owner, 8 Dec 2026: "create a new page before today's page, called Dashboard, where it's just dashboards, numbers,
graphs, bars, and charts. It should give us a full look into everything happening in the property management."
That is the owner's yes for a new place (OWNER-UI-RULES rule 15). The Dashboard is the first place in Property
management's bar, before «اليوم». Today stays the landing place, and nothing on Today changes.

The page only reads. It has no button that changes anything; each key figure opens its own place.

- Migration: `supabase/migrations/20261208400000_property_management_dashboard.sql`. It is additive: one catalog key, its seed, two
  private helpers and one read function. No table and no existing function changes.
- Database checks: `scripts/test-pm-dashboard-database.mjs` (PGlite, through `scripts/pm-dashboard-database.test.mjs`).
- Rendered check: `scripts/product/rendered/pm-dashboard.mjs`, on `pm-dashboard-preview.html` (synthetic data).
- Screen: `src/pages/PropertyManagement/dashboard/`. Charts: the shared `src/components/ui/standard/Charts.tsx`.

## Access

| What | Key | Notes |
|---|---|---|
| Open the Dashboard | `pm.dashboard.view` (new, `property` workspace kind) | Seeded to every role that held `pm.today.view`, so the release changes no one's access. The owner switches it per role in Roles. |
| Portfolio | `pm.properties.view` | Units the person sees under that key's own/team/all scope. |
| Leasing | `pm.leasing.view` | Leases `pm_lease_visible` allows. The average annual rent is shown here because leasing already shows lease terms. |
| Collections | `pm.rent.view` | The leases Collections shows (`pm_rent_visible`). Says it is stopped while rent is off. |
| Owner money | `pm.finance.view` | Says it is stopped while rent is off. |
| Maintenance | `pm.maintenance.view` | Requests `pm_request_visible` allows. Repair spend also needs `pm.finance.view`, with rent on. |
| Agreements | `pm.agreements.view` | Agreements `pm_agreement_visible` allows. Missing papers need `pm.papers.view`; the lease counts (no Ejar number, no paper attached) also need `pm.leasing.view`. |
| Owner filter | `pm.parties.view` | Without it the owner filter is not offered and an owner filter is refused. |

A section the person may not see comes back as null and the screen hides it. It never shows a zero in its place.
With no section at all, the page shows the no-access state. Access is decided in the database
(`app_pm_dashboard`), by `PAGE_GRANTS.pm_dashboard` and `useCanAccessPage('pm_dashboard')` in the browser, and the
page belongs to the `property` module (`config/modules.json`).

## The read

`public.app_pm_dashboard(p_months integer default 12, p_building uuid default null, p_owner uuid default null)
returns jsonb`, `STABLE SECURITY DEFINER`. It writes nothing anywhere in its call tree, so it is listed in
`READ_ONLY_RPCS` (`src/lib/supabaseReadRouting.ts`) and may run on a read replica. `p_months` is 3, 6 or 12 (anything
else reads 12). The building and owner filters narrow every section to the units in that building or currently owned
by that owner. Owner money is kept per owner, not per building, so with a filter it gives the whole totals of the owners
of the filtered units; the answer carries `scope: 'owners'` and the owners' count, and the card says so.

| Section | Figures |
|---|---|
| Portfolio | buildings, units, occupied / vacant / unknown, readiness, marketing, vacancy by building |
| Leasing | active leases, past their end date and not renewed, ending in 30/60/90 days (a lease whose next lease for the same tenant and unit is approved or running is not ending), renewals in the period (a new lease where the same tenant had an earlier one on that unit), new leases per month, average annual rent |
| Collections | due and collected this month, due and collected per month (with the collection rate), late rent by age (0–30, 31–60, 61–90, over 90 days), the five most late tenants with their unit and building |
| Owner money | due to owners now, paid per month, statements issued, payouts waiting for approval and for transfer |
| Maintenance | open requests by status and by urgency, closed in the period, average days to close, repair spend per month by building (posted or paid supplier bills tied to a repair request, by bill date) |
| Agreements and papers | active agreements, past their end date, ending in 30/60/90 days, open-ended, agreements without a signed copy, active leases with no Ejar number, active leases with no paper attached |

Papers carry no expiry date in the app, so only missing papers are counted. The page says so in its ⓘ.

## Screen

Page kind home (P13.K3): PageTop's one row with the title, its ⓘ, the period switch (3, 6, 12 months) and Refresh;
the building and owner pickers under it; four key figures (occupancy, active leases, month collected, open repairs),
four to a row on a computer and two on a phone, their labels and hints short enough never to be cut; then the section
cards, two to a row from 700 px of content (the app's 972 px at 1366 with the side menu open) and one on a phone. A row
holds two cards or one full-width card, never a half card beside a hole: Portfolio, the monthly collections, the most
late tenants and Agreements are full width with two columns inside; late rent by age and owner money pair up, and either
takes the row alone when the other is hidden; open repairs takes the row alone without repair spend. The period, the
building and the owner are kept in the address (`period`, `building`, `owner`), so a refresh, a shared link or Back
keeps them. Money is in «ريال» in the labels, never after
each number.

Charts are the shared set in `src/components/ui/standard/Charts.tsx` (columns, a line, ranked bars, one split bar),
drawn in the Wassel colours with no chart library. Each chart is a named figure with its numbers in a table for screen
readers. Time runs right to left in Arabic. With 12 months in a narrow chart, every third month is labelled, counted
back from the latest. Column and line charts show one period's values in a line above the drawing (the latest by
default; the current month says «so far»); a tap, a hover or the arrow keys on the focused chart pick another, and a
screen reader hears the same line as the chart's value. A collection rate where nothing was due is a gap in the line, never a false zero, and a small
share above zero reads «<1%».

States: loading, failed with retry (the last read stays with a banner after a failed refresh), empty (no units,
leases, repairs or agreements yet), no access, and rent off.

## Decisions taken while building (reversible)

- Today stays the landing place; the Dashboard is first in the bar (coordinator, 8 Dec).
- The period is a switch in the header; building and owner are pickers.
- Charts are drawn by hand rather than with the existing chart dependency, for the colour tokens and right-to-left time.
- Repair spend needs Finance's key and rent on, as the bills it adds up do.
- Coordinator decision, 8 Dec 2026 (the owner may reverse it): nine places did not fit the English bar at 1366 (974 px
  in the app frame, about 20 px short), so the English place name "Maintenance" became "Repairs" (Arabic «الصيانة»
  unchanged). The shell check stays strict: every place on the row in both languages.
- Review round 1 (8 Dec): the filters stay as pickers under the header row rather than a phone filter sheet (UI-DB-7,
  minor); the collection figure carries no danger colour, since this month's rate is partial early in the month
  (UI-DB-4). The statements' month boundary stays as the owner-money statements already count it.
