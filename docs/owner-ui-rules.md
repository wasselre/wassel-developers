# Owner's UI rules for Wassel apps (owner, 6 Dec 2026)

The owner gave these while comparing Wassel's Property Management with Osool. They apply to every Wassel
screen, new or changed, for everyone who builds or reviews this app. Builders check their work against them
before review; reviewers report a screen that breaks one as a finding, citing the rule number, even when the
job's brief allows it ([reviews and testing](process/reviews-and-testing.md)). They sit beside the
[design standard](design-standard.md); where a rule changes a design-standard number, the owner's decision is
recorded there.

1. **Add in place.** A field that points to a record (person, building, unit…) searches existing records as you
   type; if none match, a small pop-up asks only the required fields, saves, selects the new record and returns to
   the same form with everything kept. Never send the person to another section to add it.
2. **Compact fields.** Label above the box; box about 40 px on computer and 44 px on phone. No oversized fields.
3. **Constant view.** Buttons never appear or disappear by stage. Show every stage and action at once; an action
   that is not possible yet is greyed with the reason.
4. **Buildings first.** Property lists open on buildings; a building opens its units.
5. **Chips only filter.** Pills or chips above a list filter it and nothing else. They never act as tabs that
   show or hide page buttons; page actions stay visible whatever filter is on (permission alone hides them).
6. **One-step create, no forced pipeline.** Creating a record is one task with its picks and details together
   (for a lease: tenant › building › unit › details › ready). An enquiry, request or approval stage may exist as
   optional history, never as a gate before creating; an approver's own create is ready in the same save.
7. **No underlined links or crumbs.** Links and breadcrumbs use colour and weight with a hover background; no
   underline at rest.
8. **Buttons look like buttons.** No plain clickable words; a quiet button still has a visible shape.
9. **Location once.** The breadcrumb and the record name appear once on a record page, never repeated.
10. **Fields side by side, edit in place.** Forms use several columns, not one full-width field per row. Editing
    a record opens its section in place on the same page, never a separate edit page.
11. **Secondary actions in one menu.** Several side-by-side secondary buttons become one actions menu.
12. **One kind of filter.** One filter row per list; never the same filter shown in two mechanisms.
13. **One job, one place.** A job the person does in one go (create a contract, record and verify a payment,
    finish and bill a repair) is done in one flow, not by visiting several pages and pressing several buttons.
    Separate steps remain only where a different person must act (separation of duties).
14. **Back goes where it says.** Back and Close return to the page the person came from, with filters and scroll
    kept, and the label names that page.
15. **Property Management has eight places** (owner approved the map, 6 Dec 2026). They are اليوم · الأملاك · الأشخاص · التأجير والعقود ·
    التحصيل · مالية الأملاك · الصيانة · الإعدادات. New work goes inside one of them, as a change to a screen that
    already exists. A new place, tab or section needs the owner's yes first.
    Each weekly job starts and finishes in its place.
16. **Columns and boxes, no wasted space** (owner approved 7 Dec 2026, after five example pages and 13 pages built
    blind from the written rules). A little information never takes a lot of space. On a computer (1366 × 900)
    the first screen shows what the page is, its key figures and the start of its main list or next step.
    Everything above the content (top bar, section bar, page header) is at most 170 px and content fills at
    least 60% of the first screen. Header on one row (≤ 1 main, ≤ 1 secondary button, the rest in one menu,
    ≤ 3 tags, page views as a compact switch); nothing alone on a row; key figures as boxes, four to a row
    (on list pages the boxes are the filters); record pages in two columns (main ⅔, side ⅓); short cards share a
    row; empty sections are one line; table rows 56–64 px with status in its own column; say each name, number
    and figure once; help behind ⓘ but warnings and blocking reasons visible; approved wizards stay step by step;
    on a phone one column, actions in the bottom bar, top bar one row. Layout only: nothing dropped, no change to
    permissions or data. Full wording and measured checks: the design standard's "Use of space" section (P13,
    [design-standard.md](design-standard.md)).
