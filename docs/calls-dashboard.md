# Sales dashboard: Calls section

The Sales workspace opens a new **Dashboard** tab for profiles with `sw_dashboard` access. Its page title is **Sales & Customer Service Dashboard**. Calls is an explicit section inside that broader dashboard; future sales sections can be added as siblings. All call controls, cards, chart series, breakdowns, heatmap and agent performance belong to Calls.

## Data and permissions

- Reads the existing `phone_calls` model from `public.records` using the signed-in Supabase client and RLS. ID-keyset pages of 500 avoid the default 1,000-row cap. A later-page failure or a changing total fails the whole load rather than displaying partial KPIs. Histories exceeding 50,000 rows require server aggregation.
- Applies existing model view permissions and record view scopes, including profile preview, then removes hidden schema fields before normalizing calls or rendering supporting records. Hidden raw Maqsam payloads are never used to recover restricted fields.
- `sw_dashboard` defaults to administrator access and can be granted independently through the existing profile settings. Page access does not grant Calls model or field access.
- Call time, direction and outcome access are required. Restricted timing, phone, detailed provider-state, intelligence or recording fields remain unavailable; they do not become fabricated zero-valued metrics.
- Refresh reads the current imported history. It does not enable ongoing Maqsam synchronization, dialing, webhooks or workers. This change makes no database writes and creates no customer/lead associations.

## Date ranges and filters

All calendar dates and chart buckets use **Asia/Riyadh (UTC+3)**. Both dates are inclusive; the implementation uses a half-open timestamp interval ending at the following Riyadh midnight. Invalid timestamps are excluded from dated metrics and remain available in a supporting-record pop-up.

Presets: today, yesterday, this week, previous week, this month, previous month, last 30 days, this year, all available history and custom. Current week/month/year run to the loaded date. Weeks start Sunday. Optional comparison covers the same number of immediately preceding calendar days. Direction, native agent, outcome, tag and sentiment filters apply to both periods.

The Calls section initially shows a compact **This Month** preset control and **Filter** button, with the metric cards visible immediately. Filter expands the date inputs, comparison and call filters; closing it preserves selections and displays a filters-applied cue. Choosing Custom range opens the panel automatically.

## Metric definitions

| Metric | Definition and supporting records |
| --- | --- |
| Inbound / outbound | All matching attempts in that direction. Outbound includes campaign calls. |
| Unique callers | Distinct valid incoming phone numbers; the pop-up lists every matching call from those numbers. Saudi local/E.164 forms are normalized without CRM links. |
| Repeat callers | Incoming numbers with at least two matching incoming calls within the selected range. |
| Answered inbound | Provider `serviced` or `completed` incoming calls. |
| Unanswered inbound | Known finished unsuccessful incoming calls, including outside hours. |
| Staffed-hours answer rate | Answered incoming calls divided by known finished inbound calls starting at or after 08:00 and before 16:00 Asia/Riyadh, excluding provider `out_of_hours`. Includes IVR drops. Pending/unknown states and missing timestamps are excluded. |
| Agent-stage answer rate | Answered divided by answered + native `abandoned`, using the same staffed-hours cohort. Excludes IVR drops. This is a provider-state proxy, not verified agent-delivery events or human conversations. |
| Provider-labelled answer rate | Previous calculation retained for comparison: answered divided by finished inbound, excluding provider `out_of_hours`, without applying the 08:00–16:00 window. |
| All-hours answer rate | Answered incoming calls divided by all known finished incoming calls, including outside hours. |
| Outbound connection rate | Successful outgoing calls divided by known finished outgoing attempts. |
| Abandonment rate | Native `abandoned` inbound calls divided by finished staffed-hours inbound calls, including IVR drops in the denominator. |
| Staffed-hours abandoned / unanswered after 60s | Native abandoned inbound calls starting 08:00–16:00; the 60-second cohort additionally requires a recorded wait >= 60 seconds. Caller hangup and answer timeout cannot be distinguished from this state alone. |
| IVR drops | Native inbound `dropped` calls; the caller disconnected inside the automated menu before agent routing. |
| Outside-hours demand | Incoming calls starting outside 08:00–16:00 OR labelled `out_of_hours` by Maqsam. The union counts each call once. Missing timestamps alone do not imply outside hours. |
| Provider-labelled outside hours | Native inbound `out_of_hours` calls, independent of the current staffed window. |
| Outside window without closed label | Finished inbound calls with a valid start outside 08:00–16:00 but no `out_of_hours` label. Historical routing configuration is not independently verified. |
| Queue wait / answered queue wait | Mean recorded wait for incoming calls / answered incoming calls. Missing values are excluded; recorded zero is valid. |
| P95 queue wait | Nearest-rank 95th percentile of available incoming wait samples. The pop-up includes every sample used. |
| Handling / hold time | Mean recorded provider timing for connected calls. Missing values are excluded. |
| Ringing time | Mean available recorded ringing time. |
| Callback candidates | Distinct incoming numbers with unsuccessful calls in the selected range and no successful call later than their latest missed call, across the entire available permitted history. The evidence lists their matching unsuccessful calls. This is an operational candidate list, not a CRM task or customer identity. |
| Sentiment / recordings | Matching calls with the selected stored sentiment, or an available recording. Unknown sentiment stays separate. |

Rates without eligible calls and averages without recorded samples display `—`. Pop-ups for rates show eligible and matching call sets, with the numerator and denominator. Distinct-number metrics explain why the number may be smaller than the supporting-call row count.

The **Unanswered** card combines the inbound total with recorded-reason counts and each reason's percentage of that same total: left waiting/after routing (`abandoned`), automated-menu disconnection (`dropped`), and Maqsam-labelled outside hours (`out_of_hours`). Other unsuccessful states appear only when present, so the reasons always reconcile to the total. Counts open the reason's calls; shares show the exact reason numerator and all unanswered calls as the denominator. Reasons use provider outcomes without relabelling calls using the staffed-hours clock. Caller hangup and answer timeout remain combined, and IVR disconnection does not establish menu refusal. Detailed reasons require native-state field access. Separate reason KPI cards and the duplicate lower breakdown are removed; chart metrics and preferences remain available unchanged.

The owner confirmed the current 08:00–16:00 Riyadh window on 2026-10-07. The same window is applied retrospectively to any selected history. Working weekdays, holiday closures and historical shift changes have not been independently confirmed, so provider-labelled closed calls continue to be excluded and this limitation is visible on the page. No inferred weekday calendar, short-abandon exclusions, or retry-session adjustments are applied. The definition panel exposes the old provider-only rate and closed-label discrepancy with exact supporting records. Latest available call time is shown separately from page loading time; refreshing this dashboard reads imported Calls records and does not synchronize Maqsam.

## Chart and supporting views

The trends chart supports volume, service percentages and time families, metric selection, line/bar display and hourly/daily/weekly/monthly buckets. Families keep incompatible units on separate charts. Automatic bucketing adapts to range length. Zero-count buckets stay zero; missing rate/timing samples remain gaps. More than 600 requested buckets produces a request to choose a coarser interval rather than silently truncating data. Only chart preferences are saved locally, under the app namespace and current user; call data is not cached by this feature.

Cards, previous-period values, chart dots/bars, tooltip values, chart-data table cells, coverage counts, outcome and sentiment breakdowns, weekday/hour cells and agent statistics open the exact underlying call set. Chart-data tables provide a keyboard-accessible alternative to pointer-based chart interaction. Pop-ups support search, pagination, call details, stored summary/transcript and opening the existing call record to access private recordings. They trap focus, close with Escape and restore focus.

The heatmap groups matching calls by Riyadh weekday/hour. Agent rows use native provider agent names or existing visible assignee fields. A call involving multiple agents can appear in several agent rows. Missing names are labelled **No agent metadata**, without inferring that the call was unrouted or unanswered. Agent percentages describe attributed records only; export metadata can be incomplete.

## Verification

Feature tests cover Riyadh day boundaries, inclusive dates, leap-month and Sunday-week presets, previous periods, rate cohorts, missing/zero timing, P95, phone normalization, callback resolution across ranges, chart gaps/limits, permission projection, independent page/model access, complete pagination and load failures. Browser checks use the existing independent Alkhoyool history. No fixture calls, live migrations or integration activation are required.

The development-only `calls-dashboard-preview.html` entry uses synthetic aggregate cohorts, not copied customer records. It reproduces the audit counts (303/931 provider-only, 284/660 staffed, 284/545 agent-stage), supports Arabic/English and a hidden-timing permission check, and is not a production build entry. Regression tests independently cover the 08:00 inclusive/16:00 exclusive boundaries, outside-demand union, missing times, complete numerator/denominator drilldown cohorts, and long unanswered waits.

Deployment follows the shared release process. Existing inherited `unified_records` / `try_jsonb` access warnings are outside this change; the dashboard reads the native unfrozen Calls table path and does not depend on that view.
