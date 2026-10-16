# Database region pins

The Supabase database `bcarvwvdwybriatohjoz` is in Sydney (`ap-southeast-2`). Users
are in Saudi Arabia, about 400 ms from Sydney. Server code that queries the database
several times per request runs next to it, so a user pays one long hop instead of one
per query.

| Server code | Pinned by | Unpinned it runs |
| --- | --- | --- |
| Vercel Node functions | `vercel.json` `regions: ["syd1"]` | (always pinned) |
| Vercel edge routes enabled by `apiPathEnabled` | `regions: ['syd1']` in each route's `config` | the edge region nearest the caller (`bom1`, Mumbai, for Saudi users); `vercel.json` `regions` does not apply to edge functions |
| Edge Function `maqsam-incoming-alerts`, called from the browser | `config/maqsam-voice.json` `functionRegion`, sent as `?forceFunctionRegion=` | the Supabase region nearest the caller (`ap-south-1`, Mumbai) |

The browser uses the documented `forceFunctionRegion` query parameter, not the
`x-region` header: the function's CORS allow-list is `authorization, content-type`,
so the header would fail the preflight. The routing middleware also runs at the edge,
but it makes no database calls.

`api/_lib/__tests__/databaseRegion.test.ts` keeps these together: every edge route
that `apiPathEnabled` allows must pin the `vercel.json` region, and `functionRegion`
must be the Supabase region beside it. Disabled edge routes (`api/haberchat/chats.ts`,
`api/haberchat/chats/[wid]/messages.ts`, `api/haberchat/devices.ts`,
`api/client-summary.ts`, `api/webhook/maqsam-call.ts`) are not pinned; enabling one
fails the test until it is.

## If the database moves

Change `vercel.json` `regions`, the `regions` of every pinned edge route, and
`functionRegion` together (for Frankfurt: `fra1` and `eu-central-1`). Add the pair to
the test's `supabaseRegionBeside` if it is missing. Check where routes run with the
`x-vercel-id` header (`<entry>::<function region>::<id>`) and the Edge Function with
`x-sb-edge-region`.

Not pinned here: the WAHA gateway (`alkhoyool-34-18-30-200.sslip.io`, about 50 ms
from Saudi Arabia), the Fly workers (`sin`), and Maqsam's own webhook calls to
`maqsam-incoming-alerts`, which run in the region nearest Maqsam.

## Measurements, 2026-10-16

Warm requests from the owner's PC in Saudi Arabia, medians of 20. Probes send no
credentials and are rejected before any data access. A probe with a bogus token makes
exactly one Auth round trip; one with no token (or an unknown action) makes none.

| Probe | Mumbai (today) | Sydney |
| --- | --- | --- |
| Vercel, no database call | 108 ms (edge, `bom1`) | 353 ms (Node, `syd1`) |
| Vercel, one Auth call | 840 ms (edge, `bom1`) | 389 ms (Node, `syd1`) |
| Edge Function, no database call | 288 ms (`ap-south-1`) | 469–526 ms (`ap-southeast-2`) |
| Edge Function, one Auth call | 691 ms (`ap-south-1`) | 521–556 ms (`ap-southeast-2`) |

One database call costs about 730 ms from the Vercel edge in Mumbai and about 36 ms
from `syd1`; about 400 ms from the Mumbai Edge Function and about 50 ms in Sydney.
The fixed cost of reaching Sydney is about 245 ms (Vercel) and 200 ms (Supabase).

Real traffic before the change, server time only:

- Media bubble, `GET /api/haberchat/files/:id` (`activity_log.duration_ms`, 13–15 Oct):
  p50 3,451 ms, p90 4,947 ms, n=33 (`wf_` WAHA media). It makes 6 sequential Supabase
  calls, then downloads the file from WAHA.
- `voice-status` (`function_edge_logs.execution_time_ms`, 15 Oct, all in `ap-south-1`):
  p50 3,156 ms, p90 3,683 ms, n=47. It makes 3 sequential Supabase calls, then lists
  Maqsam agents.

After the pins, each of those Supabase calls drops from roughly 0.4–0.7 s to well
under 0.1 s. The WAHA download and the Maqsam lookup get somewhat slower from Sydney,
and the fixed cost above is added once.

Re-measure with the same sources:

```sql
-- Media bubbles (Supabase SQL)
select count(*), percentile_cont(0.5) within group (order by duration_ms) as p50_ms,
       percentile_cont(0.9) within group (order by duration_ms) as p90_ms
from activity_log
where category = 'api' and details->>'path' like '/api/haberchat/files/%'
  and (details->>'http_status')::int = 200 and created_at > now() - interval '1 day';
```

For `voice-status`, query the `function_edge_logs` source for
`/functions/v1/maqsam-incoming-alerts` POSTs with `request.headers.content_length` 25
and status 200, grouped by `response.headers.x_sb_edge_region`.
