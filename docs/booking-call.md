# Appointment booking call

`appointment_booking_call` now opens as one page: client details and summary,
Maqsam outreach, inline preferences, then the call outcome. The stepper,
Next/Back controls, and duplicate floating preference editor are hidden for
this task type. Other follow-up types keep their existing stages.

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

Browser checks cover Arabic/English, a 390px mobile viewport, preference
autosave, no-answer completion, failure blocking completion, required linked
appointment validation, appointment popup, completed-task read-only controls,
and confirmation-call stage navigation. No live call was placed.

No migrations, push, or deployment are part of this local change.
