# Ejar details forms and record papers

Status: **built on branch `claude/ejar-forms-6bbfef18`, on top of the Ejar connector branch.** Not pushed. Migration `20261124100000_pm_record_papers.sql` is **not applied anywhere**. Nothing is sent to Ejar.

Items 6 and 7 of the property management plan (A10 and A14 in the Ejar integration plan).

## Ejar details (A10)

`EjarDetailsTask` (`src/pages/PropertyManagement/EjarDetailsTask.tsx`) is one task page for a building, a unit or a person. It takes only the record kind and id, so Ejar's readiness list can open it for the item it names.

| Opened from | Record |
|---|---|
| Properties, filtered by a building → «بيانات إيجار للمبنى» on the building line | Building |
| A unit's record → card «بيانات إيجار» (the unit, and its building) | Unit, building |
| A person's record → card «بيانات إيجار» | Person |

What it edits, through the connector's functions (`app_pm_ejar_details`, `app_pm_ejar_details_save`, `app_pm_ejar_iban_action`):

- **Building:** National Address (building number 4 digits, postal code 5, additional number 4, street), property number (4 digits), Ejar region, city and district numbers, property type and use, title deed (type, number, Hijri issue date, place).
- **Unit:** Ejar unit type (41 types), use, rooms.
- **Person:** date of birth with its calendar (Hijri or Gregorian), or the CR registration date for an organisation; IBANs with the account holder's name.

**Who:** editing uses the key that already edits the record: `pm.properties.manage` for buildings and units, `pm.parties.manage` for people. Without `pm.parties.identity` the date of birth is hidden (the page says whether one is recorded), IBANs show only their last 4 digits, and «Add the IBAN» stays visible but disabled with its reason. Everyone who sees the record can read the page; without the edit key it is read only and has no save button.

**Checks before saving:** the connector's validators (`src/lib/ejar/validators.ts`): a National Address is sent whole or not at all, unit types that need rooms refuse a save without them, IBANs are `SA` + 22 digits with a holder's name. The page also checks Ejar's ids (whole numbers above zero) and the date formats. Arabic digits are made Latin. A save sends only the fields that changed, with the version read, so someone else's change is refused (`stale_version`), never overwritten. The database checks everything again.

The checks and saves are in `EjarDetailsLogic.ts`; the words (Ejar's values in Arabic and English) in `EjarDetailsWords.ts`. Those words are ours, not Ejar's published labels.

## Papers on a unit, a lease or a person (A14)

`app_pm_files` already held attachments for units, leases and people, and units and leases had a `file_link` action. People had none, and nothing marked which paper is the deed or the proxy document. Migration `20261124100000_pm_record_papers.sql` adds two functions and changes no table or existing function:

- `app_pm_record_paper_link({entity, entity_id, file_id, role})` attaches a file the person uploaded to a unit, lease or person. `role` is `title_deed` on a unit or `proxy_document` (وكالة) on a person, kept in `app_pm_files.item_key` so the Ejar journey (A5) can find them. It needs the key that edits that row (`pm.properties.manage`, `pm.leasing.manage`, `pm.parties.manage`), the same as the existing `file_link` actions, so **no new permission**. The row must be one the person sees, and the existing guard still refuses a file they did not upload.
- `app_pm_record_papers(entity, id)` lists a row's papers for whoever sees that row.

**Who sees a paper does not change:** a file on a property row opens to whoever sees that row (`pm_entity_visible`, [files-access.md](files-access.md)), and Papers lists it by the same rule. The attach sheet says so before attaching.

Screens (`EjarDetailsPapers.tsx`): a «الأوراق» card with «إرفاق ورقة» on the unit record and the person record, and «إرفاق ورقة» as the main button on Papers, which attaches to any unit, lease or person the person edits.

## Checked

- `node scripts/test-pm-record-papers-database.mjs`: 12 local database checks (who may attach, roles, someone else's file refused, archived person, who may list).
- Unit and render tests: `EjarDetailsLogic.test.ts`, `EjarDetailsTask.test.tsx`, `EjarDetailsPapers.test.tsx`.
- The local preview (`/property-management-preview.html`, `&identity=0`, `&manage=0`, `&ejardetails=fail`) at 1366 × 900 and 390 × 844, Arabic and English: saved, refused, read-only, failed and masked states; no sideways scroll.

## Not done, and open points for the owner

- **Facilities and amenities** are shown as a count only. Ejar has not published the list of their keys, so no form edits them yet.
- **Dates are typed** (year-month-day) with the full date shown under the box. The shared date picker moves one month at a time and has no Hijri entry, which does not suit a date of birth or a deed's Hijri date. This is an exception to P2.2 that needs the owner's OK.
- **A proxy document on a person** opens to everyone who sees that person (`pm.parties.view`), as any file on a person does today, not only to holders of `pm.parties.identity`. The owner may want it narrower.
- **The lease record** (`LeaseRecord.tsx`, owned by the Ejar connector session) has no attach button yet: lease papers are attached from Papers. Its owner can add `<RecordPapers entity="lease" id={id} />` to its «الملفات المسجلة» card.
- **Readiness items** do not open these forms yet: `EjarConnector.tsx` belongs to the Ejar connector session; it can open `EjarDetailsTask` with the item's `entity` and `entity_id`.
- The independent UI, workflow and release reviews (FEATURE-REVIEW) and a check on a deployed target.
