# Database region pins

The Supabase database `bcarvwvdwybriatohjoz` is in Sydney (`ap-southeast-2`). Users
are in Saudi Arabia, about 400 ms from Sydney. Server code that queries the database
several times per request runs next to it, so a user pays one long hop instead of one
per query.

| Server code | Pinned by | Unpinned it runs |
| --- | --- | --- |
| Vercel Node functions | `vercel.json` `regions: ["syd1"]` | (always pinned) |
| Vercel edge routes enabled by `apiPathEnabled` | `regions: ['syd1']` in each route's `config` | the edge region nearest the caller (`bom1`, Mumbai, for Saudi users); `vercel.json` `regions` does not apply to edge functions |
| Exception: media bubbles, `api/haberchat/files/[id].ts` | `regions: ['bom1']`, beside the users and the WAHA gateway (Doha) | see [Media bubbles](#media-bubbles-run-beside-the-user) |
| Edge Function `maqsam-incoming-alerts`, called from the browser | `config/maqsam-voice.json` `functionRegion`, sent as `?forceFunctionRegion=` | the Supabase region nearest the caller (`ap-south-1`, Mumbai) |

The browser uses the documented `forceFunctionRegion` query parameter, not the
`x-region` header: the function's CORS allow-list is `authorization, content-type`,
so the header would fail the preflight. The routing middleware also runs at the edge,
but it makes no database calls.

`api/_lib/__tests__/databaseRegion.test.ts` keeps these together: every edge route
that `apiPathEnabled` allows must pin the `vercel.json` region, or the region its entry
in the test's `awayFromDatabase` list gives with a reason, and `functionRegion`
must be the Supabase region beside it. Disabled edge routes (`api/haberchat/chats.ts`,
`api/haberchat/chats/[wid]/messages.ts`, `api/haberchat/devices.ts`,
`api/client-summary.ts`, `api/webhook/maqsam-call.ts`) are not pinned; enabling one
fails the test until it is.

## If the database moves

Change `vercel.json` `regions`, the `regions` of every pinned edge route, and
`functionRegion` together (for Frankfurt: `fra1` and `eu-central-1`). Add the pair to
the test's `supabaseRegionBeside` if it is missing. Check where routes run with the
`x-vercel-id` header (`<entry>::<function region>::<id>`) and the Edge Function with
`x-sb-edge-region`. Do not use the `region` of a Vercel runtime log line: it is the
entry region (`bom1` for Saudi traffic and the WAHA gateway), not where the function
ran, and `runtime` reads `nodejs24.x` for these edge routes too. On 2026-10-18 the
logs for `POST /api/webhook/waha` and the Node route `send-project` both said
`region=bom1`, while both answer as `x-vercel-id: bom1::syd1::…`. The media route stays beside the users and the WAHA gateway; move
it only if they move, and re-measure it as below.

Not pinned here: the WAHA gateway (`alkhoyool-34-18-30-200.sslip.io`, GCP
`me-central1-a` in Doha, about 50 ms from Saudi Arabia), the Fly workers (`sin`), and Maqsam's own webhook calls to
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

## After the release (c34b846, 16 Oct)

All seven pinned routes answer as `x-vercel-id: bom1::syd1::…`. Measured the same day:

| | Mumbai (before) | Sydney (after) |
| --- | --- | --- |
| Edge route, one Auth call (probe above) | 840 ms | 398 ms |
| `voice-status`, owner's Chrome, signed in, 6 alternating calls each | 3,166 ms median | 1,595 ms median |
| `voice-status`, server time for those calls | p50 3,048 ms | p50 1,698 ms |
| Media bubble, server time | p50 3,451 ms (real traffic above) | about 1.4 s (10 loads of two images) |
| Media bubble, owner's Chrome, end to end | not measured | 2.57 s (118 KB), 3.12 s (270 KB) |

The phone status call takes half the time. Media bubbles gained less: the server time
fell by about 2 s, but WAHA-hosted bytes now travel from the WAHA gateway to Sydney
and back to the user. Carrying 118–270 KB back from Sydney costs 1.2–1.7 s of the
end-to-end time. Repeat views come from the browser cache (`max-age=86400`).
`activity_log` keeps only some edge requests: `withAuth` logs without awaiting, and
the Mumbai runtime dropped most inserts. The before sample (n=33) may lean towards
slow loads.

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

## Media bubbles run beside the user

Measured 16 Oct around 12:15 UTC in the owner's signed-in Chrome in Saudi Arabia:
`fetch` with `cache: 'no-store'`, timed until `blob()` finished; the same two `wf_`
JPEGs as above, alternating, 6 loads each, then two PDFs; all on line
`alkhoyool_rep_554435451`. Every `wf_` message (72 of 72) also has a copy in the
Storage mirror. Document bubbles download as soon as a conversation opens, like images.

Before, route in `syd1` (`x-vercel-id: bom1::syd1::…`):

| File | End to end, median | Until headers | Body |
| --- | --- | --- | --- |
| JPEG 118 KB | 2,244 ms | 1,472 ms | 776 ms |
| JPEG 270 KB | 2,877 ms | 1,758 ms | 1,064 ms |
| PDF 410 KB, 2 loads | 3,098 ms (first load 4,713) | 1,741 ms | 1,358 ms |
| PDF 5.2 MB, 1 load | 6,629 ms | 2,998 ms | 3,631 ms |

The options:

- **Signed Storage URL**, the browser downloading from Supabase Storage: no faster
  for a first view. With a fresh token each time the download alone took
  2,073–2,229 ms for 118 KB and 874–2,666 ms for 270 KB (8 loads). Cloudflare caches
  per token: the same URL again took 185 ms, a new token for the same file did not.
- **Storage mirror first, still in `syd1`:** removes the gateway leg, which grows with
  the file (headers 286 ms later for 270 KB than for 118 KB), but the body alone
  takes 0.8–1.1 s on its way back from Sydney. Floor about 1.2–1.5 s.
- **Beside the user (chosen):** `bom1` is about 108 ms from the owner's PC and close
  to the gateway in Doha, but each database call from there costs about 730 ms. So
  the route makes every database read in one parallel round: the token
  (`auth.getUser`), the line registry, the message carrying the file, the `chats`
  model and the conversation's chat record. The gateway download starts at the
  same time. The bytes go out only after every check passes; a refused request drops
  them.

The browser names the conversation in an `X-Chat-Wid` header, which stays out of URLs
and request logs. It only chooses which chat record is read in the first round:
access still needs a visible message carrying the file, in a visible conversation.
Without the header, or with a wrong one, the message's conversations take a second
round. The cache-through mirror copy now asks the bucket first instead of sending
the bytes to Sydney on every view.

### After the release (a4b26df, 16 Oct)

Measured around 13:05 UTC the same way, with the `X-Chat-Wid` header the app now
sends. Every response was `x-vercel-id: bom1::bom1::…`. The JPEGs had two rounds of
6 loads each; the medians below are over all 12.

| File | Before | After, median | Until headers | Body |
| --- | --- | --- | --- | --- |
| JPEG 118 KB | 2,244 ms | 1,210 ms (range 564–2,119) | 1,007 ms | 184 ms |
| JPEG 270 KB | 2,877 ms | 1,339 ms (range 716–1,962) | 983 ms | 345 ms |
| PDF 410 KB, 2 loads | 3,098 ms (first load 4,713) | 1,381 ms (first load 2,404) | 956 ms | 425 ms |
| PDF 5.2 MB, 1 load | 6,629 ms | 4,238 ms | 1,143 ms | 3,096 ms |

- Images load in about half the time. Most of what is left is the wait for headers
  (median about 1.0 s), nearly all of it the parallel database round from Mumbai,
  which varies from load to load.
- The 5.2 MB PDF is now limited by the download to the browser (about 13 Mbit/s).
  Its wait until headers fell from 3.0 s to 1.1 s.
- Server time (`activity_log`, status 200 since the release, n=7): p50 940 ms, p90
  1,348 ms, against about 1.4 s in `syd1` (n=25, 11–12 UTC). The log keeps only some
  requests, as noted above.
- Without the header, as in tabs opened before the release, the images took
  1,388–1,529 ms (118 KB) and 932–1,109 ms (270 KB) over 3 loads each. That is no
  slower in this small sample: the second database round seems cheap once the first
  has opened the connection.
- A conversation with 8 images (115–264 KB): fetching all 8 together, as the app
  does, took 1.85 s in all on an idle page (each 1.2–1.9 s). When the conversation
  was opened by a full page load, the app's own requests took 2.0–4.9 s each, because
  its start-up data downloads at the same time. All 8 rendered, with no errors.
