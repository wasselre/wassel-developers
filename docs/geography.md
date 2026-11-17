# Reference geography (countries, regions, cities, districts, map elements)

The location field (client preferences «الموقع», projects, units, offices) steps through four record
types: `countries` (records, model `d15a0001-0000-4000-8000-000000000003`), `regions`
(`…000000000001`), `cities` (`…000000000002`) and `districts` (`d9a9db7e-b602-470c-b81b-5d6ff17048e9`).
The last three are their own tables. The levels and their parent links come from the field's
`location_levels`: region → `country_lookup`, city → `region_lookup`, district → `city_lookup`. Its
`location_default` names Saudi Arabia `d15a0003-0000-4000-8000-000000000001`, Riyadh Region
`9c0c7a82-738d-6456-2101-b7226cc84e20` and Riyadh `44254a38-ce40-938f-17b7-55814a44e45c`. The district map
(`DistrictMapPicker`, RPC `wassell_city_district_shapes`) draws `district_boundaries` (PostGIS); roads and
landmarks come from `geo_elements`; booking zones from `geo_zone_overrides`.

The migration chain carries no geography (product rule 5). A company's places come from the bundle in
`data/geography/`, loaded by a fleet step.

## Owner decision (17 Nov 2026)

The owner asked, in chat, to copy the Wassel CRM's geography: its reference geography of Wassel's own CRM (the system this product was forked
from) is copied once, read-only, into this repository and loaded into every company. It is an explicit
exception to "never copy rows between companies" (AGENTS.md rule 3) and covers **only** public reference
geography: `regions`, `cities`, `districts` (with `boundary_geojson` and centroids), `city_metro_groups`
(without its free-text note), `geo_zone_overrides`, `geo_elements`, and the `countries` rows of `records` (that model only, geography keys only). No clients,
projects, users, files or other business rows. People (`created_by_user_id`), timestamps, versions,
`custom_data`, and `geo_elements.raw` / `notes` are not copied.

The export tool is **not** in this repository: the audit (`scripts/audit-isolation.mjs`) refuses any
committed file that can reach the source system, and that stays true. It lives at
`Coding/Projects/Wassel/geography-export/export-source-geography.mjs` (with its tests) and is run once by
the owner with their own token:

```bash
cd /Users/rayyanabanumay/Coding/Projects/Wassel/geography-export
SUPABASE_ACCESS_TOKEN=<owner token> node export-source-geography.mjs --out <worktree>/data/geography
```

It reads only (each request `SET TRANSACTION READ ONLY` + one paged SELECT), writes one gzip NDJSON per
table (rows and keys sorted, byte-identical on a rerun) and `manifest.json` (row counts, SHA-256 of each
file and of its content), and stops if any kept value names the source system. The files are committed
under `data/geography/` (a few MB compressed; the largest existing file in the repository is 3.5 MB).

Licence: the districts came to the source CRM from Saudi Post (SPL) National Address data; the owner
accepted copying them as Wassel's own reference data. No public licence is claimed for this bundle.

## Loading a company: `scripts/fleet/geography.mjs`

```bash
node scripts/fleet/geography.mjs --slug test                       # dry run (default): checks the files, prints counts
SUPABASE_ACCESS_TOKEN=<token> node scripts/fleet/geography.mjs --slug test --apply
node scripts/fleet/geography.mjs --slug acme --allow-company acme --apply
```

- Only a test-ring company is written unless `--allow-company <slug>` repeats the slug. The source project
  is refused as a target whatever the flags (checked by the SHA-256 of its ref; the ref itself is not
  written in this repository).
- Every file must match `manifest.json` (SHA-256 and row count) before anything is sent.
- Order: countries, regions, cities, metro groups, districts, district boundaries, zone overrides, map elements; each
  statement stays under ~700 KB (the Management API limit is 900 KB).
- Upsert by the rows' own ids (the source's ids, so the field defaults above resolve); district boundaries
  by `spl_district_id`, zone overrides by their key. A row is inserted when missing and updated only when
  a value differs, so a rerun writes nothing; `updated_at` and `version` move only for real changes, through
  the tables' triggers (device record cache). `geo_elements` has no version: its `updated_at` is set on a
  real change.
- `district_boundaries` is built in the database from `districts.boundary_geojson` (a GeoJSON geometry or
  Feature); a boundary that is not valid GeoJSON is skipped and counted in a notice.
- New companies: the `geography` step of `new-company.mjs` (after `edition`) loads the bundle; it is
  skipped while `data/geography/manifest.json` is not in the repository.

Checked on TEST in transactions that rolled themselves back (17 Nov, nothing kept): a fixture of 1
country, 1 region, 1 city, 3 districts (Polygon, Feature/MultiPolygon, invalid), 1 zone override and 1
map element loaded as 1/1/1/3 rows with 2 boundaries (the invalid one skipped); a second run changed no
`version` or `updated_at`; a changed district was put back and only its `version` moved.

Payload note: districts load in full at login (not deferred, `src/lib/lazyModels.ts`), and
`boundary_geojson` is part of the row, as in the source CRM. Measure the login read after the TEST load.

## Who reads it: Projects & Inventory `geo.view` («عرض المدن والأحياء»)

Owner decision (17 Nov): geography has its own permission. Migration `20261117950000_geography_view.sql`:

- adds `geo.view` to the catalog (Projects & Inventory, not scoped) and gives it, scope all, to every
  Projects & Inventory role that held `projects.view` or `geo.manage` (External viewer, every member's
  default role there, Inventory Editor and Inventory Manager on TEST), so no one loses access on release;
- reads of `regions`, `cities`, `districts`, `district_boundaries`, `geo_elements`, `geo_zone_overrides`
  and `city_metro_groups` need it (`app_geography_read`; the old `projects.view` read is dropped). The
  last four were readable only by owners before;
- `app_model_grants` opens `countries`, `regions`, `cities` and `districts` with it, so the countries
  records, `record_search` and the browser follow the same key;
- the sales reading lists (`app_private.sales_model_ids`) no longer name the four geography models, so
  sales members read countries through `geo.view` too.

- the district map's shapes, `wassell_city_district_shapes` (security definer), answer only a `geo.view`
  holder, and signed-in people may now call it (before, only the service role could, so the map drew
  nothing in the app).

Writes are unchanged: `geo.manage` («المدن والأحياء والمناطق وعناصر الخريطة»).

Checked on TEST in transactions that rolled themselves back (17 Nov), as an active sales Agent whose only
Projects & Inventory role is the default one: with `geo.view` every table's fixture row was visible;
without it none was (countries 0 of 1); without `geo.manage` a `geo_elements` insert was refused by row
security, with it the insert went through. The Agent's clients stayed visible. The shapes function gave
the Agent 1 shape with `geo.view` and `[]` without it; `anon` cannot call it.

## The picker when a level is empty (`LocationCascadeField`)

- No `geo.view`: «لا تملك صلاحية «عرض المدن والأحياء»» and «يمنحها مدير مساحة المشاريع والمخزون من إعدادات
  الأدوار.» (shown only once the person's access has loaded).
- No rows of that level at all: «لا توجد بيانات جغرافية بعد». People with `geo.manage` get a link to the
  level's page (`/model/<countries|regions|cities|districts>`); others read «يضيفها من يملك صلاحية «المدن
  والأحياء والمناطق وعناصر الخريطة».»
- Rows exist but none under the chosen parent: «لا توجد أحياء مسجلة في الرياض بعد» (plural of the level).
- Rows still loading: «جارٍ التحميل…». A search with no match keeps «لا توجد نتائج».
- A `location_default` whose place the company does not hold is not shown (it used to read «محذوف»).
