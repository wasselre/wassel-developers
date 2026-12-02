# Claude skills for Wassel's product method

Five claude.ai skills: a guide for the whole method and one skill per step. Claude works through Wassel HQ's
development space («مساحة التطوير», https://hq.wassel.re) and its connection (the Wassel HQ connector, MCP server `wassel-hq-dev` served by the `hq-dev` function; tools in
`control/supabase/functions/hq-dev/core.mjs`, board conventions in `docs/hq/dev-space.md`). Steps 3 and 4 also read
the app's code: this repository, branch `main` (the TEST company's code), through GitHub in claude.ai or the local
checkout in Claude Code. HQ's screen catalogue and the screens linked to steps are not used by any skill (owner,
2026-12-01): what the app does is read in the code. The method itself is the
owner's explainer (https://claude.ai/artifact/AjGfsDNvTmGyhPP1pGNEzH) and the "Simple plan" tab of
https://claude.ai/artifact/9sDFt2VxXEB6iFsT6DzeZH.

| Step | Skill | Use it when |
| --- | --- | --- |
| All steps (the guide) | [`wassel-product-method`](wassel-product-method/SKILL.md) | Starting, continuing, "where are we?", "what next?": it reads where each process stands, proposes the next step and hands it to that step's skill. It does no step's work itself |
| 1 Gather | [`wassel-gather-sources`](wassel-gather-sources/SKILL.md) | Muhammad met someone, held an interview, found a competitor, report, file or link, or wants to know what research a workspace still lacks |
| 2 Map the business (skill A) | [`wassel-map-business`](wassel-map-business/SKILL.md) | Drawing the workspace's processes and steps from the sources only, arguing steps with no source, recording which operator confirmed a process |
| 3 Map the app (skill B) | [`wassel-map-app`](wassel-map-app/SKILL.md) | Once per workspace (again when its code changes): read the app's code and list the jobs it runs that no process on the map covers, as facts, each a question for an operator whose answer is recorded in the report |
| 4 Improve one process (skill C) | [`wassel-improve-process`](wassel-improve-process/SKILL.md) | 4a explain from the code how the app runs the process today, then one run on TEST by Muhammad, 4b agree the target against the map, 4c tickets for the gap, 4d 5–10 test cases on TEST and the honest status |
| 5 Prove | none (recorded with `wassel-improve-process`) | A real office has run the process in Wassel for a month: one `save_process` with Proven, explained at the end of skill C |

Step 5 has no skill because it is a month of a real office's work, not a conversation with Claude; Claude's only
part is recording the result, and HQ itself refuses Proven for a process no real operator confirmed.

The rules every skill keeps: Claude decides nothing; Arabic on the board, the user's language in chat; `get_board`
before drawing; never claim a source says what was not read in it; stop and ask when sources disagree. Steps 2 and 3
record facts only and never rate or fix: every process stays Not rated until step 4.

Each process also carries a **stage** (`mapping`, `understanding`, `designing`, `building`, `testing`, `ready`)
beside its status. Every skill starts with `list_board_processes`; skill B moves no stage (step 3 is done once for
the whole workspace and marked «اكتمل» in its report); skill C moves a process from `mapping` through
`understanding` … `ready`, each when Muhammad agrees. HQ still accepts `app_mapping`, but no skill sets it; a process
left there counts as `mapping`. On an HQ released before stages, the skills fall back to `list_processes` and skip
the moves.

Each skill is self-contained (its own rules and tool list), because each is uploaded and switched on separately.
The first draft, `wassel-process-map` (it mixed steps 2 and 3), is replaced by `wassel-map-business` and
`wassel-map-app`.

## Upload to claude.ai (the owner)

1. Get the zips: `/Users/rayyanabanumay/Coding/Projects/Wassel/hq-skills/<skill-name>.zip` on the Mac Studio, or
   make one from this folder: `cd docs/hq/skills && zip -r <skill-name>.zip <skill-name>` (the zip holds the folder,
   with `SKILL.md` inside it).
2. In claude.ai, as an organisation owner: Settings → Capabilities → Skills (organisation skills) → upload the zip.
   Do it once per skill. If a skill of the same name exists (for example after an update), replace it.
3. Muhammad switches all five skills on in his own claude.ai (Settings → Capabilities → Skills), connects GitHub
   with access to `wasselre/wassel-developers` (steps 3 and 4 read the code), and connects HQ: in
   HQ, «اتصال Claude» makes his personal key. In claude.ai, Settings → Connectors → Add custom connector: name
   `wassel-hq`, URL `https://kaosxpbflwxggptcfwyr.supabase.co/functions/v1/hq-dev/mcp`, Authentication **No
   sign-in**, and a request header `Authorization` = `Bearer hqd_…` (HQ has no OAuth sign-in). If headers are not
   accepted, use No sign-in with the address from «نسخ عنوان الموصل بالمفتاح» instead (it ends `/mcp/hqd_…`).
   The `claude mcp add …` command HQ shows is for Claude Code in a terminal only.
4. In a chat he starts with «وين وصلنا؟» or "take me through the method" (the guide loads), or asks for a job
   directly («لنرسم عمليات إدارة الأملاك من المصادر», the step's skill loads).

When a tool in `core.mjs` changes name or arguments, update the skills that use it and upload the new zips.
