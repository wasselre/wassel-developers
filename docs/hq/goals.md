# HQ development goals

**Replaced on 2026-12-23 by [HQ products](products.md).** This is the record of the earlier page; its data moved there and
its calls only read.

Owner request and decisions, 2026-11-29 (proposal: https://claude.ai/artifact/9DEEN6iRDRcfAcEjfSz1dk, all twelve
recommendations agreed). One place in HQ where the team keeps every product it is building, its full end goal and
what happened on it each day, so goals are not lost between WhatsApp chats and meetings.

## What it is

- **Goal** (`hq_dev_goals`): a name, the end goal in plain words, one responsible person and helpers, start and target
  dates, an optional workspace, a status and the owner's order. Goals sit above the workspaces (the Meta WhatsApp API
  is not one workspace). Changing the end goal keeps the old words (`hq_dev_goal_end_history`) and the goal page shows
  them.
- **Done when** (`hq_dev_goal_checks`): up to 12 short checks; they measure progress.
- **Status**: `on_track`, `at_risk`, `stuck`, `paused`, `ready_to_check`, `done`, `dropped`. HQ also works out
  **late** (target date passed) and **quiet** (no daily update for two working days, Sunday to Thursday, Riyadh), and
  **now** (the responsible person's top three active goals in the owner's order).
- **Daily update** (`hq_dev_goal_updates`, kind `update`): what happened today, what blocks it, the next step, an
  optional status change and up to five https links. Without a goal it is "work outside the goals". Its writer can
  correct it the same day only; later corrections are a new update. HQ writes its own events (created, end goal
  changed, check ticked, status changed, added from an ask) in the same log, kind `event`.
- **Links** (`hq_dev_goal_links`): development tickets, processes and https addresses (GitHub issues). Links only, no
  syncing.
- **New asks** (`hq_dev_asks`): one line for anything asked on WhatsApp, a call or in a meeting. A manager decides:
  new goal, added to a goal (optionally as a done-when check), later, or no.

## Who may do what

| Key | May |
| --- | --- |
| `hq.dev.use` | see every goal, the week and the asks; write and correct their own updates; move a goal between the working statuses; tick checks; link; add asks |
| `hq.goals.manage` (new, seeded to the release-key holder, the owner) | create, edit, order and delete goals; add and remove checks; confirm done (with a note), drop and reopen; decide asks |

Everyone on the team sees everything (decision 12).

## Where

- HQ: **Goals** in the menu (`#/goals`, `#/goals/mine`, `#/goals/week`, `#/goals/asks`, `#/goals/finished`,
  `#/goal/<id>`, `#/goal/new`). Goals sits right after the development space in the menu, so a person holding only `hq.dev.use` still lands on the development space.
- Database: control migration `20261129150000_hq_dev_goals.sql`. One dispatcher, `control_private.hq_goals_run`,
  reached by `public.hq_dev_goals` (HQ) and `public.hq_dev_goals_connector` (service role, the same personal `hqd_`
  tokens as the development space). The development space's own functions are unchanged.
- Claude: the `hq-dev` connector gains `list_goals`, `get_goal`, `post_goal_update`, `edit_goal_update`,
  `set_goal_status`, `tick_goal_check`, `link_goal`, `capture_ask`, `list_asks`, `goals_week`, `save_goal`,
  `decide_ask` and `list_team`. Its instructions tell Claude to show the day's update to the person and post it only
  after they agree (marked "via Claude"), to offer `capture_ask` for new requests, and at the start of a working
  session to name the person's quiet, late or stuck goals.

## Traces and drafts (after the deployed review, 2026-11-29)

- Moving a goal's target date or start date, or giving it to another responsible person, writes a line in its log
  (who, from what, to what), and cards and the goal page say how many times the target has moved. A late goal
  cannot be quietly "un-lated". Migration `20261129160000_hq_dev_goals_trace.sql`: trigger `hq_dev_goals_trace`;
  the two entry points pass through `control_private.hq_goals_entry`, which records the actor for it.
- A goal Claude proposes (`save_goal` with `draft: true` through the connector) is a draft: it carries «مسودة من
  Claude», counts under "need you" for managers, and the goal page asks a manager to confirm it as it is
  (`goal.confirm`) or edit it; saving an edit in HQ confirms it too. Both leave «أكّد المدير المسودة» in the log.
- HQ's synthetic reviewer accounts (`@example.invalid`) never appear in "This week", even when they wrote.
- Undoable actions show the 5-second undo bar (P5.2); user-written text keeps its own direction in either language.

## Decisions kept for later

- Reminder over WhatsApp when a goal goes quiet: after our own WhatsApp line is ready (decision 4).
- A Thursday summary message: later, if the owner wants it (decision 11).
- Update attachments are https links in this release; stored screenshots would need the development space's file
  owner kinds to grow.

## Checks

```bash
npx vitest run control/test/hq-goals.test.mjs control/test/hq-dev-connector.test.mjs
```

## Second deployed review (2026-11-29)

- A draft takes no "Now" place and never turns quiet until a manager confirms it; saving a draft in HQ writes the same `hq_goal_confirm` audit as «أكّد المسودة كما هي», and confirming shows a short saved notice.
- Giving a goal its first target date is said as «حُدّد موعد الهدف» and is not counted under "Target moved".
- Log events made through the connector carry «عبر Claude», as updates do.
- Keyboard: the undo bar takes focus on «تراجع» and gives it back to its place in the page when it closes; closing «المزيد» returns focus to its button.
- Migration `20261129170000_hq_dev_goals_drafts_now.sql` (replaces `hq_goals_row` and `hq_goals_entry` only).
