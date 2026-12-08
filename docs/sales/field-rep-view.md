# Field sales rep view

Owner request, 2026-10-19. Field sales reps work at the project site with only a
phone. One of them now covers everything from 16:00 to 22:00: calls and
WhatsApp.

## Who gets it

A person gets the field rep view when **every Sales role they hold covers «sales»**
(`app_role_coverage.coverage = 'sales'`; today the role «وكيل مبيعات» / `agent`).
Customer service, the manager (coverage «none»), anyone holding both kinds of role,
an owner and an administrator keep the full view. Change who gets it by changing
the person's Sales role in Settings → Team & Access. No permission changes.

`src/lib/access/fieldRep.ts` reads the person's own workspace roles and their Sales
coverage, which the existing access policies allow, and keeps the answer on the device
(`localStorage` `alk.myRoles.<user>`; before 8 Dec 2026 `alk.fieldRep.<user>`, still read
once) so it is known at once on the next app open.
The answer (and the person's workspace access) is read again whenever the app
comes back to the screen, at most every 30 seconds: an installed app stays open
for days, so a role given while it was in the background applies on return. The
Profile page lists these team roles beside the older app roles.

## The view on each device (owner, 2026-10-19)

Each device has a Sales view setting: **automatic** (default), **simple** or **full**.

| Person | Automatic on a phone | Automatic on a computer |
| --- | --- | --- |
| Field rep (all Sales roles cover «sales») | simple | simple |
| Other Sales staff (customer service, manager) | simple | full |
| Owner or administrator, or not in Sales | full | full |

«In Sales» means holding a Sales role of one's own (coordinator, 2026-12-08). A workspace's
default role reaches every active person, so the Sales default role alone does not count:
before this, everyone who was not an owner got the simple view on a phone and opened on My
Work, a property-only person included.

A phone is a screen narrower than 768px, in a browser tab or the installed app.
**Tools → «العرض الكامل» / «العرض المبسّط»** switches the view on this device;
switching to what «automatic» already gives returns to automatic. **Profile →
«عرض المبيعات على هذا الجهاز»** offers all three. The choice is kept in
`localStorage` (`alk.salesView.<user>`) on that device only and never changes access
(`useSalesView` in `src/lib/access/fieldRep.ts`).

## What the simple view changes

Owner change, 2026-11-10: the simple view also offers **Sales kit**, still gated by its existing permission.

- Opening the app (`/`) goes straight to **My Work** (`/sales-workspace/work-queue`).
  On the very first open on a device the home page shows until the roles are read.
- The Sales workspace shows three tabs, **My Work**, **Sales kit** and **WhatsApp**, as one
  full-width switch, with **Tools** (أدوات) beside them: record a visit, book an
  appointment, new client, and so on.
  On a phone the three tabs show their names without icons and Tools shows only
  its icon, so all of it fits a 360px screen.
- My Work shows the rep's own work only: no «Team» switch, and «New client» is
  in Tools.
- The menu button at the top of the screen still opens the sidebar with every
  page the person may use. Access to other pages is unchanged; only the tabs and
  the landing page change.

## Where the app opens (coordinator, 2026-12-08)

The owner may reverse this decision. Opening the app (`/`), in this order:

1. The simple view (above): **My Work**. Only for someone who may open the Sales workspace
   (the `sales_workspace` page grant its route reads): a Sales role of one's own that holds no
   Sales key, or a device set to the simple view after losing them, keeps the home page instead
   of going back and forth between the two.
2. Someone who cannot open the dashboards (`sw_dashboard`) and holds roles of their own in
   exactly one workspace: that workspace's first row in the side menu they may open (for
   example a Property contracts officer opens Property management). Default roles do not
   count. A role that opens no row of its workspace keeps the home page.
3. Everyone else: the home page, as before.

`src/lib/access/homeLanding.ts` decides it from the same page grants the menu and the
route guards read, so it never opens a page the person cannot open. While the person's
roles are read on a device for the first time, a loading state («جارٍ فتح مساحة عملك») shows
instead of the home page: for someone without the dashboards everywhere, and for everyone on a
phone, where the simple view would otherwise show the dashboards and then leave. After 5
seconds it gives up and shows the home page. The roles are read once per session and again
when the app comes back to the screen.

The home page's quick actions follow the record types' own create keys
(`app_model_grants`): «عميل جديد» needs `clients.edit`, «متابعة جديدة» `followups.view`, the
same check the new-record form makes. No new permission.

The Sales row in the side menu (`sales_workspace`) opens with any key one of its sections
opens with, like every other row, never with membership alone: before, a company whose Sales
default role held no key still listed Sales for everyone.

Preview: `design-standard-landing-preview.html?who=officer|service|agent|manager|reader|bare|nosales`
with the real menu and home page; rendered check `scripts/product/rendered/home-landing.mjs`.

Known follow-up (coordinator, 2026-12-08): the Marketing row (`marketing_management`) still
opens on membership, because assignees work from `/m/content` and `/m/my-work` behind it
(docs/workspaces-access.md rule 2). Moving it onto keys needs a membership page for those two
addresses, which means a line in `config/modules.json`. That file and docs/workspaces-access.md
are held by the Brokers workspace session, so the work and its entry under that document's
«Known follow-ups» wait until that claim is released.

Also open after the first review (2026-12-08):
- «الرئيسية» in the menu sends someone who lands in one workspace straight back there, as it
  already does for the simple view. Left for the owner's look on TEST (hiding or retargeting the
  row is a menu decision).
- The Brokers role a Sales role brings with it (20261117900000_brokers_follow_sales) counts as a
  second workspace, so Sales staff without the dashboards still open on the home page on a
  computer. Counting it under Sales would change where they open: the coordinator's call.
- Someone holding only `workspace.reports.view` in Sales is refused (with a notice) on the old
  `/sales-workspace/dashboard` link instead of being sent to the home page, and a phone call's
  record does not offer that return link.

## Phone layout fix (everyone)

The Sales tab row and the Tools button are one component (`SalesSectionBar`), in
the same place in every section, so switching between My Work and WhatsApp no
longer moves them. On a phone the brand row is hidden and the open tab scrolls
into view.

The WhatsApp inbox used a fixed height that ignored the notch and home-bar insets
of the installed app, so the page scrolled with the chat list and the tabs slid up
under the header and the Tools button. The section now measures where it starts
(`--app-wa-top`) and the inbox fills exactly the rest of the screen
(`src/pages/Sales/salesNav.css`).

## Preview

`sales-preview.html?rep=1&shell=1` shows a field rep's view inside the app header
and page padding, with synthetic data. Drop `rep=1` for the full view.
