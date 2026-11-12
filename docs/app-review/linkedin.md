# LinkedIn: Community Management API and Advertising API

Spec: `docs/marketing/platforms/linkedin.md` (read 2026-11-11). Plan: Phase 0 item 0.6, tasks L1–L2. Test company only (see [README](README.md)).

**A rejected app cannot apply again.** It needs a new app and a new Development tier request (spec §3). Submit only once every recording below exists.

## 1. What the owner creates and submits

- [ ] A **LinkedIn Developer app** owned by Wassel's registered legal entity. You need:
  - a business email, which is verified (personal addresses fail);
  - the legal name, registered address and website;
  - the privacy policy (Wassel's does not exist yet, README).
  - The app name and logo must not use LinkedIn or Microsoft names or logos.
- [ ] **App verification by a super admin of Wassel's LinkedIn Page.**
- [ ] **Redirect URL:** `https://connect.wassel.re/callback/linkedin`. It must be HTTPS and absolute, with no `#`.
- [ ] **Community Management API, Development tier.** This is the default tier: 500 calls per app and 100 per member per day. The integration must be built within 12 months.
- [ ] **Community Management API, Standard tier.** It needs:
  - a full integration;
  - a company and product overview;
  - **test credentials for reviewers** (the test company reviewer login);
  - a high-resolution, downloadable **screencast**.

  For Page Management, the screencast must show the full OAuth flow, posting to the Page, how a member's comment is displayed, which commenter profile fields are shown, and any other use of member data (spec §3).
- [ ] **Advertising API** access request (`rw_ads`, `r_ads_reporting`). The Development tier creates one test ad account by API and edits up to 5 ad accounts. The **Standard tier** (by support ticket) is needed for more than 5, or to create real accounts by API.
- [ ] For real delivery: a real BUSINESS ad account made in Campaign Manager, with billing, and the connecting member holding a role on it.
- [ ] Whether the Community Management API must be the only product on its app is **NOT VERIFIED — check the platform's form**. If it must, use two apps.

Scopes the Connect flow requests (`api/_lib/connect/platforms.ts`), with use-case wording (draft):

| Scope | Wording |
| --- | --- |
| `r_basicprofile` | "Wassel shows which LinkedIn member connected the developer's Page." |
| `r_organization_admin` | "Wassel lists the company Pages the member administers so they can choose the developer's Page." |
| `w_organization_social` | "Wassel publishes approved posts, with images, to the developer's LinkedIn Page at the scheduled time." |
| `r_organization_social` | "Wassel reads the Page's own posts to confirm a post went out and to show its link." |
| `rw_ads` | "Wassel creates Sponsored Content campaigns in the developer's ad account, as drafts, which a person turns on after a check." |
| `r_ads_reporting` | "Wassel reads spend, clicks and impressions for those campaigns for the developer's statement." |

The member must hold `ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER` or `CONTENT_ADMIN` on the Page to post.

## 2. Recording scripts

Before recording, on the test company only:
- Config: `config/social-connect.json` `connectEnabled: true`, `platforms.linkedin.enabled: true`; `config/ad-platforms.json` `linkedin.organicEnabled: true`; `config/social-adapters.json` `"linkedin": "linkedin"`.
- Environment names: `APP_ORIGIN`, `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_LINKEDIN_CLIENT_ID`, `APP_LINKEDIN_CLIENT_SECRET`, `APP_LINKEDIN_ENABLED`.
- Use Wassel's own test LinkedIn Page. LinkedIn has no organic sandbox, so posts are real.

**R1. Full OAuth flow**
1. Open `https://wd-test-wassel1.vercel.app/m/connections`.
2. On the card «لينكدإن», click «ربط الحساب» / "Connect". Sign in on LinkedIn and approve all scopes together.
3. **The reviewer must see:** the LinkedIn card «متصل» / "Connected", with its rows.

**R2. Post to the Page**
**Cannot be recorded today.** The publishing screen offers no LinkedIn channel (`PUBLISHED_PLATFORMS` in `StudioPublishing.tsx`). Later: schedule an approved image post to the LinkedIn Page from `/m/publishing`, then open it on LinkedIn.

**R3. Comments and member data**
**Cannot be recorded today.** The app does not display comments or commenter fields. Either build it, or state in the form that the app shows no member comments. Whether LinkedIn accepts Page Management without comment display is **NOT VERIFIED — check the platform's form**.

**R4. Ads**
**Cannot be recorded today.** The LinkedIn ads adapter is a disabled placeholder.

## 3. What the app does NOT do
- It reads no member profiles beyond the connecting member, and no followers.
- It does not show the discrimination notice, because it offers no LinkedIn targeting today. LinkedIn requires the notice wherever targeting is offered (spec §9).
- It does not create ad accounts; the Development tier cannot create real ones by API anyway.

## 4. Status today in this code
| Piece | Status |
| --- | --- |
| Connect | Built, switched off. Fakes only. |
| Organic adapter (`api/_lib/social/adapters/linkedin.ts`), version 202610 Posts and Images APIs | Built, off, **not selected** (`"linkedin": "none"`), and **no publishing screen**. |
| Ads adapter (`api/_lib/ads/adapters/linkedin.ts`) | Disabled placeholder; nothing built. |
| Ad-account creation | Dry-run plan only. |

## Gaps to settle before submitting
- A LinkedIn channel on the publishing screen. The schedule flow goes through the bundle.social-gated publish route (see the Meta gaps).
- Comment display, or a confirmed statement that none is needed.
- The 202511 API version sunsets 2026-11-16; the code pins 202610. Plan a yearly bump.
- Review timeline: not documented.
- Wassel privacy policy page.
