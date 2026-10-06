# WhatsApp agent source audit

Audited local source only, 6 October 2026. Main source checkout HEAD `167f4b2ba7b6d49b9eff7b69c04821cb981ba188`, additional export checkout HEAD `4a6cdc0bfae8497736b7347448be223afdbc8e59`. Relevant later Git objects: `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`, identical to Alkhoyool's recorded source import. No source environment, provider account, business data or production service accessed.

## Which agent is relevant

`docs/prd/ai-agent.md` describes an archived internal chat page, deleted in July; it is not the current WhatsApp agent. There are three overlapping runnable source paths:

1. `api/whatsapp/basic-reply.ts`: fast deterministic greeting/ad/project/unsupported-service classification with a single model fallback. First touch, not a sustained consultant.
2. `wa-agent/runner.mjs` and `skill-basic/SKILL.md`: headless Claude Code jobs, singleton lease, context prefetch and resumable sessions. Its basic skill still instructs at most two replies and then human handoff; comments on the Settings page describe this path.
3. `api/_lib/salesAgent/{turn,brain,conversation,...}.ts`: newer September/October sustained tool-using consultant, selected through responder/brain settings and worker job dispatch. This is the capability baseline for the rebuild.

## Strength and limits

The newer brain is detailed and substantial: up to seven tool rounds within an 85-second deadline; project search with facets and narrowing; unit-level price/room/size/floor/features filtering; named-project and repeated-project handling; saved client profiles including multiple property wishes; call/chat preference readings; project packages and unit links; verified-data questions to reps, answer relay, visits and handoff; Arabic/English voice, exact numeric grounding, one rewrite and fallback; auditable run/tool/search records.

Its prompt contains useful operational detail, including rejecting a cheap two-bedroom starting price for a three-bedroom request and avoiding nearness claims without measured distances. These guardrails are source evidence, not proof of consistently persuasive or accurate live replies. No live answer-quality benchmark, latency distribution or production success rate was verified in this audit.

Important gaps affecting reuse:

- The sustained turn uses forced sends past the per-chat human gate; the older runner warns that a payload must never bypass that gate. Alkhoyool pauses on human takeover and rechecks at commit and delivery.
- A watermark committed before sending prevents a duplicate but can lose the response if enqueue fails afterward. Alkhoyool commits memory, review items and outbox rows together, with fenced claims and explicit uncertain delivery recovery.
- Catalog/project packages involve Finder, geography, tracked public links, outside specialized searches and source-specific operations contacts. Alkhoyool uses its approved own-project registry and actual units; it does not expose arbitrary master projects, SQL, outside sourcing, portal tools or source contacts.
- Visits are inserted directly with a rough/default time and source-specific follow-ups. Alkhoyool captures exact evidence-backed visit requests for confirmation through its existing Sales lifecycle, rather than announcing an unconfirmed booking.
- Floor-plan vision and geographic interpretation depend on additional model/map resources. Alkhoyool initially exposes only reviewed plan/measurement notes; unknown facts go to the rep. It must not pretend to have interpreted pixels or distances.
- Free-text number checks do not prove every qualitative claim or association between several facts. Structured available-unit packages and rejection tests strengthen grounding; real-model evaluation remains required before broad activation.

## Retained versus rebuilt

Retain the useful consultation rules and pure Arabic/type/feature/number guard helpers. Rebuild the prompt, catalog boundary, declared tools, durable state, jobs, review handoff, approval controls and delivery checks around independent Alkhoyool resources. The agent works only with explicitly approved master projects; current campaign attribution remains separate from current client interest. A customer can complete the human Sales workflow without inventory matching, and the agent cannot directly close a task or change ownership/stage/commercial records.

Current implementation is local and inactive. Independent model credentials/model selection, gateway pairing, live migration reconciliation and capability activation are later release steps. Official implementation references: [Claude tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) and [Supabase grants/RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).
