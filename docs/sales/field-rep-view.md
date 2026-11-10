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

`src/lib/access/fieldRep.ts` reads the person's own Sales roles and their coverage,
which the existing access policies allow, and keeps the answer on the device
(`localStorage` `alk.fieldRep.<user>`) so it is known at once on the next app open.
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
