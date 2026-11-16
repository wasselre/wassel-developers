# LinkedIn: Community Management API and Advertising API

Spec: `docs/marketing/platforms/linkedin.md` (read 2026-11-11). Recordings: L-R1 to L-R3 in [recordings.md](../marketing/recordings.md). Rules for TEST and who does what: [README](README.md). Rewritten 16 November 2026.

**State: not started. The owner has not signed in to LinkedIn yet** (status file, plan v1 15 Nov).

**A rejected Community Management app "won't be able to re-apply"**; it needs a new app and a fresh start ([Community Management app review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review), cited in `platform-applications.md` §8.1). Submit Standard tier once, only when every recording exists.

## 1. The route (from `platform-applications.md` §8.1)

- Requesting Community Management needs an app with no other products ([partner support guide](https://learn.microsoft.com/en-us/linkedin/shared/linkedin-api-partner-support-guide)). Once approved, both products can sit on one app ([migration guide](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-api-migration-guide)).
- So: a temporary app "Wassel Pages verification" gets Community Management; the main app "Wassel" holds the Advertising API; Standard is then requested for the main app citing the temporary app's client ID; the temporary app is discarded. Confirm with LinkedIn (question L1).

## 2. Steps

1. **Owner signs in** to LinkedIn in Chrome.
2. Wassel's LinkedIn Page; a **super admin of the Page verifies each app** (owner, if Claude cannot click it).
3. Apps with a business email on wassel.re (r.abanumay@wassel.re), the legal name, registered address, website `https://wassel.re` and privacy policy `https://wassel.re/privacy`. No LinkedIn or Microsoft names or logos ([app review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review)).
4. Redirect URL `https://connect.wassel.re/callback/linkedin` on the main app.
5. Client id and secret to wd-test: `APP_LINKEDIN_CLIENT_ID`, and the owner moves `APP_LINKEDIN_CLIENT_SECRET` with `set-secret.sh`.
6. **Development tier** (Products tab), then the vetting survey **within 21 days** ([partner support guide](https://learn.microsoft.com/en-us/linkedin/shared/linkedin-api-partner-support-guide)).
7. **Standard tier** when L-R1 to L-R3 exist: full integration, company and product overview, use case, reviewer test credentials (a TEST person, README), and a high-resolution, downloadable screencast showing the full OAuth flow, posting to the Page, how a member's comment is displayed, which commenter fields are shown, and any other use of member data ([app review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review)).

## 3. Scopes

| Scope | Use-case text (draft) |
| --- | --- |
| `r_basicprofile` | "Wassel shows which LinkedIn member connected the developer's Page." |
| `rw_organization_admin` | "Wassel lists the company Pages the member administers, so they choose the developer's Page." |
| `w_organization_social` | "Wassel publishes approved posts, with images, to the developer's LinkedIn Page at the scheduled time." |
| `r_organization_social` | "Wassel reads the Page's own posts to confirm a post went out and show its link." |
| `rw_ads`, `r_ads_reporting` | Advertising API, later (B14). Not requested until then (B17). |

**Code gap (B17), fix before L-R1:** the connect flow requests `r_basicprofile`, `r_organization_admin`, `r_organization_social`, `w_organization_social`, `rw_ads` and `r_ads_reporting` (`api/_lib/connect/platforms.ts:74`). Community Management grants `rw_organization_admin`, not `r_organization_admin` ([increasing access](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access), cited in `platform-applications.md` §8.2), and `rw_ads` and `r_ads_reporting` belong to the Advertising API, which is not built (B14). B17: replace `r_organization_admin` with `rw_organization_admin`, and remove `rw_ads` and `r_ads_reporting` until B14. Kimi writes it, Claude reviews.

To post, the member needs `ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER` or `CONTENT_ADMIN` on the Page (spec).

## 4. Status in code (origin/main)

| Piece | State |
| --- | --- |
| Connect | Built, switched off. Fakes only. Scope fix pending (B17: `rw_organization_admin`; drop `rw_ads`, `r_ads_reporting`). |
| Own posting route (`api/_lib/social/adapters/linkedin.ts`, version 202610) | Built, off: `platforms.linkedin.organicEnabled`, env `APP_LINKEDIN_ENABLED`. bundle.social is not selected for LinkedIn. The publishing screen lists LinkedIn with its route (B1). |
| Comment display | **Not built (B16).** Needed for L-R3, or the form states that no member comments are shown. Whether LinkedIn accepts that is NOT VERIFIED (question L2). |
| Ads | Disabled placeholder (B14). |

## 5. What the app does not do

- It reads no member profiles beyond the connecting member, and no followers.
- It offers no LinkedIn targeting, so it shows no targeting notice.
- It creates no ad accounts.
