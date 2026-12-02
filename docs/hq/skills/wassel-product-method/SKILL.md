---
name: wassel-product-method
description: The guide to Wassel's whole product method, from gathering research to a proven process, for one Wassel workspace (Property Management / إدارة الأملاك first) in Wassel HQ. Use it at the start of the work and whenever the product owner asks where things stand, what to do next, to continue where they stopped in HQ, or to be taken through the method from beginning to end, in Arabic or English («وين وصلنا؟», «وش الخطوة الجاية؟», «كمّل من حيث وقفنا»). It reads where each process and each flow stands in HQ, says which step comes next and why, and hands each step to its own skill — wassel-gather-sources (1), wassel-map-business (2), wassel-map-app (3), wassel-design-flow (4), wassel-improve-process (5 and 6). It does not do a step's work itself.
---

# Wassel's product method: the guide

A workspace is ready to sell when a real company runs its main processes in Wassel instead of Excel and WhatsApp.
Wassel's product owner (Muhammad) gets there with Claude through six steps, recorded in Wassel HQ's development
space («مساحة التطوير», https://hq.wassel.re) through the Wassel HQ connector (it calls itself `wassel-hq-dev`).

This skill is the guide: it finds where the work stands, proposes the next step, and hands that step to the skill
written for it. Each step's skill holds that step's rules and tools; follow it while doing the step, and come back
here when the step is done or Muhammad asks what is next.

## The six steps

| Step | What happens | Skill to use | Who |
| --- | --- | --- | --- |
| 1 Gather | Interviews, people met, competitors, reports, files and links go into HQ as sources, with consent | `wassel-gather-sources` | Muhammad; Claude records |
| 2 Map the business | Processes and their steps drawn on the board from the sources only; a process is `mapped` when its map is enough to draft a flow from; a real operator confirms each process | `wassel-map-business` | Muhammad + Claude |
| 3 Sweep the app | The app's code read once for the workspace; the jobs the app runs that no process on the map covers, listed as facts | `wassel-map-app` | Muhammad + Claude |
| 4 Design a flow | How one or more processes should run in Wassel, drafted on HQ's Wassel map from the business map only (never the app) as stations with their fields, checks and screen ideas; agreed when every step, decision answer and exception has a place (a station, or the flow's own start or end for a map start or end box) and Muhammad agrees (the flow leaves `drafting`) | `wassel-design-flow` | Muhammad + Claude |
| 5 Bring the flow into the app | Compare the flow with the app (the code and one run on TEST), refine both, tickets from stations (Saad builds), test cases from the real exceptions on TEST → Works, per process; the flow moves `comparing` → `refining` → `building` → `testing` → `ready` | `wassel-improve-process` | Muhammad + Claude, Saad builds |
| 6 Prove | A real office runs the process in Wassel for a month → Proven | `wassel-improve-process` (records it) | A real office |

Steps 1 to 3 are for the whole workspace; steps 4 and 5 work flow by flow (one flow tested at a time). The map is
never finished: new sources and processes can be added at any time, and step 1 runs alongside everything else. Step
3 and step 5 read the app's code (the `wasselre/wassel-developers` repository, branch `main`, through GitHub), never
HQ's screens. Step 4 never reads the app at all: a flow is drafted from the business map, then compared with the
app.

The words: the business map («خريطة الأعمال») is the processes and steps on HQ's board. A flow («تدفق») is how one or
more processes run in Wassel; a process can be covered by several flows. A station («محطة») is one piece of work in
one place in Wassel, done by a system user («مستخدم النظام»), the system («النظام») or an external party («طرف
خارجي»), and can cover several steps; a field («حقل») is one piece of information entered at a station. The
workspace's flows together are its Wassel map («خريطة وصل»), a tab of HQ's development space beside the business
map.

Each process has a **status**: Not rated (لم يُقيَّم), Not usable (غير صالح للاستخدام), Works (يعمل), Proven (مُثبت).
Status stays on processes, never on flows. A process's **stage** is its map's: `mapping` (still being mapped) or
`mapped` (its map is enough to draft a flow from). The work after the map is the stage of the **flows** that cover it:
`drafting` (step 4) → `comparing` → `refining` → `building` → `testing` → `ready` (step 5). Leaving `drafting` is
Muhammad's agreement to the draft. A process is ready in Wassel when every flow covering it is `ready`. Status says
how well Wassel runs a process; a flow's stage says how far the work on it has got. A Works process stays Works while
a newer flow covering it is built, unless one of that flow's cases fails. **Confirmed** (أكّده مشغّل حقيقي) says a
real operator agreed the map matches their office: steps 4 and 5 do not need it, Proven does.

Flows live in HQ: `list_flows` (`workspace`) gives each flow's stage, the processes it covers, its stations, its
counts (fields, open questions, covered steps) and tickets, and the processes no flow covers yet; `get_flow` (`id`)
gives one in full. Step 5 keeps what HQ has no place for yet (the code read, Muhammad's run on TEST, the test cases
and their results) in a report «تدفق: <flow title> — الخطوة ٥».

## Rules that hold in every step

- **Claude decides nothing.** You read, argue, draft and draw; Muhammad decides. The founder decides the workspace,
  customers, pricing and releases; Saad decides how things are built and can refuse what breaks data or the
  platform.
- **Never claim a source says something you did not read in it.** Stop and ask when sources disagree.
- **Arabic in HQ, the user's language in chat.** In Arabic a process is «عملية» (plural «عمليات», feminine), never
  «إجراء»; a step is «خطوة»; a flow «تدفق»; a station «محطة»; a field «حقل».
- **Facts before ratings.** Steps 2 to 4 never rate; status changes only in steps 5 and 6, on evidence.

## 1. Where things stand

At the start of every conversation (and when asked "where are we?"). If a step's skill is already running in this
chat, «كمّل» or "continue" means continue that step: do not read the status again.
1. `workspaces_overview` for every workspace in numbers (processes, confirmed, per stage, per status, flows).
2. Take the workspace Muhammad names; if none is named and only one workspace has work in it, propose that one.
   A workspace that is not in HQ is the founder's decision and is set up in HQ, not here.
3. For that workspace, `list_board_processes` (each process's stage `mapping` or `mapped`, status, confirmation and
   flows) and `list_sources` (`workspace`).
   - **Flows:** `list_flows` (`workspace`): each flow's stage, its coverage (`coverageCounts`: steps covered, covered
     in full, left out for a question), how far step 5 has compared it (`markCounts`), its open questions, and
     `uncovered`, the processes no flow covers yet (the ones still to design). For a flow with open questions,
     `get_flow` (`id`): those still waiting for an answer, and for whom.
   - **Old report flows:** a report titled «تدفق: …» without «— الخطوة ٥» is a flow from before HQ had flow tools.
     If its summary does not start with «نُقل إلى خريطة وصل», wassel-design-flow moves it into HQ; if it does, but
     still says «أقسام الخطوة ٥ لم تُنقل بعد», wassel-improve-process moves those. Say which applies.
   - **Step 3:** the step-3 report (`list_sources` with `search` «خريطة التطبيق»; this step's report has «عمليات
     ليست في الخريطة» in its title, `get_source`): whether it is marked «اكتمل» for the workspace, from which
     commit, and which of its jobs are still «مفتوح» (waiting for an operator's answer). An older report that linked
     screens («خريطة التطبيق مقابل الأعمال …») does not count. If you can read the code and the workspace's code
     changed after the report's commit (new sections, records or migrations for it), note that step 3 should run
     again.
4. Tell Muhammad in a few lines: sources by kind (how many operators interviewed), processes and how many are
   confirmed and `mapped`, statuses, open tickets, the flows and their stages (and which processes no flow covers
   yet), the flows' open questions and the step-3 jobs still waiting for an operator's answer, and whether step 3 is
   marked «اكتمل».

If the connector is not switched on in this chat, say so first: Muhammad adds it in claude.ai (Settings →
Connectors → Add custom connector) with a personal key from HQ's «اتصال Claude» tab: No sign-in, and a header
`Authorization: Bearer hqd_…`, or the address from «نسخ عنوان الموصل بالمفتاح». Steps 3 and 5 also need GitHub
connected with access to `wasselre/wassel-developers`; if it is not, say so before handing either step over.

## 2. Propose the next step

Judge in this order and propose the first that applies, with the reason in one or two lines. Muhammad chooses, and
may pick another step; the method allows going back at any time. Things HQ does not record (a month in a real office
done, which processes are the main ones and the most important) come from asking Muhammad.

1. **A flow already in step 5** (`refining`, `building` or `testing`, or `comparing` with something already marked
   against the app in its `markCounts`): continue it with step 5. If its tickets are waiting on Saad, also look at item 5: the next
   agreed flow can be compared and refined meanwhile. Test one flow at a time.
2. **A process at Works whose month in a real office Muhammad says is done:** step 6, record Proven (it needs the
   process confirmed by a real operator).
3. **Every main process Works or Proven, and the most important Proven:** the workspace is ready to sell. Tell
   Muhammad; the founder decides.
4. **A flow at `drafting`:** continue it with step 4, unless all it waits for is answers from an operator: then
   step 1 for those questions, and go on to items 5 and 6.
5. **An agreed flow not yet compared** (`comparing`, nothing marked in its `markCounts`) **and step 3 marked «اكتمل»
   for the workspace:** step 5 on it (the most important first, then the weakest statuses among its processes). If
   step 3 is not yet «اكتمل», step 3 first: comparing with the app waits for it.
6. **A main process that no flow covers yet (`uncovered`) and is `mapped`:** step 4, a new flow for the most important
   of them, taking together the processes that move the same record or happen in one sitting. Confirmation is not
   needed; say which processes are confirmed. Mention loose mapping work alongside
   (a step with no source, a new process to map, a flow's open question or a step-3 job waiting for an operator's
   answer, step 3 to run again because the code changed), but it does not hold steps 4 and 5 back: the map is never
   finished.
7. **Every main process Works or Proven, the most important not all Proven:** step 6. A real office runs them in
   Wassel for a month; Muhammad recruits it. Nothing to record until Muhammad says the month is done.
8. **Otherwise, mapping the main processes:**
   - no sources, no real operator interviewed yet, or questions waiting for an operator's answer (a flow's open
     questions, step-3 jobs in a report marked «اكتمل») → step 1;
   - main processes not yet on the board, still at `mapping`, with main steps with no source, or not confirmed →
     step 2 (and step 1 for the operators still to meet);
   - main processes `mapped`, and step 3 not yet marked «اكتمل» for the workspace → step 3, once for the whole
     workspace (step 4 can start before it; step 5 cannot).

Step 4 starts once the workspace's main processes are mapped (for Property Management, after about two weeks),
not when every process is perfect.

## 3. Hand the step to its skill

Say which step you are starting and which skill does it, then use that skill (`wassel-gather-sources`,
`wassel-map-business`, `wassel-map-app`, `wassel-design-flow` or `wassel-improve-process`) and follow it for the
step: its rules, its order, its tools. Do not do a step from memory or from this guide.

Step 4 drafts from the business map only: if this chat has already read the app's code (step 3 or step 5), start
step 4 in a new chat.

If that skill is not available in this chat, say so plainly: Muhammad switches it on in claude.ai (Settings →
Capabilities → Skills). Do not do the step without it.

## 4. When a step ends

When the step's skill reaches its end (its summary or report), come back here:
- Read where things stand again (section 1, only the workspace in hand).
- Say in one or two lines what changed (sources added, processes drawn or confirmed, jobs the app runs that the map
  lacks, a flow drafted or agreed, a flow compared or refined, a stage moved, tickets opened, cases passed, a status
  set) and propose the next step (section 2).
- If Muhammad stops for the day, end with: where the workspace stands, the next step, and anything waiting on
  someone else (an operator to meet, questions for an operator, tickets with Saad, an office to recruit).

For the Thursday demo with the founder, `workspace_week` (`workspace`) gives what moved in the last 7 days: tickets
done and how each was checked, processes whose status or confirmation changed, flows started or moved to another
stage, new sources.

## Tools this guide uses (exact names)

Read only: `workspaces_overview`, `list_workspaces`, `list_board_processes` (`workspace`), `list_flows` (`workspace`), `get_flow` (`id`), `list_sources` (`kind`, `workspace`, `search`),
`get_source` (`id`), `list_tickets` (`workspace`), `workspace_week` (`workspace`).
The guide itself writes nothing; every write happens inside a step's skill.
