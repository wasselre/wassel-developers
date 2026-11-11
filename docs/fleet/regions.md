# Region probe

## Why Mumbai

Keep the server code next to the database. Mumbai is the database region, so the application server should run in the corresponding Mumbai region to avoid sending every database round trip across continents.

That is the lesson from the earlier measurement: **keep the server code next to the database**. It is not a claim that Sydney is inherently faster. Compare complete request paths and colocate the application server with its database rather than choosing a region from an isolated latency number.

## Run the probe

Run from the repository root. The probe sends no credentials: no access token, API key, authorization header, or `apikey` header. Only HTTPS origins are accepted.

The default is a dry-run. It prints the targets without making requests:

```sh
node scripts/fleet/region-probe.mjs --origin https://app.example.test --supabase-ref fakeabcdefghijklmnop1 --count 10
```

Pass `--live` only when a measurement is intended. Replace the example origin and fake ref with the deployment being reviewed:

```sh
node scripts/fleet/region-probe.mjs --origin https://app.example.test --supabase-ref fakeabcdefghijklmnop1 --count 10 --live
```

This measures:

1. `GET <origin>/api/version`, which does not call the database.
2. `GET https://<ref>.supabase.co/auth/v1/health` without a key. A 401 still provides a round-trip measurement; the table records the status.
3. Optionally, `GET https://<ref>.supabase.co/functions/v1/<name>` without a key when `--function <name>` is present.

For example, add `--function synthetic-check` to include a function. Requests run sequentially. The output is a Markdown table with the request count, median, nearest-rank p90, and HTTP statuses for each target. Network failures are marked as request errors; response bodies and provider error details are not printed.

## Results

The results below are from the test company, not Mena. The plan's Mena probe is left for the owner.

| Date | Origin | Count | App version median / p90 (ms) | Auth health median / p90 (ms) | Function median / p90 (ms) | HTTP statuses | Notes |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| 2026-11-11 | Test company, measured from Riyadh | 15 per measured target | Not measured | 103.3 / 340.1 | 155.9 / 1343.9 (`invite-user`) | Auth 401 expected without a key; function 503 without a key; app hosting 402 | No credentials sent. `/api/version` was not measured because hosting answered 402 during a billing outage that evening. |

## When to revisit

Repeat the comparison after a material hosting or database move, and revisit the region choice if Supabase offers a suitable Gulf region. Also revisit when AWS's Saudi region changes the practical options for placing server and database infrastructure together. Any move still needs its own reviewed migration and deployment plan; a probe alone does not authorize one.
