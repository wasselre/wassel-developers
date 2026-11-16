# TikTok: app review and the Content Posting audit

Spec: `docs/marketing/platforms/tiktok.md` (read 2026-11-11). Recordings: T-R1 to T-R3 in [recordings.md](../marketing/recordings.md). Rules for TEST and who does what: [README](README.md). Rewritten 16 November 2026.

TikTok has two developer programmes with separate apps (spec §0): **TikTok for Developers** (sign-in and posting) and **TikTok API for Business** (ads). This guide covers posting first; ads come later.

## 1. Where it stands (status file, 15 Nov)

| Item | State |
| --- | --- |
| Developer organisation | wasseltech (7708367451368522772). A duplicate organisation (7708367742704829461) exists; the owner may delete it. |
| App | "Wassel Marketing": icon, description, Business category, legal links, web URL. |
| Domain | wassel.re verified by DNS TXT. |
| Products | Login Kit (redirect `https://connect.wassel.re/callback/tiktok`) and Content Posting API with **Direct Post**. |
| Review explanation | Written. |
| Saving the app | **Blocked: TikTok needs a sandbox demo video before the app can be saved.** The tab was kept open on 15 Nov. |
| Credentials on wd-test | `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET` set by the owner (status, 15 Nov). |
| API for Business (ads) | Not started. |

## 2. What TikTok asks for

From the [app review guidelines](https://developers.tiktok.com/doc/app-review-guidelines) (read 2026-11-16):
- Demo videos of "the complete end-to-end flow", where every selected product and scope is "clearly demonstrated", with the user interface and interactions. Remove products or scopes you do not show.
- Up to 5 videos, "up to 50 MB each".
- An app not approved before must "use a sandbox environment on the Developer Portal" for the demo.
- On the web, the domain in the video must match the website URL given. Record on `wd-test-wassel1.vercel.app` and give that address as the demo URL, or note it in the review text. Whether TikTok accepts a `vercel.app` demo domain when the website is `wassel.re` is **NOT VERIFIED**; if it does not, the demo needs a `wassel.re` address for TEST.
- The page gives no review time.

From the [content sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines) (read 2026-11-16), the posting screen must:
- show the creator's nickname, from creator info read when the screen opens, and stop if TikTok says the creator cannot post now; check the video length against `max_video_post_duration_sec`;
- let the person choose privacy from the account's own options, with "no default value";
- offer Comment, Duet and Stitch, none ticked, greyed out when the creator has turned them off;
- have a commercial-content switch, off by default, with "Your brand" and "Branded content"; publishing stays blocked until one is ticked; branded content cannot be private;

Wassel's panel (`TikTokPostingScreen.tsx`) shows these as «من يمكنه المشاهدة» / "Who can watch", «التعليقات» / "Comments", «الإفصاح عن محتوى تجاري» / "Disclose commercial content", «علامتك — محتوى ترويجي» / "Your brand — Promotional content", «محتوى بمقابل — شراكة مدفوعة» / "Branded content — Paid partnership", and «المحتوى بمقابل لا يمكن أن يكون خاصًا.» / "Branded content cannot be private."

- show the declaration "By posting, you agree to TikTok's" Music Usage Confirmation, plus the Branded Content Policy when branded content is ticked.

**Until the audit passes**, every post is `SELF_ONLY`, at most 5 users may post in 24 hours, and the posting account must be private. Passing the audit lifts the private-only rule ([content sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines)).

## 3. Scopes and use-case text

| Scope | Use-case text (draft) | Recording |
| --- | --- | --- |
| `user.info.basic` | "Wassel shows the connected TikTok account's name on the connections and posting screens, so the client's marketing manager knows which account will post." | T-R1 |
| `video.publish` | "A marketing manager posts an approved property video to the developer's own TikTok account from Wassel. The posting screen shows TikTok's creator info, privacy options with no default, interaction settings and the commercial-content disclosure, as TikTok's posting rules require." | T-R2 |

These are the two scopes the connect flow requests (`api/_lib/connect/platforms.ts`). Do not add `video.list` or `user.info.stats` until a results screen uses them (`platform-applications.md` §5.2).

## 4. Steps

1. **Sandbox** in the Developer Portal with up to 10 Wassel-owned **private** test TikTok accounts. Claude sets it up; the owner signs in to each test TikTok account. Whether the sandbox has its own client key that must replace `APP_TIKTOK_CLIENT_ID` on wd-test during recording is **NOT VERIFIED**; check the sandbox page.
2. Switch on for TEST (README): Connect for `tiktok`; `config/ad-platforms.json` `platforms.tiktok.organicEnabled: true`, env `APP_TIKTOK_ENABLED=true`; publishing switches and cron. Keep `tiktokAuditPassed: false`.
3. Record T-R1 and T-R2 (one video each, under 50 MB).
4. Upload the videos, save the app, submit for review (owner says yes; owner accepts terms if asked).
5. After approval: **Content Posting API audit** at `developers.tiktok.com/application/content-posting-api` (`platform-applications.md` §5.1). The form's questions are NOT VERIFIED. Then set `tiktokAuditPassed: true` (a reviewed change) and record T-R3.

## 5. What the app does not do

- It never posts publicly before the audit passes: privacy is forced to "Only me" and branded content is refused.
- After the audit it never picks a privacy option for the person.
- It adds no watermark and uploads one chunk only (up to 64 MiB).
- It does not delete posts or read organic metrics.
- It never treats an HTTP 200 with a non-zero TikTok `code` as success.

## 6. Status in code (origin/main)

| Piece | State |
| --- | --- |
| Connect (Login Kit) | Built, switched off; fakes only. |
| Own posting route (`api/_lib/social/adapters/tiktok.ts`) | Built, off. bundle.social stays selected. |
| Posting panel (`src/pages/Marketing/social/TikTokPostingScreen.tsx`) | Mounted in the schedule dialog when TikTok's route is Wassel's own (B1). Its choices are saved with the post. |
| Ads (API for Business) | Library only; no route or screen (B14). The ads sandbox ends on 2026-12-01 (spec §3.11). |

The switch `tiktokSandboxEnabled` (`config/ad-platforms.json`) covers only the **ads** sandbox (`sandbox-ads.tiktok.com`), not posting. The posting demo uses the Developer Portal sandbox, which no Wassel switch controls.

## 7. Gaps

- The demo domain question (section 2).
- Whether Direct Post works in the sandbox is not in TikTok's documentation (spec §2.11).
- The mapping of "Your brand" to `brand_organic_toggle` and "Branded content" to `brand_content_toggle` is inferred (spec §2.9).
- TEST needs an approved organic video in a reviewer sample project (status, B1).
