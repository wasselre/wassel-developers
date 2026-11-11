# Supabase Management API — provider spec for the PITR add-on (W3.2)

Read 2026-11-11 by build-wallet from https://supabase.com/docs/reference/api/introduction and the OpenAPI
document https://api.supabase.com/api/v1-json (info.version 1.0.0). Built to the published spec, **not observed live**.
Tonight `scripts/fleet/addons.mjs` runs dry by default and nothing was applied (no provider change allowed).

## Auth and limits
- Base `https://api.supabase.com`. `Authorization: Bearer <token>` (personal access token or OAuth2 token; scoped PAT recommended).
- Rate limit 120 requests/minute per user, per project or organisation, per endpoint; above that `429 Too Many Requests`.
- The token is Wassel's organisation token: it lives only on the fleet machine / GitHub repository secrets, never in a company deployment.

## Endpoints used
| Method | Path | operationId | Body | Responses |
|---|---|---|---|---|
| GET | `/v1/projects/{ref}/billing/addons` | v1-list-project-addons | — | 200, 401, 403, 429, 500 |
| PATCH | `/v1/projects/{ref}/billing/addons` | v1-apply-project-addon | `{ "addon_type": "pitr", "addon_variant": "pitr_7" }` | 200, 401, 403, 429, 500 |
| DELETE | `/v1/projects/{ref}/billing/addons/{addon_variant}` | v1-remove-project-addon | — (e.g. `.../addons/pitr_7`) | 200, 401, 403, 429, 500 |

`addon_type` enum includes `pitr`, `compute_instance`, `custom_domain`, `ipv4`, …; PITR variants `pitr_7`, `pitr_14`, `pitr_28`.

GET 200 body: `{ selected_addons: [{ type, variant: { id, name, price: { description, type: fixed|usage, interval: monthly|hourly, amount } , meta } }], available_addons: [{ type, name, variants: [{ id, name, price, meta }] }] }`.

## Rules addons.mjs keeps
- PITR may require a larger compute size (Small) first — NOT VERIFIED. addons.mjs reads `available_addons`; if `pitr` is not offered it refuses and reports "compute size needed", it never changes compute by itself.
- Variant used: `pitr_7` (the D15 product). Price shown to the client comes from the wallet price list, never from Supabase's `price.amount`.
- Order: apply → GET to confirm `selected_addons` contains `pitr` → only then `app_subscription_activate('pitr', 1, 'pitr:<slug>')` and mark the request done. Removal: DELETE → GET to confirm gone → `app_subscription_end`.
