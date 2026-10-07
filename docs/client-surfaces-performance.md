# Client surfaces: bounded rendering

The imported client book contains 11,257 clients. Any screen that mounts all of them, or scans that book once for each linked row, can monopolize the browser thread. This change bounds rendered rows across client surfaces and shares immutable-bucket indexes for linked-record resolution.

## Shared behavior

- The shared LookupCombobox used in record forms, location cascades, inline table editing, workflow fields, and literal permission conditions searches the entire permitted bucket. It mounts 20 candidates by default, honors smaller configured limits, and enforces a hard maximum of 100. Pages expose blank/duplicate-label records too. Client search includes schema phone/business-code fields and translated/source labels.
- Previously saved single and multi IDs survive a changed search or permission scope. Multi-select chips mount 20 at a time without truncating saved values. Candidate predicates, geography create defaults, and permissions remain in force. Duplicate-create checks inspect the whole permitted bucket.
- Filtering and sorting occur before pagination. Search, language, scope or tab changes reset the page; shrinking results clamp it. Lists default to 50 with 25/50/100 sizes. Compact fixed-size pickers hide the size selector.
- Record ID indexes and mirror-schema indexes use WeakMaps keyed by immutable store snapshots. New data/schema arrays invalidate indexes; removed buckets can be garbage collected. Phone indexes preserve canonical/suffix matching and first-candidate precedence.

## Audited surfaces

| Surface | Protection |
| --- | --- |
| Sales clients / client directory | Existing 50-row pages, full search and counts |
| Generic record table / cards | Existing bounded pages; linked ID and mirror reads now indexed |
| Shared lookup / inline lookup / workflow / permission literal | Shared 20-candidate pages, selected IDs retained |
| Lookup filter checkboxes | 50 matching options per page, full selection set retained |
| Reservation client and unit fields | 50-result pages plus saved selection when outside current page/search |
| New-chat client picker | 30-result pages, full scoped-field search; defer expensive search index until a query |
| Chat inbox | 50 expanded conversation/line rows per page; shared phone indexes |
| Sales work queue / appointments | 50 rows; indexed clients and tasks; stable minute clock |
| Sales overview drilldowns | 50 rows; replace nested client coverage/allocation scans with sets |
| Unanswered requests / portal registrations, failures, runs | 50 rows in each list, full counts and action IDs |
| AI approval, question, chat review, assistant review / conversation / delivery / job queues | 50 rows in each list, full counts |
| Owner waiting-client popup | 20 rows |
| Related-record tables in client detail | 50 rows, sort the complete collection before slicing |
| Client project options (including chat popup) | 50 cards/map records per page, whole filtered set retained for bulk selection |
| Project demand client cards | 50 matching clients per page, full demand count |
| Sales client search / Project Finder client selector | Existing 20 / 30 bounded search results |
| File record filter / bulk-link / post-upload picker | Existing 30 / 40 / 10 bounded results |
| Document mentions | Existing 4 users plus 8 records maximum |
| Generic map view | Existing viewport clustering/marker limits and bounded no-location list; linked reads indexed |
| Inventory command-center client demand / call drilldown | Existing 40-result demand preview / 25-row call pages |

Single-record details read only the selected client. Computations for exports, counts, filtering and full-book selection retain every authorized row; reducing DOM size never trims imported records, tags or project links. No database migration or external integration activation is part of this release.

## Verification

The synthetic, DEV-only client-surfaces-preview.html refuses a configured database, blocks remote requests and disables writes. It exercises 11,257 clients, 11,257 conversations, 11,257 tasks and 12,115 preferred-project rows through real components. It is not a production entry point.

Automated tests cover 50-row related tables and work queues, 20 selected chips without losing 11,257 selections, saved workflow/scope values beyond row 10,000, page reset/clamping, cache invalidation, every mirror-linked client and ambiguous phone-match precedence. The phone test performs 500 lookups while reading the 11,257-client bucket once.

Browser checks verify dropdown first/last pages, source-phone/code search, inline fields, workflow and permission fields, filter search/selection, reservation saved selection across pages/search, related-table last page, work search, chat inbox and chat picker. Arabic/English and production smoke checks are recorded in the release evidence.

## Boundary

This addresses the identified bulk-rendering and repeated-link-resolution paths. The app still loads the authorized record book into its store; startup payload size and memory continue to grow with data. Future substantially larger imports may require server-side queries/pagination. This is not a guarantee that unrelated integrations or future code cannot cause slowness.
