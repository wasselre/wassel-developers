# Appointment booking call

`appointment_booking_call` now opens as one page: client details and summary,
phone/WhatsApp outreach, inline preferences, then the call outcome. Since
2026-10-13 every follow-up type uses this same page — there is no stepper, no
Next/Back, no call script and no floating preference editor on any task. A
quality review keeps its review card above the outcome. Only booking calls (and an interested
incoming call) require a project when an appointment or visit is recorded.

Appointment and visit actions move out of the booking-call header into one
fixed circular shortcut. Its popover offers Book an appointment and Record a
visit; the existing forms, context, save logic and appointment link are reused.
It stays above catalogue/unit overlays at either end of the page. Opening a
form dismisses catalogue overlays while preserving confirmed choices and the
preference draft. Escape/outside-click close the menu; completed and
non-editable calls have no shortcut. Booking preferences also hide the profile
switcher and free-text extraction box without deleting stored profiles.
The confirmed task project and units prefill appointment booking, including
choices not yet saved as client options. The summary stays editable if the
agent wants to change it. With no task project, the existing picker is shown.
Recording a visit always starts with a blank project and requires an explicit
choice; it never inherits the task selection. Appointment carry-over resolves
the master project to the model configured by its lookup field: Alkhoyool's live
schema uses Our Projects. Master-project lookups are also supported. Visits
retain their existing Our Projects mapping.

The booking page hides the legacy main-project selector, project/unit information
panel, and call-script button. Geographic preferences offer only North, East,
South and West Riyadh. The choice is preserved inside the existing `location`
preference; city/district/map controls remain under Advanced. Existing detailed
district rules are retained and take precedence in the existing matcher. Other
preferences are unchanged. Bedrooms now use one dropdown; budget uses one maximum
amount. Existing bedroom ranges normalize to their lower (desired minimum)
value, and budgets normalize to their upper limit. Hidden bounds are removed
from the editable draft and autosaved through the existing saver. The matcher
continues to treat bedrooms as a minimum and budget as a ceiling. All call outcomes use equal-size branded
buttons with a single selected-state treatment.

Project preferences follows client preferences. It automatically requests the
existing deterministic project finder after a 350ms pause in edits, aborts stale
requests, resolves portfolio cards to master projects, and intersects results
with permission-scoped records. It prioritizes projects with available units
matching the existing unit matcher (type, budget, minimum bedrooms and area).
The agent opens the existing Projects & Units browser, filters projects by
search, city, district, type, availability and price, opens a project, then
filters its inventory by status, type, floor, bedrooms, price and area. Unit
rows open the existing detail drawer, including available floor plans. The
browser also retains comparison and PDF features. Confirming a project and
one or more units returns to the same call page; cancelling preserves the
previous choice. Selected cards reopen unit details/plans and the full embedded
project detail page. Saving uses the existing client-options engine, with unit
saves serialized to avoid concurrent parent-project version writes.
Suggestions open the same browser with the recommended unit preselected;
they never save choices automatically. Changing project clears its unit selection.
Sold/reserved inventory remains inspectable, but unavailable selections cannot
be saved. Failures/queues and previously eliminated options are surfaced.
Completed tasks allow inspection but disable selection/save controls.

The booking-call browser uses a compact project summary (price and available
units, plus the full-record link) above the filters. Other catalogue callers
retain their full summary. Clicking a unit opens the shared UnitDrawer with
the call's client-option context. Its explicit Save to client options action
saves the unit and parent project through the same engine as Wassel's Finder;
existing options show their saved state, eliminated choices remain blocked,
unavailable inventory cannot be added, and errors/queues are shown in the drawer.
Inspection and saving do not require first confirming the project picker.
The three unit ranges share one compact horizontal row; narrow screens scroll
within that row. Task unit inspection shows saving, status, floor plan and
unit information. It omits commercial administration, files, brochures and
PDF/send actions, and places the plan directly after status. Other unit drawers
keep their existing full view.

The implementation reuses Alkhoyool's existing browser, inventory, project
detail and unit drawer after comparing Wassel's source at local origin/main
`caf0d356`, including ProjectFinderPage, FinderCard and ProjectUnitsModal's
unit-option behavior. That was read-only code inspection, not a live Wassel
UI/data check.

Live suggestions depend on the existing authenticated `/api/project-finder`
service and its capability settings. This change does not activate that service
or introduce database objects. Failed suggestion requests show Retry and keep
manual selection available.

Booking-call outreach offers only WhatsApp and Call, with the client number
shown for reference. Call uses the existing normalized `tel:` helper to open
the device's phone application. WhatsApp retains the existing conversation
popup/composer behavior. Maqsam, copy-number and secondary record actions are
omitted from this card. Other follow-up types retain their existing outreach.
No embedded dialer, call sync, workers or AI capabilities are activated.

Preference autosave and the completion-time flush are retained. Failed saves
keep the task open. The existing appointment link requirement, outcome
validation, call evidence, permissions, and return destination are unchanged.

## Local review

Run `npm run dev -- --port 5202 --strictPort` from this session's worktree, then
open `/booking-call-preview.html#/model/followups/00000000-0000-4000-8000-000000000301`.
The development-only preview uses synthetic records, a labeled sample summary,
and saves in browser memory. Reload resets it. No database or credential setup
is needed. The phone link is real; inspecting its target does not place a call.
Project suggestions use an explicitly synthetic fixture transport; only UI
integration, not live catalogue/matching quality, is verified by this preview.
The toolbar can simulate suggestion and option-save failures.

Browser checks cover Arabic/English, a 390px mobile viewport, preference
autosave, no-answer completion, failure blocking completion, required linked
appointment validation, appointment popup, completed-task read-only controls,
and confirmation-call stage navigation. No live call was placed.
Revision checks also cover four-area options, detailed location under Advanced,
equal outcome styling, draft-driven North/East suggestions, rapid area changes,
no fully matching unit, manual selection, project-change unit reset, sold-unit
exclusion, saving both client options, save failure, reopening saved selections,
completed-task selection protection, and source links. The latest revision also
checks single bedrooms/budget, project district filtering, unit floor/search
filtering, rendered synthetic floor plan, multi-unit selection/save, selected
detail reopening, unavailable-unit save protection, and mobile browsing.
Floating-action checks cover top/bottom scroll positions, catalogue/unit
overlays, both existing forms, Escape/outside dismissal and a 390px viewport.
Direct unit inspection/save before confirming the picker adds both options;
duplicate saved state, simulated save failure, unavailable and completed-call
controls were checked. A fresh reload showed no React runtime errors; the
earlier full-drawer preview logged document-library configuration errors when
unit files mounted. The task view now omits that panel. No live document library
was accessed. The compact ranges were checked at desktop and 390px widths,
including keyboard filtering and contained horizontal scrolling. The simplified
unit view renders its plan and preserves direct unit/project saving.
Native outreach checks verify the normalized phone link, exactly two outreach
actions, WhatsApp composer opening, and a 390px layout without page overflow.
The phone-app handoff has not been exercised on physical iOS/Android devices;
no live call or message was sent during preview verification.
Appointment carry-over checks cover no selection (save disabled), unsaved
confirmed project/unit choices, saved appointment schema-correct project/unit/source
references, both sample projects and mobile display. A visit still starts blank,
cannot save until chosen, and stores its independently selected portfolio id.
Synthetic appointment/visit records are shown in the preview footer for review.
Mapping tests cover zone
preservation/clearing, advanced districts, master-project resolution, deduplication
and permission-scoped result intersections.

No migrations, push, or deployment are part of this local change.

## Rebooking from the calls after an appointment (2026-10-19)

Owner decision. On a missed-appointment call («استعادة موعد فائت»), a confirmation call and an after-visit call, the task page shows the appointment and what to do with it (`AppointmentStepCard`):

- **Missed appointment:** «موعد جديد» selects «تمت إعادة الجدولة» and opens «موعد الزيارة الجديد». Saving moves this appointment to the new time (status `rescheduled`) and recreates its reminders. «زار المشروع — سجّل الزيارة» opens the visit form; the visit completes the appointment and creates the after-visit call.
- **Confirmation call:** «تغيير الموعد» does the same move.
- **After-visit call:** «حجز زيارة أخرى» books a new appointment. Migration `20261019100000` adds «تم حجز موعد» to this call's results (requires `appointment_created`), so the booking completes the call.
- **The corner «حجز موعد»** on a missed-appointment or confirmation call moves the task's appointment instead of creating a second one.

Recorded «لا يزال مهتمًا» with a day in the notes left the old appointment missed and created a booking call (Faisal, 18 Oct). Booking a second appointment from these calls left stray no-shows.

## A visit for a new customer (2026-10-20)

Owner decision. Tools → «تسجيل زيارة» has «عميل موجود» (search, as before) and «عميل جديد»: name and mobile number. On save:

- If the number already belongs to a client the rep can see, the visit is recorded on that client (the form says so before saving).
- Otherwise the client is created first through the normal client save (`creation_source` / `client_sources` `walk_in_visit`, `initial_action` none, `main_project_id` the visited project), then the visit. Ownership is assigned automatically, as for any new client (a rep cannot set it). The visit moves the client to «زار المشروع» and creates the after-visit call; there is no first booking call.
- If the client was created but the visit failed, saving again reuses that client.

Checked on production in a rolled-back transaction as a sales rep: the client was created at «زار المشروع», with one after-visit call.
