# The company website

Owner requests: 2 November 2026 ("build"), after the study of Reterra's developer sites ([plan and findings](https://claude.ai/artifact/5watffLYmcQBf6RQBoLdq9)), then 3 November ("build the whole thing and make it so much better"). Each company runs its own public site from the app: pages it builds itself from sections, project and unit pages from live inventory, news, campaign pages, visit booking, reservation requests and an owners' area, on its own domain. Every request sent from the site lands in Sales.

Migrations (add-only, in this order):

| File | What it adds |
| --- | --- |
| `20261102900000_company_website.sql` | The `website` workspace kind and its 13 permissions, the site's tables, the `company-site` bucket |
| `20261102900100_website_reads.sql` | What the public site may read (`app_site_public`), visit times, visit counts, requests into Sales |
| `20261102900200_website_admin.sql` | Everything staff do (`app_site_admin`): drafts, releases, settings, media, links, requests, results |
| `20261102900300_website_owners.sql` | The owners' area: codes, sessions, what an owner sees, owners' requests |
| `20261103500000_website_reservation_requests.sql` | Reservation requests also join lead to keys' list of reservation requests, once that is installed |
| `20261103610000_website_lead_attribution.sql` | Each request records its client's touch in `client_attributions`, so wave 5's report credits it to the campaign that brought it |

## What a visitor gets

Arabic at `/ar`, English at `/en` (the company can switch English off), on the company's own domain:

| Address | Page |
| --- | --- |
| `/` | Sends to the default language, keeping the ad tags in the address |
| `/ar`, `/en` | Home, built from sections |
| `/ar/projects` | Every project page that is online, with filters by city, status and type |
| `/ar/projects/<page address>` | One project, built from project sections (below) |
| `/ar/projects/<page address>/<unit>` | One unit (`u-1001` from its unit code): facts, plan, payment plan and loan calculators, visit and reservation requests, similar homes |
| `/ar/<page address>` | A page the company made itself, or a campaign page (no menus, not in the sitemap) |
| `/ar/news`, `/ar/news/<address>` | News and articles |
| `/ar/about`, `/ar/contact`, `/ar/privacy`, `/ar/terms` | Fixed pages, each built from sections; privacy has a default text |
| `/ar/book` | Book a visit: choose a project, a day and a time |
| `/ar/favorites` | Homes saved on this device (kept on the device only) |
| `/ar/owners` | The owners' area (below) |
| `/go/<code>` | A short link from a campaign or a printed QR code |
| `/sitemap.xml`, `/robots.txt` | Every page in both languages, linked to each other; campaign pages, favourites and the owners' area stay out |

- **Facts come from inventory.** Place, status, counts, ranges, units, payment plans, licences and the map point come from the same project and unit rows the sales team keeps. A blocked unit never shows. A unit that is not available never shows a price, and a project with nothing available shows no range. Pages are cached at the edge for 30 seconds (then served stale for up to a minute while they refresh), so a reserved unit drops within about a minute.
- **Prices:** per site and per project: each available unit's price and the range, the range only, or "price on request". Sold homes can be shown, without a price, or hidden.
- **Only published facts leave the database.** Names, place, status, counts, ranges, unit facts, licences and the files uploaded for the site. Notes, costs, people, client data and the company's private files never do; an owner's own documents reach only that owner, through short signed links.
- **Both languages from both-language fields.** Every text the company writes has an Arabic and an English box (the builder marks a missing English one). A free text with no English version stays off English pages instead of showing Arabic there. Text that mixes directions is isolated so it reads correctly.
- **The company's identity, not Wassel's.** Name, logo, colours, phone, email, address and commercial registration come from Settings → Company profile and the Design tab. "Made with Wassel" shows only if the company turns it on.
- **Search engines:** each page has its own title, description, canonical address on the primary domain, Arabic and English alternates, preview tags for shared links, and structured data (organisation, website, breadcrumbs, units with their price). Other domains of the company send their visitors to the primary one.
- **Digits are Western in both languages**, as on Saudi listings. The calculators also accept Arabic-Indic digits typed by the visitor.
- **Phones first.** A call / WhatsApp / main action bar at the bottom of phone screens, filters that scroll sideways, a short language switch, and every page checked at 390 px.
- **Privacy by default.** Maps and videos load only when the visitor taps them (a map shows directions links to Google Maps, Apple Maps and Waze). Visit counts use no cookies (below). An optional consent bar holds the tracking tags until the visitor agrees.

## The builder

Every page is a list of sections. Website → Pages (or News, Campaigns, Project pages) → Edit opens the builder over the workspace:

- **The page as visitors will see it.** The preview is the public site's own renderer run in the browser on the draft, at phone, tablet or desktop width, in Arabic or English. Clicking a section in the preview opens its settings; links and forms in the preview lead nowhere.
- **Sections:** add (grouped and searchable), drag to reorder, hide, duplicate, delete, undo and redo (Ctrl+Z / Ctrl+Y). At most 60 sections a page. Each section also has a background (none, light grey, company colour, dark) and spacing.
- **Drafts save themselves** about a second after each change, with the record's version, so two editors cannot overwrite each other silently: the second one is told and reloads.
- **Media library:** photos are turned into WebP in the browser (full size and a small copy for phones and cards); PDFs and MP4 videos up to 50 MB. Alt texts in both languages. Files go to the public `company-site` bucket under `site/`.
- **Every value is cleaned twice:** by `app_site_admin` when saved and by the renderer before it prints (`cleanBlock` in `src/lib/site/blocks.ts`, the one description the builder's forms are drawn from).

General sections (any page): main banner, text, photo and text, projects, available units (live, filtered by project, city, type, rooms, price), numbers (live counts or typed), features, photo gallery (grid, mosaic with "all photos", carousel), video (YouTube, Vimeo or an uploaded MP4), virtual tour (Matterport and similar), call to action, request form (choose the kind and extra fields), visit booking, questions and answers, testimonials, partners' logos, team, latest news, contact details, map, timeline, loan calculator, countdown, downloads (optionally after a form), spacer.

Project sections (project pages; a new project page starts with all of them in this order): project banner, key facts, about with features and services, photos, units (list, cards, table, and a floor-by-floor grid coloured by availability), interactive site plan (hotspots on a plan image linked to units), payment plans with a calculator, brochure and plans (downloads, optionally after a form), construction progress (percentage and dated updates with photos), location with nearby places, licences (off-plan sale licence and advertising licence numbers), request form.

**Design** (Website → Design): five templates (modern, classic, bold, elegant, minimal), each a starting point that can then be changed: company and accent colours, background (light, warm, cool, dark), text and heading fonts (Tajawal and Amiri are served by the site itself; the others come from Google Fonts), corners, buttons (solid, outline, pill), header (solid, over the photo, logo in the middle), footer (dark, light, company colour). Menus: the header menu with drop-downs, footer columns, the header button, the phone bar and an announcement strip. Texts used on every page: tagline, footer text, hours, search description, share picture, WhatsApp number and social links.

## Drafts, publishing and history

- Staff edit drafts (`app_site_settings.draft`, `app_site_pages`, `app_site_projects`). **Publish** freezes all of it into a release (`app_site_releases.snapshot`); the site shows the newest release whose time has come.
- **Schedule** a release up to 90 days ahead (a launch, an offer that starts on a date); cancel it before it goes out.
- **History:** every release is kept with who published it and what changed; **roll back** publishes an old release again as a new one.
- **Undo one change:** before publishing, each waiting change (a page, a project page, the design) can be put back to what is live.
- **Applies at once, without publishing:** online or offline, domains, tags, visit hours, reservation requests, the owners' area. While offline, the domains show a "coming soon" page (503 with `Retry-After`, so search engines wait) and no requests are taken.
- **Renamed addresses keep working.** Publishing a page or project under a new address adds a redirect from the old one (chains are shortened). Old addresses from a previous site can be pasted in Settings (up to 2,000 at a time).

## Requests into Sales

Forms post to `/api/site` (`action: 'lead'`), from the page's script or as a plain form when scripts are off. Kinds: interest, visit (with or without a chosen time), call back, general contact, download after a form, reservation request. `app_site_public('lead')`:

1. Refuses while the site is offline, and checks the name, phone (`ksa_phone_canon`), email and the agreement to be contacted (required; offers are a separate, optional agreement). A download must name a file the site really has.
2. Limits: five requests per visitor address in ten minutes (kept only as a keyed hash), 300 for the whole site in ten minutes, and the same phone asking the same kind about the same project or unit counts once in ten minutes. A hidden trap field catches robots.
3. Stores the request in `app_site_leads` with the project, unit, page, campaign, landing page, referrer and ad tags (`utm_*`, click ids, Meta `campaign_id` / `ad_id`).
4. Sends it to Sales through `sales_intake` with the source `website`, as a lead form does. Then `site_lead_task` brings the client's open call task forward, or opens one (`appointment_booking_call`), marks it on the call list as coming from the site with the request's kind, applies the first-call service rule (`new_lead_first_call`) and alerts the person on duty. Visit, reservation and call-back requests are high priority. If Sales refuses the request (two clients share the number), it keeps the status "needs review" with the reason and waits in Website → Requests, where it can be sent again or marked as spam; nothing is lost.
5. Records how the request arrived, for the campaign report (`docs/campaign-results.md`), in `client_attributions` with the source `lead_form`, once per request (`app_site_leads.attribution_id`):
   - **A paid touch** (`paid_ad`) names the app's campaign, execution and ad. It is recorded when the request carries a Meta ad id the app holds (`mos_resolve_ad`, or the ad's tag), or a Meta campaign id that exactly one app campaign holds (the inverse of `meta_campaigns_of`), or (from 20261129700100) a Google click id (`gclid`, `gbraid`, `wbraid`) with a `utm_id` equal to a Google campaign the app created (`app_ad_platform_objects`, `site_google_campaign_of`); a Google touch names the campaign only, with no execution or ad. Meta ids are read first. It is the client's first touch if they have none, otherwise their last, as the WhatsApp capture does. Campaign names, `utm_campaign` and a landing page's campaign label are free text and are never matched to a campaign.
   - **Otherwise the request says how the visitor came, with no campaign:** organic (a search engine or social network, or `utm_medium` organic or social), referral (another site), direct (no tags and no referring site; the site's own domains do not count), or other. Other covers a paid click whose campaign is not in the app, a Facebook or Instagram link that may or may not be an ad, and an email or print link. The tags it saw are kept in the note.
   - **A touch without a campaign is only ever a new client's first touch.** The report takes the newest touch as the last one, so as a later touch it would take the credit from the campaign that brought the client. A client who existed before the request gets no such touch.
   - The app's own Meta ads put no ids in their links. A visitor from one of them is credited only when the ad's link carries Meta's URL parameters (for example `ad_id={{ad.id}}&campaign_id={{campaign.id}}`); with only Meta's click id the request counts as other.
   - Google campaigns the app creates carry the final URL suffix `utm_id={campaignid}`, so Google puts the campaign's id in every click's address. The site script also keeps Google's own `gad_campaignid` as `utm_id` when the address has none. With only Google's click id, or a `utm_id` that is not a campaign the app made, the request counts as other. `utm_id` is never read without a Google click id.
   - A failure to record it never fails the request: Website → Requests shows the reason.

After a request the page reports it to the company's tags: `generate_lead` (Tag Manager and Analytics), the Google Ads conversion when its label is set, Meta `Lead`, Snap `SIGN_UP`, TikTok `SubmitForm` and the X event when set. Project and unit pages also report `ViewContent`.

## Visits and reservations

- **Visit hours** (Settings): on or off, length of a visit, how many visits at the same time, notice needed, how many days ahead, opening hours per weekday, closed dates, and where visits happen. Times are Riyadh time.
- **Open times** are the visit hours less what is already booked: visit requests from the site and the Sales appointments (`site_slots`). A Sales appointment made for the same client within two hours of their site request counts once. The visitor picks a day and a time, gets a confirmation and an "add to calendar" file; Sales gets the request with the chosen time and confirms it by phone. A visitor may also ask for a visit without choosing a time.
- **Reservation requests** (on or off in Settings): a "request to reserve" form on each available unit. It becomes a high-priority Sales task on that unit. Once lead to keys is installed (`20261103300500_reservation_requests.sql`, `docs/sales/lead-to-keys.md`), it is also a row of Sales' list of reservation requests (`app_private.reservation_request_create`, source `website`, reference `website:<request id>`), where the agent starts the reservation tool from it. A unit taken in the meantime keeps the request as "unit unavailable". The client still has one task: the call task is made first, and lead to keys adds one only when none is open, so a call task a person had set to scheduled is opened when it is brought forward. If the list refuses it, Sales still has the call task and Website → Requests shows the reason. Until lead to keys is installed, the agent sends the existing reservation link from the client's record. The site itself never reserves a unit or takes a payment.

## The owners' area

For buyers with a confirmed reservation or a sold unit (on or off in Settings, with a choice of what it shows):

- **Sign in with a code** sent to the buyer's phone number, through the same channel the reservation link uses (the WhatsApp `code` template, otherwise SMS), so no new sending route is added. A code lasts 10 minutes and allows 5 tries. Limits: 3 codes per number in 15 minutes, 10 per visitor address in an hour, 100 sent per hour for the whole site. The page never says whether a number belongs to an owner. A number that matches more than one client cannot sign in.
- **A session lasts 30 days** in an HttpOnly cookie whose value is stored only as a hash; it ends when the person is no longer an owner.
- **What an owner sees:** their homes, their payment schedule and what is paid, their documents (signed copies, handover report, receipts) through links that last a few minutes, the project's construction updates, and their requests with the company's answers.
- **Owners' requests** (maintenance, handover snag, question, documents, other; at most 10 a day) become `maintenance_request` tasks in Sales and wait in Website → Requests, where staff change the status and write an answer the owner sees.

## Visitors and results

Website → Visitors and results, for 7, 30, 90 or 365 days: visits, page views, requests, conversion, visit and reservation requests, WhatsApp taps and calls, by day; the path from visits to requests, clients, Sales appointments and reservations; sources and campaigns with their conversion; top pages, projects and units; devices, countries and languages.

How it counts: the page sends a small beacon (`action: 'event'`) for a view and for taps on WhatsApp, call, share, download, save and tour. The visitor is a daily keyed hash of the address and browser, so nothing is kept on the device and a visitor cannot be followed from one day to the next. Known robots are skipped, at most 60 events a minute per visitor are kept, and rows are deleted after 400 days. Requests and their results come from the requests themselves and from Sales, not from the beacon.

## Campaigns

- **Campaign pages:** pages without menus, made for one ad or offer, with their own address. Requests from them carry the page's campaign name.
- **Short links** (`/go/<code>`) to any page, project or unit, with ad tags added on the way, a hit count, and an on/off switch. A link's target can change after it is printed; its code cannot.
- **QR codes** for each short link, made in the browser (SVG or PNG), for boards, brochures and site hoardings.

## How it is served

One deployment serves the app and the site. `middleware.ts` treats every host that is not the app's own (`APP_ORIGIN`), a `*.vercel.app` address or local work as the site, and rewrites it to `/api/site`, which renders the page on the server (Edge, Mumbai). The site renders only for hosts listed in its settings, so an unknown host answers "not found". On a site host, the app's other API routes answer 404; only `/api/site` and `/brand/fonts/` pass.

**Staff preview:** "Preview the drafts" opens the site on the app's own address with a signed link (30 minutes, `website.view`), then a cookie limited to `/site`. The preview shows drafts, loads no tracking tags, keeps search engines out and does not send its forms.

## The Website workspace (Settings → Website)

| Tab | What it does |
| --- | --- |
| Overview | Status, address, live release, waiting changes with undo, publish now or later, the last 7 days, what is still missing, history and roll back |
| Pages | Fixed pages and the company's own pages; opens the builder |
| Project pages | Which projects have a page; opens the project's page in the builder (also from a project's Website tab) |
| News | Articles with date, cover and summary |
| Design | Template, colours, fonts, shapes, menus, texts on every page, display choices |
| Campaigns | Campaign pages, short links and QR codes |
| Requests | Requests from the site with their status in Sales; owners' requests with answers |
| Visitors and results | The counts and results above |
| Settings | Domains and their check, tracking tags and the consent bar, languages and the credit line, visit hours, reservation requests, the owners' area, old addresses |

| Permission | Allows |
| --- | --- |
| `website.view` | Open the workspace and preview the site |
| `website.content.edit` | Pages, project pages, photos and the texts on every page |
| `website.design.edit` | Template, colours, fonts and menus |
| `website.news.edit` | News articles |
| `website.campaigns.manage` | Campaign pages, short links and QR codes |
| `website.publish` | Publish, schedule, roll back, undo a waiting change; online or offline |
| `website.settings.manage` | Domains, tags, consent bar, languages, old addresses |
| `website.booking.manage` | Visit hours and reservation requests |
| `website.leads.view` | See requests (scoped: own and team follow the owner of the request's client) |
| `website.leads.manage` | Send a request to Sales again, mark it as spam |
| `website.analytics.view` | Visitors and results |
| `website.owners.manage` | The owners' area on or off and what it shows |
| `website.owners.requests` | See and answer owners' requests (scoped like requests) |

The permissions belong to the workspace kind `website` and are edited per role in the workspace's settings. Its Manager role holds all 13; its default role holds none. People who held the Technical `website.manage` through a role were made managers. `app_site_admin` checks every key again on the server; hiding a button is never the only check.

## Connecting a company's domain

1. In Settings → Website, add the domain (and `www.` if used) and pick the primary one.
2. Wassel adds the same domains to the company's Vercel project (`wd-<slug>`). This is done by hand for now.
3. The company sets the records at its domain provider: `A` to `76.76.21.21` for the bare domain, `CNAME` to `cname.vercel-dns.com` for `www`.
4. The domain's "Check" button loads `/.well-known/site-check.gif` from it and says whether it already reaches this site.
5. Before switching, paste the old site's addresses into "Old addresses" (`old, new` per line; full links are reduced to their paths), copy the tag ids, and check the preview.
6. Put the site online, then watch Website → Requests and the redirects' hit counts for the first week.

## Checks

- `node scripts/test-website-database.mjs` (also in `npm test`): 42 checks on the real migration chain in PGlite, including campaign credit (paid touches from app ads and the app's Google campaigns, what is never paid, new clients only without a campaign) on the foundation's own attribution and campaign tables: the workspace and its roles, every permission, what the public read returns and hides, prices and availability, drafts, releases, scheduling, roll back and undo, redirects, requests into Sales and their tasks, limits, review and retry, scope, visit times, campaign links, visit counts, the owners' area (codes, limits, sessions, documents, requests), and the hand-over to lead to keys' list of reservation requests (with a stand-in, since that migration is not in this chain).
- `api/_lib/site/__tests__/render.test.ts`: hosts, holding page, every section in both languages, escaping, templates, tags and consent, old addresses, sitemap, preview links, the request path, owners' sign-in, and the calculators' digits. `src/lib/site/*.test.ts`: the shared rules and the middleware's routing. `src/lib/website/qr.test.ts`: the QR encoder against published test vectors and a read-back.
- `website-preview.html` (dev only): the real workspace and builder on an in-memory stand-in, and the real renderer for every page. Options in the address: `?view=site&path=/ar/projects/sample-52&width=390`, `?tab=design`, `?project=<id>` (opens the builder), `&role=editor|viewer`, `&lang=en`.

## Not built yet

- Page texts drafted by the AI writer: it needs a reviewed outbound capability first.
- Reporting visits and reservations back to the ad platforms from the server: also a capability review.
- Adding a domain to Vercel from the workspace (step 2 above is by hand).
