# Sales dashboard: Calls section

The Sales workspace opens a new **Dashboard** tab for profiles with `sw_dashboard` access. Its page title is **Sales & Customer Service Dashboard**. Calls is an explicit section inside that broader dashboard; future sales sections can be added as siblings. All call controls, cards, chart series, breakdowns, heatmap and agent performance belong to Calls.

## Data and permissions

- Reads the existing `phone_calls` model from `public.records` using the signed-in Supabase client and RLS. ID-keyset pages of 500 avoid the default 1,000-row cap. A later-page failure or a changing total fails the whole load rather than displaying partial KPIs. Histories exceeding 50,000 rows require server aggregation.
- Applies existing model view permissions and record view scopes, including profile preview, then removes hidden schema fields before normalizing calls or rendering supporting records. Hidden raw Maqsam payloads are never used to recover restricted fields.
- `sw_dashboard` defaults to administrator access and can be granted independently through the existing profile settings. Page access does not grant Calls model or field access.
- Call time, direction and either timing or outcome access are required to open the section. Answer metrics require handling-time access, with ringing access additionally required for the ringing-stage rate. Restricted timing, phone, detailed provider-state, intelligence or recording fields remain unavailable; they do not become fabricated zero-valued metrics.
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
| Answered inbound | Incoming calls with positive recorded `maqsam_handling_seconds`, independent of provider state. This is handling evidence, not proof of a human conversation. |
| Unanswered inbound | Incoming calls with handling explicitly recorded as zero or null in the source. Omitted, hidden or invalid timing does not establish an unanswered result. |
| Staffed-hours answer rate | Positive-handling incoming calls divided by **all** inbound calls starting at or after 08:00 and before 16:00 Asia/Riyadh. No provider-state exclusion; `out_of_hours`, IVR and unknown states count if they start within the window. Missing start timestamps cannot enter a dated cohort. |
| Agent ringing-stage answer rate | Positive-handling incoming calls divided by incoming calls with positive ringing **or** handling time, within the same actual staffed-hours window. No state labels or agent attribution required. Calls without positive timing do not enter this narrower cohort. |
| Provider-labelled answer rate | Previous calculation retained for comparison: answered divided by finished inbound, excluding provider `out_of_hours`, without applying the 08:00–16:00 window. |
| All-hours answer rate | Positive-handling incoming calls divided by all incoming calls in the selected range, regardless of state. |
| Outbound connection rate | Successful outgoing calls divided by known finished outgoing attempts. |
| Abandonment rate | Native `abandoned` inbound calls divided by all actual staffed-hours incoming calls. |
| Staffed-hours abandoned / unanswered after 60s | Native abandoned inbound calls starting 08:00–16:00; the 60-second cohort additionally requires a recorded wait >= 60 seconds. Caller hangup and answer timeout cannot be distinguished from this state alone. |
| IVR drops | Native inbound `dropped` calls; the caller disconnected inside the automated menu before agent routing. |
| Outside working hours | Incoming calls starting before 08:00 or at/after 16:00 Riyadh time, using actual timestamps only. Maqsam's closed label has no effect; missing timestamps do not imply outside hours. Includes answered attempts when selected in the chart. |
| Provider-labelled outside hours | Native inbound `out_of_hours` calls, independent of the current staffed window. |
| Outside window without closed label | Finished inbound calls with a valid start outside 08:00–16:00 but no `out_of_hours` label. Historical routing configuration is not independently verified. |
| Queue wait / answered queue wait | Mean recorded wait for incoming calls / answered incoming calls. Missing values are excluded; recorded zero is valid. |
| P95 queue wait | Nearest-rank 95th percentile of available incoming wait samples. The pop-up includes every sample used. |
| Handling / hold time | Mean recorded provider timing for connected calls. Missing values are excluded. |
| Ringing time | Mean available recorded ringing time. |
| Callback candidates | Distinct incoming numbers with unsuccessful calls in the selected range and no successful call later than their latest missed call, across the entire available permitted history. The evidence lists their matching unsuccessful calls. This is an operational candidate list, not a CRM task or customer identity. |
| Sentiment / recordings | Matching calls with the selected stored sentiment, or an available recording. Unknown sentiment stays separate. |

Rates without eligible calls and averages without recorded samples display `—`. Pop-ups for rates show eligible and matching call sets, with the numerator and denominator. Distinct-number metrics explain why the number may be smaller than the supporting-call row count.

The main KPI area contains exactly **two matching cards: Answered and Unanswered**, side by side on desktop and stacked on narrow screens. Each header places the inbound outcome count opposite its **share of all filtered inbound calls**. Header percentages sum to 100% when every inbound call has usable handling evidence. Omitted or invalid timing can leave an unclassified remainder. Outbound and campaign calls never enter either header or row denominator. All header and supporting numbers open their exact backing records. Standalone inbound, unique-caller, waiting and answer-rate KPI cards are removed; chart choices remain unchanged.

Metric cards display titles, values and breakdown labels without explanatory paragraphs or working-hours footnotes. The heatmap and agent-statistics notes are also removed from the main dashboard. Definitions and exact numerator/denominator evidence remain available in the supporting-record popup. Permission, loading and empty-state messages still explain unavailable results.

The **Answered** card groups positive-handling inbound calls by actual call start: during 08:00–16:00 Riyadh or outside that window. A missing start has its own group when present. Each row has count, percentage of answered inbound and percentage of all filtered inbound calls. The staffed-hours answer rate sits below this breakdown, followed by a full-width **Answered after agent ringing** block showing **283 / 522 = 54.2%**. It matches the styling of **Unanswered after agent ringing**, placed under the reasons in the **Unanswered** card. Both percentages share the same raw inbound work-hours cohort and expose their exact supporting records. The answered ringing metric appears once in the card; chart definitions and options are unchanged. The new percentage uses inbound calls with positive recorded ringing and explicitly zero/null handling, divided by the same positive-ringing-or-handling inbound cohort as the ringing-stage answer rate, during actual 08:00–16:00 Riyadh hours. It excludes calls with no positive ringing, outbound/campaign calls and calls outside actual work hours; missing/invalid handling is not invented as unanswered. In the audited history this is **239 / 522 = 45.8%**, alongside **283 / 522 = 54.2% answered**. Its popup exposes the exact eligible and matching calls. Caller hangup and agent answer timeout cannot be separated from these timings. This card-only metric is not added to the chart options. Rates retain their own eligible inbound denominators; they are distinct from the header share of all inbound calls. Provider-state access is not required for any answered-card calculation; ringing access is required for both ringing-stage percentages.

The **Unanswered** card combines the raw-timing inbound total with reason counts and **two** shares: percentage of unanswered incoming calls and percentage of **all inbound** filtered calls. Unanswered calls starting before 08:00 or at/after 16:00 Riyadh are assigned to **Outside working hours** first, based on actual start times. Remaining calls are grouped by recorded waiting/routing (`abandoned`) or automated-menu disconnection (`dropped`); unsupported reasons appear as **Unspecified reason / no handling**. A provider `out_of_hours` label during the real 08:00–16:00 window does not establish a reason and goes into the latter group. Missing timestamps never imply outside hours. Every unanswered call appears once, so reason counts reconcile to the raw total. Positive-handling calls never enter the breakdown. Each percentage exposes its exact numerator and denominator. Answer counts and rates ignore provider state. Handling access is required for the card; native-state access is additionally required for waiting/menu detail.

The audited 1,293-call history contains 839 unanswered inbound attempts, partitioned as 261 waiting/routing, 115 menu disconnections, 395 outside actual working hours and 68 unspecified. The 68 include 67 calls labelled outside hours by Maqsam that actually started during working hours, plus one zero-handling call. Outside-hours demand in the chart is 414 inbound calls, including 19 with positive handling; the unanswered reason row includes only the 395 without handling.

The owner confirmed the current 08:00–16:00 Riyadh window on 2026-10-07 and subsequently requested that provider classifications not determine answer metrics. The window applies retrospectively using actual call-start timestamps. Working weekdays, holidays and historical shifts have not been independently confirmed; no inferred calendar or provider-closed exclusions are applied. The export lacks an answered-at timestamp, so positive handling time is the operational answer measure. In the audited history one serviced-labelled call has zero handling time; it now appears as no handling rather than answered. Answered + known unanswered may not cover records with omitted or invalid timing; rate denominators still include all incoming attempts as stated in their definitions. Field permissions never fall back to outcome labels for answer metrics.

At the owner's request, the repeat-caller, P95 wait and callback KPI cards, rate-definition panel and coverage/identity notes panel are removed. Those metric choices remain available in the customizable chart; outbound options and chart controls are preserved. Refresh reads imported Calls records and does not synchronize Maqsam.

## Chart and supporting views

The trends chart supports volume, service percentages and time families, metric selection, line/bar display and hourly/daily/weekly/monthly buckets. Families keep incompatible units on separate charts. Automatic bucketing adapts to range length. Zero-count buckets stay zero; missing rate/timing samples remain gaps. More than 600 requested buckets produces a request to choose a coarser interval rather than silently truncating data. Only chart preferences are saved locally, under the app namespace and current user; call data is not cached by this feature.

Cards, previous-period values, chart dots/bars, tooltip values, chart-data table cells, reason counts and both shares, sentiment breakdowns, weekday/hour cells and agent statistics open the exact underlying call set. Chart-data tables provide a keyboard-accessible alternative to pointer-based chart interaction. Pop-ups support search, pagination, call details, stored summary/transcript and opening the existing call record to access private recordings. They trap focus, close with Escape and restore focus.

The heatmap groups matching calls by Riyadh weekday/hour. Agent rows use native provider agent names or existing visible assignee fields. A call involving multiple agents can appear in several agent rows. Missing names are labelled **No agent metadata**, without inferring that the call was unrouted or unanswered. Agent percentages describe attributed records only; export metadata can be incomplete.

## Verification

Feature tests cover Riyadh day boundaries, inclusive dates, leap-month and Sunday-week presets, previous periods, rate cohorts, missing/zero timing, P95, phone normalization, callback resolution across ranges, chart gaps/limits, permission projection, independent page/model access, complete pagination and load failures. Browser checks use the existing independent Alkhoyool history. No fixture calls, live migrations or integration activation are required.

The development-only `calls-dashboard-preview.html` entry uses synthetic aggregate cohorts, not copied customer records. It reproduces the revised raw-timing audit counts (302 answered, 839 unanswered, 283/727 staffed, 283/522 ringing-stage), supports Arabic/English and hidden-timing/native-outcome permission checks, and is not a production build entry. Regression tests cover timestamp boundaries, conflicting/changed provider labels, positive/zero/null/missing/invalid handling, ringing-stage cohorts, both inbound share denominators and invariance when outbound/campaign calls are added, and complete drilldown evidence.

Deployment follows the shared release process. Existing inherited `unified_records` / `try_jsonb` access warnings are outside this change; the dashboard reads the native unfrozen Calls table path and does not depend on that view.
