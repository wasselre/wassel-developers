# Database region pins

Every company runs in Mumbai: its Supabase project in `ap-south-1`, its Vercel project in
`bom1`. Users are in Saudi Arabia, a short hop from Mumbai. Server code that queries the
database several times per request runs next to it, so a user pays one long hop instead
of one per query.

| Server code | Pinned by | Unpinned it runs |
| --- | --- | --- |
| Vercel Node functions | `vercel.json` `regions: ["bom1"]` | (always pinned) |
| Vercel edge routes enabled by `apiPathEnabled` | `regions: ['bom1']` in each route's `config` | the edge region nearest the caller; `vercel.json` `regions` does not apply to edge functions |
| Edge Function `maqsam-incoming-alerts`, called from the browser | `config/maqsam-voice.json` `functionRegion` (`ap-south-1`), sent as `?forceFunctionRegion=` | the Supabase region nearest the caller |
| File AI worker | `infra/file-ai/fly.toml` `primary_region = 'bom'` | |
| Studio writer worker | `infra/studio-writer/fly.toml` `primary_region = 'bom'` | |

The browser uses the documented `forceFunctionRegion` query parameter, not the
`x-region` header: the function's CORS allow-list is `authorization, content-type`,
so the header would fail the preflight. The routing middleware also runs at the edge,
but it makes no database calls.

`api/_lib/__tests__/databaseRegion.test.ts` keeps these together: `vercel.json` must say
`bom1`, every edge route that `apiPathEnabled` allows must pin that region, no edge route
may pin another, and `functionRegion` must be the Supabase region beside it. Its
`awayFromDatabase` list is for an enabled route that has a reason to run elsewhere, and is
empty today. Disabled edge routes (`api/haberchat/chats.ts`,
`api/haberchat/chats/[wid]/messages.ts`, `api/haberchat/devices.ts`,
`api/webhook/maqsam-call.ts`) are not pinned; enabling one fails the test until it is.

## A new company

Create its Supabase project in `ap-south-1`. Everything else above is shared code: a new
company inherits it from this repository.

## If the database moves

Change `vercel.json` `regions`, the `regions` of every pinned edge route, and
`functionRegion` together. Add the pair to the test's `supabaseRegionBeside` and update the
region it expects. Check where routes run with the `x-vercel-id` header
(`<entry>::<function region>::<id>`) and the Edge Function with `x-sb-edge-region`. Do not
use the `region` of a Vercel runtime log line: it is the entry region, not where the
function ran, and `runtime` reads `nodejs24.x` for edge routes too.

Not pinned here: the WAHA gateway (GCP `me-central1-a` in Doha, about 50 ms from Saudi
Arabia) and Maqsam's own webhook calls to `maqsam-incoming-alerts`, which run in the
region nearest Maqsam.

## Why media makes one parallel round of reads

Measured on the system this was forked from, when its database was far from the users: a
media bubble (`GET /api/haberchat/files/:id`) made 6 sequential Supabase calls, then
downloaded the file from WAHA, and the distance multiplied every call. So the route starts
every database read in one parallel round (the token, the line registry, the message
carrying the file, the `chats` model and the conversation's chat record) and starts the
gateway download at the same time. The bytes go out only after every check passes; a
refused request drops them. Keeping that shape costs nothing now that the database, the
route and the users are close together.

The browser names the conversation in an `X-Chat-Wid` header, which stays out of URLs and
request logs. It only chooses which chat record is read in the first round: access still
needs a visible message carrying the file, in a visible conversation.

## Measure a company

```sql
-- Media bubbles (Supabase SQL)
select count(*), percentile_cont(0.5) within group (order by duration_ms) as p50_ms,
       percentile_cont(0.9) within group (order by duration_ms) as p90_ms
from activity_log
where category = 'api' and details->>'path' like '/api/haberchat/files/%'
  and (details->>'http_status')::int = 200 and created_at > now() - interval '1 day';
```

`activity_log` keeps only some edge requests: `withAuth` logs without awaiting. For
`voice-status`, query the `function_edge_logs` source for
`/functions/v1/maqsam-incoming-alerts` POSTs with `request.headers.content_length` 25
and status 200, grouped by `response.headers.x_sb_edge_region`.
