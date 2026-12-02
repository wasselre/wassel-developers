# Claude skills for Wassel's product method

Six claude.ai skills: a guide for the whole method and one skill per step (step 6 is recorded by the step-5 skill).
Claude works through Wassel HQ's development space («مساحة التطوير», https://hq.wassel.re) and its connection (the
Wassel HQ connector, MCP server `wassel-hq-dev` served by the `hq-dev` function; tools in
`control/supabase/functions/hq-dev/core.mjs`, board conventions and the Wassel map's flow tools in
`docs/hq/dev-space.md`). Steps 3 and 5 also read
the app's code: this repository, branch `main` (the TEST company's code), through GitHub in claude.ai or the local
checkout in Claude Code. Step 4 never reads the app: a flow is drafted from the business map, then compared with the
app in step 5 (owner, 2026-12-02). HQ's screen catalogue and the screens linked to steps are not used by any skill
(owner, 2026-12-01): what the app does is read in the code. The method itself is the owner's explainer
(https://claude.ai/artifact/AjGfsDNvTmGyhPP1pGNEzH) and the "Simple plan" tab of
https://claude.ai/artifact/9sDFt2VxXEB6iFsT6DzeZH; both describe the method from before flows (five steps).

| Step | Skill | Use it when |
| --- | --- | --- |
| All steps (the guide) | [`wassel-product-method`](wassel-product-method/SKILL.md) | Starting, continuing, "where are we?", "what next?": it reads where each process and flow stands, proposes the next step and hands it to that step's skill. It does no step's work itself |
| 1 Gather | [`wassel-gather-sources`](wassel-gather-sources/SKILL.md) | Muhammad met someone, held an interview, found a competitor, report, file or link, or wants to know what research a workspace still lacks (including the questions flows and step 3 left for an operator) |
| 2 Map the business (skill A) | [`wassel-map-business`](wassel-map-business/SKILL.md) | Drawing the workspace's processes and steps from the sources only, arguing steps with no source, putting roles, rules and exceptions in each step's own fields, recording which operator confirmed a process |
| 3 Sweep the app (skill B) | [`wassel-map-app`](wassel-map-app/SKILL.md) | Once per workspace (again when its code changes): read the app's code and list the jobs it runs that no process on the map covers, as facts, each a question for an operator whose answer is recorded in the report |
| 4 Design a flow | [`wassel-design-flow`](wassel-design-flow/SKILL.md) | Drafting on HQ's Wassel map how one or more processes should run in Wassel, from the business map only: stations (system user, system, external party), their fields (each with a reason), checks and screen ideas, until every step, decision answer and exception has a place (a station, or the flow's own start or end for a map start or end box) and Muhammad agrees (the flow leaves `drafting`) |
| 5 Bring the flow into the app (skill C) | [`wassel-improve-process`](wassel-improve-process/SKILL.md) | 5a compare an agreed flow with the app (code and one TEST run): each station, field and check marked «موجود», «موجود بشكل مختلف» or «غير موجود»; 5b refine both (the app's way where every decision and exception still has a place; a ticket only where the app leaves an exception nowhere, adds office work or sends the person out of Wassel); 5c tickets from stations; 5d test cases from the real exceptions and the honest status of each process |
| 6 Prove | none (recorded with `wassel-improve-process`) | A real office has run the process in Wassel for a month: one `save_process` with Proven, explained at the end of skill C |

Step 6 has no skill because it is a month of a real office's work, not a conversation with Claude; Claude's only
part is recording the result, and HQ itself refuses Proven for a process no real operator confirmed. Steps 4 and 5
do not need a confirmed process (owner, 2026-12-02); they show whether each is confirmed.

The words (agreed with the owner): business map «خريطة الأعمال» (the processes and steps on HQ's board), Wassel map
«خريطة وصل» (the workspace's flows together), flow «تدفق», station «محطة», field «حقل»; a station's executor is
«مستخدم النظام» (system user), «النظام» (system) or «طرف خارجي» (external party). Flows and processes are
many-to-many, and one station can cover several steps. Status (Not usable, Works, Proven) stays on processes.

The rules every skill keeps: Claude decides nothing; Arabic in HQ, the user's language in chat; `get_board` before
drawing; never claim a source says what was not read in it; stop and ask when sources disagree. Steps 2 to 4 never
rate: every process stays Not rated until step 5. Reports written by Muhammad with Claude (the step-3 report, the
step-5 reports, the proof reports) and the flows on the Wassel map are never evidence for the business map.

**Where things stand.** A process's **stage** is its map's: `mapping`, or `mapped` (its map is enough to draft a
flow from), set by the map skill (A) or the design skill on Muhammad's yes. The work after the map is the stage of
the **flows** covering it, moved with `set_flow_stage` when Muhammad agrees: `drafting` (step 4) → `comparing` →
`refining` → `building` → `testing` → `ready` (step 5, skill C). Leaving `drafting` is the agreement to the draft. A
process is ready in Wassel when every flow covering it is. Status stays per process: Works once all its cases in all
its flows passed, and kept while a newer flow covering it is built unless one of that flow's cases fails. Skill B
moves no stage (step 3 is done once for the whole workspace and marked «اكتمل» in its report; comparing a flow in
step 5 waits for it, drafting in step 4 does not). HQ refuses the old process stages (`designing`, `building`,
`testing`, `ready`, `understanding`, `app_mapping`) since the flow layer (`stage_moved_to_flows`).

**Flows in HQ.** Flows are kept on HQ's Wassel map with the connector's flow tools (`list_flows`, `get_flow`,
`save_flow`, `save_flow_record`, `save_station`, `save_field`, `save_flow_question`, `set_flow_stage`,
`mark_in_app`, `open_station_ticket`, `link_station_ticket` and their delete and order tools;
`docs/hq/dev-space.md`, "Claude's tools for the Wassel map"; connector 1.3.1). The design skill's
`reference/flow-in-hq.md` says which tool holds each part of a flow and a station. A flow's starts, ends and
hand-offs linked to the map's start and end boxes place those boxes in its coverage when the flow really starts,
ends or hands off there, so no station is made only for them, and two flows of a workspace cannot share a name
(`flow_exists`). What HQ has no place for yet (the code read, Muhammad's run on TEST, the test cases and their
results) step 5 keeps in a report «تدفق: <flow title> — الخطوة ٥» (skill C's `reference/step5-report.md`). Flows
saved as reports «تدفق: <title>» before the flow tools are moved into HQ by the design skill. These skills need HQ's
flow layer, live since 2026-12-02 (connector 1.3.1 or later).

Each skill is self-contained (its own rules and tool list), because each is uploaded and switched on separately.
The first draft, `wassel-process-map` (it mixed steps 2 and 3), is replaced by `wassel-map-business` and
`wassel-map-app`.

## Upload to claude.ai (the owner)

1. Get the zips: `/Users/rayyanabanumay/Coding/Projects/Wassel/hq-skills/<skill-name>.zip` on the Mac Studio, or
   make one from this folder: `cd docs/hq/skills && zip -r <skill-name>.zip <skill-name>` (the zip holds the folder,
   with `SKILL.md` inside it).
2. In claude.ai, as an organisation owner: Settings → Capabilities → Skills (organisation skills) → upload the zip.
   Do it once per skill: six zips. If a skill of the same name exists (for example after an update), replace it;
   `wassel-design-flow` is new.
3. Muhammad switches all six skills on in Muhammad's own claude.ai (Settings → Capabilities → Skills), connects GitHub
   with access to `wasselre/wassel-developers` (steps 3 and 5 read the code), and connects HQ: in
   HQ, «اتصال Claude» makes a personal key. In claude.ai, Settings → Connectors → Add custom connector: name
   `wassel-hq`, URL `https://kaosxpbflwxggptcfwyr.supabase.co/functions/v1/hq-dev/mcp`, Authentication **No
   sign-in**, and a request header `Authorization` = `Bearer hqd_…` (HQ has no OAuth sign-in). If headers are not
   accepted, use No sign-in with the address from «نسخ عنوان الموصل بالمفتاح» instead (it ends `/mcp/hqd_…`).
   The `claude mcp add …` command HQ shows is for Claude Code in a terminal only.
4. In a chat, Muhammad starts with «وين وصلنا؟» or "take me through the method" (the guide loads), or asks for a job
   directly («لنرسم عمليات إدارة الأملاك من المصادر», «لنصمم تدفق التحصيل», the step's skill loads). Step 4 is
   best started in a chat that has not read the app's code.

When a tool in `core.mjs` changes name or arguments, update the skills that use it and upload the new zips.
