# Snapchat developer handoff

Observed 22 November 2026. Wassel's Public Profile access request is drafted and unsent. The Marketing API setup is self-serve for the organization and remains unverified for Wassel's direct client. The [access package](../../app-review/snapchat.md) contains the console settings, two provider drafts, and the S-R1–S-R4 evidence plan. The [implementation spec](../../marketing/platforms/snapchat.md) maps the API calls and capability switches.

## Observed TEST state

- Both [Wassel TEST](https://test.app.wassel.re/api/version) and its [Vercel alias](https://wd-test-wassel1.vercel.app/api/version) served `9b28d859bce2`, sourced from `9b28d859bce2cf321fffae508598a9eaa367c3a3`. TEST is Vercel `wassel1/wd-test` and Supabase `wd-test` (`rcuynkyurmclemfbccvj`). [Connect](https://connect.wassel.re/callback/snapchat) is the separate `wassel-connect` Vercel relay. Its callback without parameters returned HTTP 400.
- The TEST `GET /api/snapchat-ads` returned HTTP 503 `CAPABILITY_DISABLED`. Vercel had no Snapchat-specific environment variable names on either project. The marketing-manager reviewer saw direct Snapchat marked **Not available yet** in `/m/connections`. The account card at `/m/social` showed an existing Snapchat handle with publishing unavailable. The Bundle channel was preserved.
- Snap Business Manager returned a temporary sign-in restriction before **Business Details** opened. The existing organization, OAuth client, callback registration, terms, roles and test assets need a signed-in check. The current mailbox check found no direct client approval or allowlist correspondence.
- Local fast checks passed. Six existing Snapchat test files passed with 54 tests. A local fixture helper dry run printed the requests without sending them. November 17 and 18 review receipts cover earlier TEST revisions with provider switches off. This documentation branch has no new app acceptance review, deployment or live Snap test.

## Resume in order

1. The Wassel Organization Admin restores [Business Manager](https://business.snapchat.com/) access. Inspect existing clients and terms before making changes. Reuse the correct client with `https://connect.wassel.re/callback/snapchat`. Provision the client in TEST Vercel settings under the project's release process. The relay forwards state and code. Keep platform credentials on the TEST app.
2. Verify the direct OAuth return and a Marketing API organization/ad-account read. Send the separate Public Profile Content Management request when the admin confirms the client ID, the provider contact and the exact message. Snap's consent and Public Profile allowlist are distinct. Add receipts and verify the authorized profile scope using a real read.
3. Capture S-R2 using the actual account card and schedule flow after direct consent. Preserve the Bundle Snapchat association. Coordinate the shared direct publishing changes below before S-R3. Once Snap confirms the entitlement, accept only the authorized Story test on an owned profile. Spotlight needs its own locale input and verified posting outcome.
4. For S-R4, recheck the owned test account and assets. Require actual provider `test: true`, housing restrictions, READY video, a valid Public Profile, and specific authority before any fixture creation or upload. Keep activation and wallet funding off. Capture the campaign, ad squad and ad as PAUSED at Snap.
5. Obtain written answers to S2/S3 before proposing activation. Live SAR account provisioning, invoice currency, payer liability, cap enforcement, pause lag and final billed spend remain unverified. Coordinate the conflicting foreign-currency copy in Wassel's English terms with its website and legal owner. Any runtime release requires the project's three independent reviews and deployed checks.

## Proposed shared changes

These are proposed engineering changes for a separately claimed task. The Bundle session `codex/bundle-bridge-c05a57ec` currently reserves `api/_lib/instagram`. The TikTok session `codex/tiktok-submission-ed527764` reserves `api/connect/callback.ts`, `api/_lib/connect/platforms.ts`, `api/_lib/social/adapters/direct.ts` and `api/_lib/socialConnections/index.ts`. Recheck the board and coordinate those claims before editing. The published branch contains documentation only.

| Area | Proposed change |
| --- | --- |
| [Connect callback](../../../api/connect/callback.ts), [provider discovery](../../../api/_lib/connect/platforms.ts), [discovery egress](../../../src/lib/isolation/socialConnect.ts) | After Snap grants the profile scope, verify the actual provider Public Profile ID by an authorized read such as `GET https://businessapi.snapchat.com/v1/public_profiles/my_profile`. Limit egress to the documented operation and validate identity and appropriate profile association. Preserve the existing paid token-holder connection for grants without an eligible profile. |
| [Registry](../../../api/_lib/socialConnections/index.ts) and [existing ad-account binding](../../../supabase/migrations/20261117300100_tiktok_snapchat_ads.sql) | Bind verified provider profile identity to its token holder. Keep the current paid foreign keys and retention behavior. Treat reconnect and erasure as part of the mapping lifecycle. A legacy row with a Wassel actor ID must never be eligible for direct publishing on its own. If storage must change, reserve the exact schema first and write a forward migration. |
| [Publishing route](../../../api/_lib/instagram/route.ts) and [direct adapter resolver](../../../api/_lib/social/adapters/direct.ts) | Expose only verified profile destinations, retain the Bundle fallback, pin the same provider profile to the queue job and fail closed on a changed or unverified association. Renew the holder with the [existing single-flight token path](../../../api/_lib/connect/freshToken.ts) before checking the account permit. |
| [Snapchat story and Spotlight adapter](../../../api/_lib/social/adapters/snapchat.ts) | Test Story first. For Spotlight, carry the approved locale through scheduling and the stored snapshot into the adapter. Preserve the existing validated locale requirement. |

Regression cases include deny/cancel, missing or ambiguous profile access, a Marketing-only grant, legacy actor IDs, reconnect or disconnect after scheduling, expired token renewal, transient provider failure, and continued paid-token-holder and Bundle behavior. A scope label or an isolated fake cannot prove an entitlement or a durable provider action.

## Local S-R4 fixture recipe

The local test creative was synthetic. The following FFmpeg recipe generates a portable test card in the same format. It requires FFmpeg with H.264 and AAC encoders. Run it in a scratch directory or set the output path to one.

```sh
ffmpeg -hide_banner -loglevel error -n \
  -f lavfi -i 'testsrc2=size=1080x1920:rate=30' \
  -f lavfi -i 'anullsrc=channel_layout=stereo:sample_rate=48000' \
  -t 8 -c:v libx264 -crf 25 -pix_fmt yuv420p -c:a aac \
  -movflags +faststart snapchat-test-creative.mp4
```

From the repo root, preview the existing fixture helper with placeholders and the generated local video. The helper defaults to printing its requests.

```sh
node scripts/marketing/snapchat-test-account.mjs \
  --org placeholder_org --billing-center placeholder_billing_center \
  --name 'Wassel S-R4 test' --advertiser Wassel --currency USD \
  --timezone Asia/Riyadh --video /absolute/scratch/path/snapchat-test-creative.mp4
```

The dry run specifies a disposable USD fixture request with `test: true` and housing restrictions. Its output establishes only what the helper would send. Where a fixture is already available, use its documented currency and verify it with Snap before creating objects. A draft example uses a lifetime budget of 25 and maximum bid of 1 in the test account currency, a future Riyadh start and end, the READY test video, the owned profile, a **View** call to action and `https://wassel.re/` as the landing URL.
