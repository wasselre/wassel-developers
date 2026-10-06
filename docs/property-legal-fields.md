# Project and unit legal fields

Owner-approved scope: automatic inventory only; parcel/plan/parent-title and building identities; building permits, survey reports and occupancy certificates; unit subdivision (فرز) identity; registered areas and ownership allocation; multiple levels. On 2026-10-06 the owner additionally approved missing unit component options, component counting and deployment. Individual private-part allocation tables remain outside this change.

## Project model: `all_projects`

The **Land, titles and buildings** section has two repeatable tables. Projects can span several parcels and buildings without duplicating the project record.

| Field | Columns |
| --- | --- |
| `project_parcels` | `parcel_reference`, `plan_number`, `parcel_number`, `parent_title_number`, `parent_title_date_hijri`, `land_area_m2` |
| `project_buildings` | `building_reference`, `property_number`, `parcel_reference`, `land_area_m2` |

`parcel_reference` is an explicit, project-local reference copied into the building and document registers and into the unit. `building_reference` matches the existing unit `building_number`. `property_number` is the separate official building/property identity. These inline tables do not enforce foreign keys: migration/import verification must reconcile every unit and register row against its project parcel/building rows. Do not invent identifiers.

The **Permits and certificates** section has these repeatable registers, each with an attachment field for its original private Files-library references:

| Register | Columns | Files field |
| --- | --- | --- |
| `building_permits` | `permit_number`, `issue_date_hijri`, `parcel_reference`, `building_reference`, `notes` | `building_permit_files` |
| `survey_reports` | `report_number`, `balady_reference`, `issue_date_hijri`, `parcel_reference`, `notes` | `survey_report_files` |
| `occupancy_certificates` | `certificate_number`, `issue_date_hijri`, `permit_number`, `parcel_reference`, `building_reference`, `notes` | `occupancy_certificate_files` |

Keep numbers as strings and Hijri dates as source text. Do not coerce an official identifier into a numeric field, convert an unverified date, or treat survey projected eastings/northings as latitude/longitude. Attach originals through the existing private Files library; no new storage policy or public URL is introduced. File titles/metadata identify which register row a file supports.

## Unit model: `units`

**Subdivision identity** adds `farz_unit_id`, `farz_unit_label`, `farz_unit_type`, `farz_report_number`, `farz_request_number`, `farz_report_date_hijri`, `parcel_reference`, `property_number`, and `farz_report_files`. Existing internal `unit_code`, numeric `unit_number`, `developer_unit_code`, and `building_number` keep their meanings.

**Registered areas and ownership** adds `registered_unit_area`, `registered_private_area`, `registered_common_area`, `registered_exclusive_common_area`, `ownership_land_share_area` (all m²), and `ownership_land_share_percent` (0–100 percentage as printed). Values are independent source facts; unknown stays empty, printed zero stays zero. Do not substitute any of them for existing marketing `unit_area`, `private_area`, `total_area` or `deed_area`, or calculate an undocumented registration total by adding dissimilar areas. These are totals, not a detailed private-parts allocation table.

**Unit levels** adds `unit_levels`, a multiselect using existing floor values plus distinct basement and annex options. When populated, it is authoritative for the unit's occupied levels. Existing `floor` is a legacy fallback only. The shared unit resolver displays all levels in inventory, drawer, comparison, PDF and AI facts; inventory filters match any occupied level and counts the unit once per selected level. Inventory unit totals remain automatic from actual unit records.

**Unit component quantities** adds source-backed `درج` (Staircase) and `مغاسل` (Washbasins) to existing `unit_components`, retaining every existing option/value/ID. Optional `unit_component_counts` stores `{component, quantity}` rows: canonical component option value, positive whole-number quantity, one row per component. Unknown quantities have no row; an existing presence-only component is not assumed to have a quantity of one. Bedrooms and bathrooms keep their existing count fields. Counts do not represent a private-part allocation or its legal area.

The form uses the current component options, validates quantities before saving and marks counted components as present. An invoker-rights private trigger validates record/API/import writes and merges counted components into `unit_components`, preserving uncounted presence, other fields and existing authorization. Empty counts are allowed. Malformed rows, unknown components, repeated components, zero, negative, fractional, textual or unsafe quantities are rejected. No existing records or quantities are backfilled. Shared component labels include known counts (for example `Washbasins × 2`) in the unit drawer, PDF and AI facts; option values remain unchanged for filters and workflows.

## Applying and verifying

Migration `20261006065626_property_legal_fields.sql` adds only model configuration. It selects target models by name and locks each current model row before appending, preserving existing fields, rollups, options, schema metadata, customizations and record values. Field/section/column/option IDs are generated in the target database, not copied from another application. Incompatible existing field types/columns/options, duplicate names or malformed/missing target models abort the whole statement. Reapplying a successful migration is a no-op.

Local PostgreSQL tests: `node scripts/test-property-legal-fields.mjs`. UI/resolver tests: `npx vitest run src/lib/projects/unitView.test.ts`. Run the repository release checks before shipping. No business project or unit data is imported by this migration.

Forward migration `20261006065635_unit_component_quantities.sql` adds component options/count metadata and the private validation trigger. Test it with `node scripts/test-unit-component-quantities.mjs` and `npx vitest run src/lib/projects/unitComponentCounts.test.ts src/lib/projects/unitView.test.ts`.

Component extension verified locally: five PostgreSQL scenarios covering additive metadata, preservation, normalization, invalid-count refusal, caller-role behavior and private function privileges; ten combined resolver/quantity tests; full session verification with 44 application tests and eight session checks. The actual field components saved quantities to synthetic PostgreSQL in English and Arabic, preserved an uncounted kitchen and rejected a fractional quantity. `scripts/verify-property-fields.sql` verifies the installed foundation, storage-independent legal data/count persistence, role boundaries and validation inside a rolled-back transaction.

Verified locally on 2026-10-06: all six PostgreSQL scenarios, five new level/area tests, the full session verification (39 application tests, eight session checks, app/API/worker typechecks, isolation audits and zero dependency audit findings). The real inventory preview displays `Ground + 1st` on one unit and returns that same one unit under either floor filter; a separate legacy single-floor unit still displays its floor. Actual field components render project registers and unit fields in English and Arabic, retaining leading-zero IDs and slash-separated parcel/title references.

For repeatable UI review: `npx vite --config scripts/property-legal-qa/vite.config.mjs`, then open `http://127.0.0.1:5189/scripts/property-legal-qa/index.html`. The harness uses synthetic local PostgreSQL records, aliases the remote client to the existing local adapter and applies this actual migration. Its form edits are in-memory previews, not production saves. Respect the session's port reservation.

Follow `AGENTS.md` and `docs/session-process.md` for any release: fresh main, explicit release authorization, independent target verification, release lock, live migration-history reconciliation, full checks and post-release verification. No live migration or production deployment is implied by this local implementation.

Live database verification on 2026-10-06: both migrations above applied to independent Alkhoyool target bcarvwvdwybriatohjoz. The connector assigned the recorded versions; local filenames were reconciled without altering SQL, and database history statements matched the reviewed SQL exactly. Actual PostgreSQL transaction verified legal identities/areas/levels, count normalization and invalid-count rejection, authenticated administrator record_save, anonymous denial, private invoker-trigger permissions and successful model-view synchronization. Disposable fixtures were rolled back. Security advisor output matched the baseline with no new findings. Production application deployment is checked separately through the release board.
