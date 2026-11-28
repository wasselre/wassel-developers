---
name: wassel-product-method
description: The guide to Wassel's whole product method, from gathering research to a proven process, for one Wassel workspace (Property Management / إدارة الأملاك first) in Wassel HQ. Use it at the start of the work and whenever the product owner asks where things stand, what to do next, to continue where they stopped in HQ, or to be taken through the method from beginning to end, in Arabic or English («وين وصلنا؟», «وش الخطوة الجاية؟», «كمّل من حيث وقفنا»). It reads where each process stands in HQ, says which step comes next and why, and hands each step to its own skill — wassel-gather-sources (1), wassel-map-business (2), wassel-map-app (3), wassel-improve-process (4 and 5). It does not do a step's work itself.
---

# Wassel's product method: the guide

A workspace is ready to sell when a real company runs its main processes in Wassel instead of Excel and WhatsApp.
Wassel's product owner (Muhammad) gets there with Claude through five steps, recorded in Wassel HQ's development
space («مساحة التطوير», https://hq.wassel.re) through the Wassel HQ connector (it calls itself `wassel-hq-dev`).

This skill is the guide: it finds where the work stands, proposes the next step, and hands that step to the skill
written for it. Each step's skill holds that step's rules and tools; follow it while doing the step, and come back
here when the step is done or Muhammad asks what is next.

## The five steps

| Step | What happens | Skill to use | Who |
| --- | --- | --- | --- |
| 1 Gather | Interviews, people met, competitors, reports, files and links go into HQ as sources, with consent | `wassel-gather-sources` | Muhammad; Claude records |
| 2 Map the business | Processes and their steps drawn on the board from the sources only; a real operator confirms each process | `wassel-map-business` | Muhammad + Claude |
| 3 Map the app | The app's screens linked to the steps they serve; facts only; screens that serve no step listed | `wassel-map-app` | Muhammad + Claude |
| 4 Improve one process | 4a understand today, 4b agree the target, 4c tickets for the gap (Saad builds), 4d test the real exceptions on TEST → Works | `wassel-improve-process` | Muhammad + Claude, Saad builds |
| 5 Prove | A real office runs the process in Wassel for a month → Proven | `wassel-improve-process` (records it) | A real office |

Steps 1 to 3 are for the whole workspace; step 4 takes one process at a time. The map is never finished: new sources
and processes can be added at any time, and step 1 runs alongside everything else.

Each process has a **status**: Not rated (لم يُقيَّم), Not usable (غير صالح للاستخدام), Works (يعمل), Proven (مُثبت).
It may also have a **stage**: `mapping`, `app_mapping`, `understanding`, `designing`, `building`, `testing`, `ready`.
Status says how well Wassel runs it; stage says how far the work on it has got. **Confirmed** (أكّده مشغّل حقيقي) says
a real operator agreed the map matches their office.

## Rules that hold in every step

- **Claude decides nothing.** You read, argue, draft and draw; Muhammad decides. The founder decides the workspace,
  customers, pricing and releases; Saad decides how things are built and can refuse what breaks data or the
  platform.
- **Never claim a source says something you did not read in it.** Stop and ask when sources disagree.
- **Arabic in HQ, the user's language in chat.** In Arabic a process is «عملية» (plural «عمليات», feminine), never
  «إجراء»; a step is «خطوة».
- **Facts before ratings.** Steps 2 and 3 never rate or fix; status changes only in step 4 and 5, on evidence.

## 1. Where things stand

At the start of every conversation (and when asked "where are we?"). If a step's skill is already running in this
chat, «كمّل» or "continue" means continue that step: do not read the status again.
1. `workspaces_overview` for every workspace in numbers (processes, confirmed, per stage, per status). If the
   connector does not have it (an HQ released before stages), use `list_workspaces`.
2. Take the workspace Muhammad names; if he names none and only one workspace has work in it, propose that one.
   A workspace that is not in HQ is the founder's decision and is set up in HQ, not here.
3. For that workspace, `list_board_processes` (or `list_processes` on an older HQ) and `list_sources` (`workspace`).
   Read the step-3 facts report («خريطة التطبيق …», `get_source`) to see which processes are marked «اكتمل».
   Without stages, a process is in step 4 when it has an improvement report («تحسين: <process>») and is not
   Works or Proven; if unsure, ask Muhammad.
4. Tell Muhammad in a few lines: sources by kind (how many operators interviewed), processes and how many are
   confirmed, how many are at each stage, statuses, open tickets, and any process already in step 4.

If the connector is not switched on in this chat, say so first: Muhammad adds it in claude.ai (Settings →
Connectors → Add custom connector) with his key from HQ's «اتصال Claude» tab: No sign-in, and a header
`Authorization: Bearer hqd_…`, or the address from «نسخ عنوان الموصل بالمفتاح».

## 2. Propose the next step

Judge in this order and propose the first that applies, with the reason in one or two lines. Muhammad chooses, and
may pick another step; the method allows going back at any time. Things HQ does not record (a map agreed, a month
in a real office done, which processes are the main ones and the most important) come from asking Muhammad.

1. **A process already in step 4** (stage `understanding`, `designing`, `building` or `testing`, or the sign above
   without stages): continue it with step 4. One process at a time.
2. **A process at Works whose month in a real office Muhammad says is done:** step 5, record Proven.
3. **Every main process Works or Proven, and the most important Proven:** the workspace is ready to sell. Tell
   Muhammad; the founder decides.
4. **A main process not yet Works, and the main processes confirmed and marked «اكتمل» in step 3:** step 4 on the
   next one (the most important, confirmed, weakest status). Mention loose mapping work alongside (a step with no
   source, a new process to map), but it does not hold step 4 back: the map is never finished.
5. **Every main process Works or Proven, the most important not all Proven:** step 5. A real office runs them in Wassel for a
   month; Muhammad recruits it. Nothing to record until he says the month is done.
6. **Otherwise, mapping the main processes:**
   - no sources, or no real operator interviewed yet → step 1;
   - main processes not yet on the board, main steps with no source, or main processes not confirmed → step 2
     (and step 1 for the operators still to meet);
   - main processes whose map Muhammad says is agreed but not yet marked «اكتمل» → step 3 for those.

Step 4 starts once the workspace's main processes are mapped (for Property Management, after about two weeks),
not when every process is perfect.

## 3. Hand the step to its skill

Say which step you are starting and which skill does it, then use that skill (`wassel-gather-sources`,
`wassel-map-business`, `wassel-map-app` or `wassel-improve-process`) and follow it for the step: its rules, its
order, its tools. Do not do a step from memory or from this guide.

If that skill is not available in this chat, say so plainly: Muhammad switches it on in claude.ai (Settings →
Capabilities → Skills). Do not do the step without it.

## 4. When a step ends

When the step's skill reaches its end (its summary or report), come back here:
- Read where things stand again (section 1, only the workspace in hand).
- Say in one or two lines what changed (sources added, processes drawn or confirmed, screens linked, a stage moved,
  tickets opened, cases passed, a status set) and propose the next step (section 2).
- If Muhammad stops for the day, end with: where the workspace stands, the next step, and anything waiting on
  someone else (an operator to meet, tickets with Saad, an office to recruit).

For the Thursday demo with the founder, `workspace_week` (`workspace`) gives what moved in the last 7 days: tickets
done and how each was checked, processes whose status or confirmation changed, new sources.

## Tools this guide uses (exact names)

Read only: `workspaces_overview`, `list_workspaces`, `list_board_processes` (`workspace`), `list_processes`
(`workspace`), `list_sources` (`workspace`, `search`), `get_source` (`id`), `list_tickets` (`workspace`), `workspace_week` (`workspace`).
The guide itself writes nothing; every write happens inside a step's skill.
