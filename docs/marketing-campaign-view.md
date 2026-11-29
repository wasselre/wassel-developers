# A paid campaign as it really is

Owner request, 25 October 2026: the campaign pages showed the app's own plan
(«أُنشئ · متوقف», the planned budget, empty results) while Samma - IG1 was
running in Meta. Code only; no migration.

## What the pages show

**Marketing → Campaigns.** Each card shows the campaign's state in Meta, what it
spent since it started and today, its leads (with the new ones) and the cost of
one lead. A campaign that is not in Meta says «ليست في Meta». A click anywhere
on the card opens the campaign (before 26 October 2026 only its name did); the
project link on the card still opens the project.

**A campaign.** First, whether it runs:

| State | When |
| --- | --- |
| تعمل الآن | the campaign is on in Meta, at least one ad delivers, and it spent today |
| مفعّلة · لم تصرف اليوم بعد | on, ads on, no spend reported today yet |
| مفعّلة · لا إعلان يعمل | on, but every ad is paused |
| متوقفة / قيد المراجعة / فيها مشكلة / مؤرشفة | Meta's own state (a problem wins over everything) |
| أُنشئت في Meta · متوقفة | the paused campaign was created in Meta from the campaign page, but the app has not linked it yet (the link is saved with the ad plan, at "Check files and prepare ads"); the page's Meta campaign box reports it (since 29 November 2026) |
| ليست في Meta | the app campaign is not linked to a Meta campaign, and no paused campaign was created for it |

Ads inherit their ad set's and campaign's state in Meta's effective status, so
"ads on" already means the ad set and campaign are on too.

Then a period (since the start, today, yesterday, 7 or 30 days, account days in
Riyadh) and five tabs:

- **النتائج:** the campaign's numbers, day by day and by placement.
- **المجموعات الإعلانية:** each ad set with its state, budget and numbers;
  «إعلاناتها» opens its ads.
- **الإعلانات:** every ad with its design (when the app holds the final image),
  state and numbers. Tap an ad (anywhere on its row) for everything Meta reports
  about it; tap it again, or «إغلاق», to close. Tap its picture to see the final
  design full size in a popup, with its vertical version when there is one.
  Managers can name an ad or switch it off here.
  An ad's design is the final files of the content the app's row for that ad
  (`mos_execution_ads`) was made from, else of the content whose ad creation
  request Meta answered with that ad. One content can serve several ads: on
  26 October 2026 the five Option1 ads of Samma - IG1 were linked to the G1
  designs they reuse.
- **Sorting and filters (both tables, 26 October 2026):** a column's name sorts
  the table by it, the biggest number (or the name from A) first; a second click
  reverses it. Rows without the number («—») always go last. The tables open by
  spend, biggest first. Each column's funnel opens its filter: the first column
  searches the start of a word in the name («G1» finds the G1 ads, not «IG1»)
  and picks Meta's states; a number column takes «من» / «إلى», both included,
  compared as shown (two decimals; Arabic digits work). A row without that
  number is left out. Above the table, «يظهر ٥ من ١٠» and «مسح الفلاتر». Sorting
  and filters stay while moving between tabs. The logic is `tableRows` in
  `src/lib/metaInsights/campaignView.ts`.
- **المحتوى:** the content and ad creation requests, as before.
- **آخر الواصلين:** the latest people from the campaign's ads and their call tasks.

A campaign that is not in Meta shows its plan, the creation in Meta, and its
content only.

## Where each number comes from

- **Meta** (`app_meta_insights_campaign`, imported every 15 minutes): state,
  budgets, spend, impressions, reach, clicks, CTR, CPM and the rest.
- **The app**, never Meta:
  - **راسلوا**: people who arrived on WhatsApp from the ad (`app_ad_tags_list`, distinct phones);
  - **العملاء / جدد / مواعيد / زيارات**: as the dashboards count them (`app_marketing_ads`).
- **Cost per lead:** Meta's spend ÷ the app's leads.

Meta's «conversations started» also count people who never reached WhatsApp.
So the pages never show that count as people; it
appears only in an ad's all-numbers panel, under «المحادثات كما تعدّها Meta».

## Limits

- An ad no customer has arrived from yet has no app numbers: the page says so and
  shows «—», never 0.
- An ad set's app numbers add up its ads, so a person who came from two of its
  ads counts twice. The campaign total counts each person once.
- Reach cannot be added across days: it shows only for «منذ البداية».
- `app_marketing_ads` covers at most 400 days.

## Checking it

`campaign-preview.html` (development server) shows the list, a running campaign
and one not in Meta with synthetic data; no requests. The logic is in
`src/lib/metaInsights/campaignView.ts` with its tests.
