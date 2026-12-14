# Retiring a client: the reason and the day they return («تقاعد»)

Owner, 13 Dec 2026 (Sales review, point 6). Migration `20261216180000_client_retire_reason.sql`.

Whoever retires a client says why, in their own words, and may name the day the client returns ("Return to them on",
تاريخ الرجوع). It is the same from the client's page, the full form and the delete warning.

## On the client's record

| Field | What |
|---|---|
| `is_retired`, `retired_at`, `retired_reason` | As before. `retired_reason` is a code: `manual`, or `caller_…` when a call result retired a profile only a call had made |
| `retired_note` | The reason in words, 1 to 500 letters |
| `retired_return_on` | The day (`YYYY-MM-DD`), after today in the workspace's time (Riyadh) |
| `retired_by` | Who did it; the database writes it |

A trigger (`client_retire_fields`) checks the last three and keeps them: while the client is retired no other save changes
them, and once the client is active again they are gone from the record. The change history keeps them, and
`app_client_retirements` reads it: every retirement with its reason, person, day, and how the client came back.

A reason is not demanded by the database, only checked: a browser still open on the version before this one sends none and
still retires, and the system's own retiring asks nobody. Clients retired before this keep what they have and have no day.

## The day comes

`client_return_tick`, a step of the minute clock (`app_ops_tick`, `client_returns` in its result), brings back each client
whose day is today or has passed, from 9:00 in the workspace's time:

- The client is active again (`reactivation_source` `return_date`); stage and status stay.
- One follow-up: the call after a visit if they ever visited, otherwise the call to book one. It is due when its person next
  works, and carries the reason (`client_return_note`, `client_return_by`).
- It goes to the client's owner on that day. If the owner can't take it (left, or no longer in Sales): to a manager; the
  client's owner stays. A client without an owner is given out as any other.
- No second one if the client called meanwhile and a follow-up is open.
- The client gets no message. What retiring cancelled stays cancelled. The booked visit stayed all along, and its reminder goes
  out if the visit is still ahead (20261213120000). For a visit on the day of return that is after 9:00, which is why nobody
  returns at midnight.

A client somebody is working on is left for the next minute, so the step never makes a person wait and one client stops nobody
else; one that failed is tried last. The step stops after a third of a second, because every save in Sales waits for the
clock's round; when many return on one day, the rest come in the next minutes. A client that fails is in `system_alerts`
once (`client_return_failed`) and tried again. A clock that stood still for days brings each client back once.

If the client writes first, or a call brings them back (a missed call, or its result recorded), they come back as before this,
and the day is gone with the rest. A call that leaves them retired leaves the day too, so they are never forgotten.

The day also shows beside "Retired" in the clients list.

## Tests

- `node scripts/test-client-retire-database.mjs`: each rule above.
- `SALES_CLOCK_POSTGRES=… node scripts/test-sales-clock-database.mjs`: a busy client, two clocks at once, and the client's
  message at the same moment as the clock, and 200 clients on one day (`CLIENTS=12000` for a company of that size).
