# The WhatsApp workspace «واتساب»

Owner decision, 15 Dec 2026: WhatsApp is its own workspace, holding both WhatsApp products. One is the Business
solution: salespeople's own numbers on the cloud phone (module `whatsapp_line`). The other is the official numbers on
Meta's platform (module `whatsapp_official`). Placement and page details come from the study
(https://claude.ai/artifact/LybGj53kY5XXXxzPtQVuS5).

Sales keeps its chat section, `/sales-workspace/whatsapp`.

## Address and sections

`/whatsapp-workspace/:section`. The code is in `src/pages/WhatsApp/`, with the page grants in
`src/lib/whatsapp/pageGrants.ts`.

Each section opens by its own key and shows only when the company has one of its modules.

| Section | Address | Opens with | Modules |
| --- | --- | --- | --- |
| «المحادثات» | `inbox` (and `inbox/:recordId`) | `whatsapp.inbox.view`, plus the chats record type | either product |
| «الحملات» | `campaigns` | `whatsapp.broadcasts.view` or `.send` | official |
| «القوالب» | `templates` | `whatsapp.templates.manage` | official |
| «الردود الآلية والمساعد» | `automations` (`?view=flows` or `assistant`) | `whatsapp.automations.view` or `.manage`; `whatsapp.assistant.view` | official for flows, `ai_agent` for the assistant |
| «الخطوط» | `lines` (`?view=wassel` «أرقام الموظفين» or `official` «الأرقام الرسمية») | Technical `connections.manage`, or `whatsapp.lines.*`, `whatsapp.usage.view`, `whatsapp.official.connect`, `whatsapp.alerts.manage` | each page its own product |
| «إعدادات المساحة» | `settings` | `whatsapp.tags.manage` or `workspace.settings.view` | either product |

A section with nothing in it for this person is not shown. For example, «الردود الآلية والمساعد» is hidden when the
person holds the assistant key but the company has no `ai_agent`.

«جهات الاتصال والموافقات» and «الاستهلاك والتكلفة» come with step 3: the consent and usage pieces.
- Usage stays on the lines page and the broadcasts page for now.
- Coordinator decision, owner may reverse: an empty section is not shown before its piece is built.

## Old addresses

`/settings/whatsapp?tab=…&section=…` opens the matching section (`whatsappPathForSettings` in `sections.ts`):

| Old tab | Opens |
| --- | --- |
| `lines` and the aliases `numbers`, `add-line`, `official`, `alerts` | lines |
| `messages` / `templates` | templates |
| `tags` | settings |
| `broadcasts` | campaigns |
| `flows`, `ai` | automations |

Other query values travel with the redirect: a broadcast's `?template=&lang=` and the lines' `?view=`.

`/settings/whatsapp-numbers` and `/settings/whatsapp-ai` also open the workspace.

The Settings home card «خطوط واتساب» opens the lines section.

## Permissions

Migration `20261217300000_whatsapp_workspace.sql` changes no one's access.

Seventeen keys moved, and `app_private.permission_moves` records each move.
- Twelve Sales keys moved to new names:
  - `lines.assign`
  - `templates.manage`, `tags.manage`
  - `broadcasts.*`
  - `automations.*`
  - `assistant.*`
- Four Technical keys kept their names:
  - `whatsapp.lines.order`, `whatsapp.lines.cancel`
  - `whatsapp.official.connect`
  - `whatsapp.usage.view`
- `connections.alerts.manage` became `whatsapp.alerts.manage`.

A function, row rule, endpoint or screen that still asks for an old key under its old kind gets the answer of the new
key. In the database that is `app_private.can` and `public.app_user_holds`. In the browser it is `movedTwin` in
`src/lib/access/movedKeys.ts`. `scripts/product/check-access.mjs` accepts such a use when a move covers it.

Twin roles:
- Every Sales role that held a moved key, or `conversations.view`, has a twin here.
  - The twin follows its Sales role, as the Brokers twins do: same names, keys at the same scopes, same members.
  - The twin's members keep their Sales status.
  - The Sales default role's twin is this workspace's default role.
- Every Technical role that held a moved Technical key has a twin with its active members.
  - This twin does not follow the Technical role. From now on these keys are given in this workspace's Roles.

The conversation keys (`conversations.*`) stay in Sales, because `conversations.view` also opens calls and decides
which clients a person sees.
- The chats section's own key, `whatsapp.inbox.view`, went to everyone who held `conversations.view`.
- The chats it shows are still the ones Sales `conversations.view` lets the person see.

Known edge case: a person who is not active in Sales but held a moved Technical key through Technical loses those keys.
This fails closed; the migration raises a NOTICE for each such person. The test company has none.

The workspace has no teams (`NO_TEAMS_KINDS`). No module has `workspaceKind: 'whatsapp'`, so the kind itself is always
entitled. Each moved key keeps its old module, so a plan opens exactly what it opened before.

Checks: `node scripts/test-whatsapp-workspace-database.mjs` compares every old key's answer before and after for each
kind of person, then replays the migration.

## Known follow-ups

- A company with WhatsApp and no Sales: the chats' rows are still filtered by Sales `conversations.view`. The inbox's
  data rule would need to accept `whatsapp.inbox.view` too.
- The panels still ask for the old keys in places (`useHas('sales', 'broadcasts.send')`, the line-order endpoint's
  Technical keys). The moves answer them; rename them as those files are next changed.
- Step 3, in order: lines and health, templates, per-recipient campaign results, consent, usage and alerts.
- AGENTS.md (claimed by another session) still says lines are opened in "Settings → WhatsApp"; that address now opens
  the workspace's lines section. Update the two lines when the file is free.
