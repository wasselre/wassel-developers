# Register call result («تسجيل نتيجة المكالمة»)

Owner decision, 2026-10-13. Every incoming Maqsam call leaves work in the app, and the
person who handles it says who called before anything else happens.

## What a call creates

Migration `20261013120000_call_result_task.sql`, in `app_private.capture_call`:

| Call | Work |
| --- | --- |
| Answered, the caller is a client with an open task | The call lands on that task (`client_called_call_id`, `client_called_at`, `client_called_by`). Its result is recorded there. |
| Answered, otherwise | A `register_call_result` task for whoever answered (`answered_inbound`). A number that is not a client gets **no client profile** and no initial booking call: the task holds `caller_phone`. |
| Missed, the caller is a client | Unchanged: «معاودة اتصال فائت» (`missed_call_callback`). |
| Missed, the caller is not a client | A `register_call_result` task timed and routed by the missed-call service rule (`missed_call_id`, `callback_due_at`, `service_rule`). |

A second call from the same number joins the open task (`call_log_ids`, `call_count`).
Calls captured before the migration keep the tasks they already made.

## Who called

`public.app_call_result_save(p_task, p_action, p_payload)`. Only someone who can see the task
can save it; a recorded result is final.

| Action | Payload | Effect |
| --- | --- | --- |
| `not_client` | `caller_kind` supplier, contractor or other; `caller_name?`, `note?` | The number is kept in `app_phone_directory`; the task closes (`caller_supplier`, `caller_contractor`, `caller_other`). The next call from that number comes with its kind and name filled in. |
| | | If the number still has a client profile that only a call made (the capture before 2026-10-13: `creation_source` inbound_call or missed_call), it is retired (`retired_reason` caller_<kind>) and its open tasks are cancelled; later calls from the number ignore it. A profile a person created is never retired: the save is refused. (20261013180000) |
| `maintenance` | `project_id`, `unit_id` (the unit must be in the project) | The client profile is created if needed (`creation_source` inbound_call), the unit is kept on it (`owned_project_id`, `owned_unit_id`, `owned_unit_ids`), and the task closes as `maintenance_owner`: the client becomes «مغلق ناجح» / «تم الإفراغ» and every open task closes. No follow-up. |
| `interested` | `caller_name?`, `project_id?` | The client profile is created if needed (a retired one for the number is reused and reactivated) and the task stays open with it (`call_kind` interested). Its result is then recorded like a first booking call: interested, appointment booked, contact later, not interested, wants rent, with the usual next action. |
| `linked_person` | `client_id`, `caller_name?`, `note?` | The caller is a person linked to a client (`app_client_people`, migration 20261216125000), without a profile of their own. The task closes as `caller_other` and keeps `linked_client_id` and `linked_person_id`. No client is made, and the call stays without a client, because the WhatsApp assistant reads a client's calls. |
| `unreached` | `retry_at?` | A missed call called back with no answer: try again at `retry_at`, or close as `caller_unreached`. |

The classifications are **system outcomes** of the catalog type: the engine records them; no
outcome button offers them. The guard allows a `register_call_result` task with no client, and
only the engine may complete one that has none.

## The call, at the top of the task

`public.app_task_calls(p_task)` returns the calls a task is about (`call_log_ids`, `call_log_id`,
`answered_call_id`, `missed_call_id`, `client_called_call_id`): time, direction, status, duration,
who answered, summary and transcript (from the Maqsam import), and the recording file. It checks
the task's own access, so a number that is not a client still shows its call.

The recording plays from the private `call-recordings` bucket, signed under the viewer's access.
Besides managers and administrators (20261011235000), whoever can see the task a captured call
made, or landed on, may now read that call's recording (`call_recording_visible`, policies
`app_call_task_recordings_read` on `files` and `storage.objects`). Nothing else in the bucket opens.

## Screens

- My Work: «المكالمات» at the top — a client who called about a task, then calls to register,
  then missed calls (including older first calls made from a missed call). The lane that held
  every call task is now «مهام الاتصال».
- The task page opens with the call: time, duration, who answered, «تشغيل التسجيل», the summary and
  «نص المكالمة». It then asks «من المتصل؟» (عميل / مورد / مقاول / أخرى), then for a client «صيانة» or
  «مهتم بالشراء». A missed call offers «لم يرد» (retry time, or close).

## Checks

`node scripts/test-call-result-database.mjs` (PGlite, synthetic), `src/pages/Sales/lib/myWork.test.ts`,
and the synthetic preview `sales-preview.html` (tasks 321–323).
