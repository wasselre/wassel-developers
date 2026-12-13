# Correct outcome («تصحيح النتيجة»)

Owner, 13 Dec 2026 (Sales review, point 9 B). Migration `20261216100000_correct_outcome.sql`.

An employee closed a follow-up with the wrong outcome. They choose the right one, see what will change, and confirm.

## Who

| When | What happens |
|---|---|
| The day the outcome was recorded (the workspace's time, Riyadh) | The employee corrects alone |
| A later day | A request; nothing changes until somebody with `outcomes.approve` (the manager role) approves |
| A reservation, payment, financing, title transfer or sale was added or changed after it | Always a request, also the same day |
| The outcome is about a deal: sale completed, payment received, the switch to cash | Not corrected here; it is corrected on the deal (`outcome_about_deal`, the one list) |

Anybody who may see the client and the follow-up may correct it, and so may whoever recorded it. Whoever has "Approve late
corrections" (`outcomes.approve`) corrects directly, also late and also their own outcomes, without a second person. Who
made a correction and who approved it is kept.

## What goes back

- The stage, status, milestones and loss reason, each one only if nothing has changed it since.
- A visit, appointment or deal recorded since lifts the stage to what it proves.
- Work the wrong outcome made and that still waits is cancelled.
- Work it cancelled comes back: tasks, series, reminders, held messages. A task whose time has passed needs a new time. A
  held message whose time has passed stays cancelled, so nothing goes out late.
- An appointment it cancelled, moved or confirmed goes back if nobody has touched it since and its time is ahead. If its
  unit was sold, or its employee has another appointment within the hour, the employee chooses.
- A task comes back to the person who had it. If the client has moved, or that person is gone: to the client's owner today.
  A first call from a person's own WhatsApp line goes to whoever has the open reply.

Never undone: a reservation or anything after it, a visit, an appointment booked since or by the outcome itself, a sent
message, and the old outcome, which stays in the log with who corrected it and when.

If the client has a later outcome, only the stage, the loss reason and the history are put right. One exception: if the
client is active again and has nothing open, what the wrong outcome cancelled comes back, so nobody is left without a next
step.

## How

- **The picture.** Two triggers on a closing follow-up, one before and one after all effects, write what the outcome changed
  to `app_sales_outcome_pictures`. It holds ids and sales fields only: no name, phone or note. Nobody can read the table;
  only the functions do. If a picture fails, the outcome is saved and `outcome_picture_failed` is in `system_alerts`.
- **Older outcomes** have no picture. `outcome_picture` rebuilds it from `app_sales_events` (the exact moment) and
  `app_record_history` (the values before). The employee confirms the stage.
- **The preview** makes the real correction and rolls it back in the same call.
- **The right outcome** is a new closed follow-up. It keeps the old one's time and employee and goes through `sales_effects`
  like any other. While things are put back, `alk.sales_undo` keeps `sales_effects` quiet.
- **Marks.** Old follow-up: `result_corrected_by`, `_to`, `_at`, `_by_user`, `result_correction_kind` (`mistake` or
  `callback`). New one: `corrects_followup_id`, `correction_kind`, `corrected_by_user`, `correction_approved_by`. A
  correction is one piece of work: reports count the first outcome, and `correction_kind = 'mistake'` is left out of
  finished tasks (home page, dashboards, sales report). It has no due time and no place in the day's allocation, so the
  on-time share, the key numbers and the workload don't move.

The call-back tool (docs/callback-correction.md) uses the same undo. It is free for "No answer" and "No reply"; for any
other outcome it follows the rules above.

## Functions

`app_outcome_open`, `app_outcome_preview`, `app_outcome_correct`, `app_outcome_decide`, `app_outcome_requests`.

## Tests

- `node scripts/test-correct-outcome-database.mjs`: every outcome to every other one, then each rule. `ONLY=` and `TYPE=`
  run a part.
- `CORRECT_OUTCOME_POSTGRES=… node scripts/test-correct-outcome-two-people.mjs`: two people at once; `CLIENTS=12000` measures.
