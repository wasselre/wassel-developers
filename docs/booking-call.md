# Appointment booking call

`appointment_booking_call` now opens as one page: client details and summary,
Maqsam outreach, inline preferences, then the call outcome. The stepper,
Next/Back controls, and duplicate floating preference editor are hidden for
this task type. Other follow-up types keep their existing stages.

The booking page hides the legacy main-project selector, project/unit information
panel, and call-script button. Geographic preferences offer only North, East,
South and West Riyadh. The choice is preserved inside the existing `location`
preference; city/district/map controls remain under Advanced. Existing detailed
district rules are retained and take precedence in the existing matcher. Other
preference fields are unchanged. All call outcomes use equal-size branded
buttons with a single selected-state treatment.

Project preferences follows client preferences. It automatically requests the
existing deterministic project finder after a 350ms pause in edits, aborts stale
requests, resolves portfolio cards to master projects, and intersects results
with permission-scoped records. It prioritizes projects with available units
matching the existing unit matcher (type, budget, minimum bedrooms and area).
The agent can select a project, then a unit, open either source record, and save
the choice through the existing client-options engine. Suggestions do not write
choices automatically. Unit selection clears when the project changes; sold or
reserved units are not offered. Save failures/queues and previously eliminated
options are surfaced. Completed tasks have read-only selection controls.

Live suggestions depend on the existing authenticated `/api/project-finder`
service and its capability settings. This change does not activate that service
or introduce database objects. Failed suggestion requests show Retry and keep
manual selection available.

The existing Maqsam button is reused. With the current disabled embedded
capability it opens the bound Alkhoyool Maqsam portal in another tab with the
client number. The helper text reflects that behavior. This change does not
activate the embedded dialer, call sync, workers, or AI capabilities.

Preference autosave and the completion-time flush are retained. Failed saves
keep the task open. The existing appointment link requirement, outcome
validation, call evidence, permissions, and return destination are unchanged.

## Local review

Run `npm run dev -- --port 5202 --strictPort` from this session's worktree, then
open `/booking-call-preview.html#/model/followups/00000000-0000-4000-8000-000000000301`.
The development-only preview uses synthetic records, a labeled sample summary,
and saves in browser memory. Reload resets it. No database or credential setup
is needed. The Maqsam link is real; inspecting its target does not place a call.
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
completed-task selection protection, and source links. Mapping tests cover zone
preservation/clearing, advanced districts, master-project resolution, deduplication
and permission-scoped result intersections.

No migrations, push, or deployment are part of this local change.
