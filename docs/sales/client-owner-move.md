# Moving a client to another employee

Owner decision, 13 Dec 2026 (Sales review point 1). Client's page → Tools → "Change owner" (تغيير المسؤول). Code: `src/pages/Sales/ownerMove/`, `src/lib/appSales/ownerMove.ts`. Migration `20261216120000`.

**Who:** anyone whose role has `clients.reassign`, for the clients they may see. The new employee must be an active Sales member who takes follow-ups. No new permission.

## What moves, all or nothing

| Moves | Stays |
| --- | --- |
| The client | Finished calls, visits and sales |
| Open tasks the old employee has, or their cover does for them. They keep their time and say who had them (`moved_from_rep`, `owner_moved_at`) | Open tasks somebody else has by the duty rule |
| Coming appointments, running message series, messages not sent yet | Past and cancelled appointments |
| Replies still waiting. On a shared line only if the new employee may hold it now | A shared line's reply the new employee may not hold |
| Open deals with their unfinished financing and transfer; a sold deal not handed over; a cancelled deal whose money is not settled | Printed reservations: they keep the name they were made with |

The new employee gets one notice. If the client's employee or a deal changed after the window opened, or somebody is saving the client at that second, nothing moves and the manager is asked to look again.

## Who it counts for

A reservation has three fields, written only by a move or a correction: `request_credit`, `reservation_credit`, `sale_credit`. An empty one means the deal's employee (`sales_rep`). Read them through `app_private.deal_credit(deal, 'requested' | 'confirmed' | 'sold')` in the database and `dealRep` in the sales report.

- What already happened keeps its name: new leads, qualified clients, booked appointments, requests, confirmed reservations, sales. The board reads the log `app_sales_owner_moves` for the first three (`held_by_at`).
- For each open deal the manager chooses who the coming sale counts for: the new employee, unless they choose the one before. The last move decides.
- `app_sales_deal_credit_save` corrects that choice until the deal is sold. It has no screen yet.

## WhatsApp

The client's own employee answers on every line, also on another employee's own number. Only a client without an owner goes by the line. The summary warns when the client also writes to the old employee's number, because their messages still reach that phone.

## Tests

- `node scripts/test-client-owner-move-database.mjs`: every migration, embedded PostgreSQL.
- `OWNER_MOVE_POSTGRES=… node scripts/test-client-owner-move-two-connections.mjs`: two people at the same moment, on an empty Postgres of your own. `FULL=12000` adds the time in a full company.
- `node scripts/product/rendered/changeowner.mjs`: the window in the client's page.

"Transfer their clients" (many clients of one employee) has its functions here and no screen yet.
