# LinkedIn: Community Management API and Advertising API

Spec: `docs/marketing/platforms/linkedin.md` (scopes and comments read 2026-11-16). Recordings: L-R1 to L-R3 in [recordings.md](../marketing/recordings.md). Rules for TEST and who does what: [README](README.md). Rewritten 16 November 2026.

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
| `r_organization_social` | "Wassel reads the Page's own posts to confirm a post went out and show its link." |
| `r_organization_social_feed` | "Wassel reads the comments on the Page's own posts that Wassel published, and shows their text and time to the developer's marketing team, without member names or photos, and stores none of them." |
| `w_organization_social` | "Wassel publishes approved posts, with images, to the developer's LinkedIn Page at the scheduled time." |
| `rw_ads`, `r_ads_reporting` | Advertising API, later (B14). Not requested until then (B17). |

**Fixed (B17):** the connect flow now requests exactly `r_basicprofile`, `rw_organization_admin`, `r_organization_social`, `r_organization_social_feed`, `w_organization_social`, in that order (`api/_lib/connect/platforms.ts`). Community Management grants `rw_organization_admin`, not `r_organization_admin`; the comment-reading scope replaces the former advertising permissions for this feature. `rw_ads` and `r_ads_reporting` return with B14; existing LinkedIn Page connections will then need to reconnect to grant them. `w_organization_social_feed` is not requested because replies are not built, and the separate OpenID Connect product's `openid` and `profile` scopes are not requested.

To post, the member needs `ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER` or `CONTENT_ADMIN` on the Page (spec).

## 4. Status in code

| Piece | State |
| --- | --- |
| Connect | Built, switched off. Fakes only. **Scope fix done (B17):** the exact five scopes above; no advertising scopes. |
| Own posting route (`api/_lib/social/adapters/linkedin.ts`, version 202610) | Built, off: `platforms.linkedin.organicEnabled`, env `APP_LINKEDIN_ENABLED`. bundle.social is not selected for LinkedIn. The publishing screen lists LinkedIn with its route (B1). |
| Comment display | **Built (B16), switched off.** Requires `config/ad-platforms.json` `platforms.linkedin.organicEnabled: true` and env `APP_LINKEDIN_ENABLED=true`. Marketing permission `performance.comments` is checked by the browser and server. Its additive migration `20261116300200_linkedin_comments.sql` is applied on TEST (release `connector-2026-11-16T22:39:04.511Z-2ea6270dc27a`). The button on `/m/social/results` is «عرض التعليقات» / "Show comments". Fakes and documented fixtures only; no live verification. |
| Ads | Disabled placeholder (B14). |

### Which commenter fields are shown (L-R3)

The Comments API returns a commenter URN, not a member name. Wassel makes no Profile API call and shows only:

- comment text and creation time;
- author kind: "LinkedIn member", "Your Page" (the connected Page's saved display name when available), or "A LinkedIn Page";
- whether the comment has an image, without rendering it, and a first-level reply count without fetching replies.

Wassel shows no member name, photo, headline, profile link or URN. It stores no comment text, author identifier or other comment data in a table, cache or log. Every open fetches first-level comments live, one page only. The existing publication link opens the post on LinkedIn. Replying and writing comments are not built.

### Ready form answer (L-R4 / L-R3)

"None. Wassel shows only the comment text, its time and whether the author is a member or a Page. It makes no Profile API call and shows no name, photo, headline or profile link. Comments are fetched live and not stored."

Question L2 is now moot because comments are shown in the app.

## 5. What the app does not do

- It reads no member profiles beyond the connecting member, and no followers.
- It offers no LinkedIn targeting, so it shows no targeting notice.
- It creates no ad accounts.
