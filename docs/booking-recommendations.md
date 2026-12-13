# Booking call recommendations

The task's suggestions run in pure code over the view-scoped, RLS-loaded project
and unit inventory. They do not call `/api/project-finder`, parse free text, use
an LLM, or activate an integration. Changes to the preference draft and inventory
recompute immediately, independently of client autosave.

An offered unit must be available and fully satisfy the shared unit matcher:
budget bounds (including the maximum ceiling), minimum bedrooms, unit type and
area. Requested unknown facts fail closed. Sold, reserved, blocked and held units
are excluded. Requested maximum age and mandatory amenities also fail closed;
general project amenities are not treated as proof of an individual unit's features.
Optional amenities affect ordering and missing ones are disclosed.

Geography uses saved city/district identities. Detailed include districts/shapes
combine with OR and take precedence over the simple cardinal Riyadh area;
exclusions subtract. Drawn areas require a project coordinate, never a district
centroid standing in for the project pin. Named areas honor the independent
database's curated `geo_zone_overrides`, read under the caller's existing RLS,
then the existing `inZone` geometric fallback over the city's district centroids.
Unknown location/anchor geometry is explicitly marked for confirmation and
ranked after confirmed matches. Known mismatches are excluded. No public/source
company geography or records are copied.

Each card opens the existing project/unit browser with the suggested unit
selected. The opened project lists the free units that suit the client first
(the same test, `bookingUnitFits`), each tagged «تناسب العميل», then the other units,
then the payment plans. A client with no wish about the unit itself gets a plain list
and one line saying why. The agent can inspect its plan/details and save it to client options.
Saved unit choices restore when the deferred inventory arrives after startup;
an explicit choice made in the task is preserved during later store updates.
The development preview exercises this same matching code, with synthetic
district coordinates; it no longer fabricates API responses or match scores.

Production QA also found that the invoker `unified_records` view could not call
its immutable `try_jsonb(text)` parser. The small record-read migration restores
only authenticated EXECUTE on that existing pure function. It remains SECURITY
INVOKER; anonymous execution, table RLS and disabled application capabilities
are unchanged. `scripts/verify-booking-record-read.sql` verifies successful
parsing and approved record reads, malformed input handling, anonymous parser
denial, and denial of record reads for an unapproved identity in a rolled-back
transaction.
