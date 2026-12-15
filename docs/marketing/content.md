# Marketing «المحتوى»: packages, outdated materials, styles and picture versions

The Content section (`/m/content` and its tabs) makes and keeps a company's marketing material. This document covers
what the section adds on top of the writer, the designer and the brochure designer (`docs/marketing-sections.md`,
`docs/brochures.md`): one request for a whole package, warnings when a price change or a sold-out unit type makes
approved material wrong, each client's default styles, and a picture's versions and where each is used.

Migration `20261220500000_marketing_content.sql`. Endpoint actions `api/_lib/studio/contentActions.ts`. Browser
`src/lib/marketingContent/`, pages `src/pages/Marketing/content/`. Database checks
`scripts/test-marketing-content-database.mjs`; rendered check `scripts/product/rendered/mktcontent.mjs`.

No capability changes. The writer, designer and brochure workers keep their switches as the capabilities table in
`AGENTS.md` records; a package whose part's worker is off waits and says so. Nothing here publishes.

## Permissions

Each is its own Marketing key, added by the migration and seeded to the roles that already had the access it grows
from, so the release changes no one's access. The owner switches each per role afterwards.

| Key | Opens | Seeded to roles holding |
| --- | --- | --- |
| `content.packages_view` | «الحزم» `/m/packages` | `content.view`, `studio.view`, `designer.view`, `studio.brochure_make` |
| `content.package_make` | requesting, moving on and archiving a package | `studio.make`, `designer.make`, `studio.brochure_make` |
| `content.outdated_view` | «تحتاج تحديثًا» `/m/outdated`, and the warning line | `content.view`, `studio.view`, `designer.view`, `studio.brochure_make` |
| `content.outdated_update` | preparing an update, «ما زالت صحيحة» (a post also needs `content.recheck`), «لم تعد مستخدمة» | `content.recheck`, `studio.make`, `designer.make` |
| `content.styles_view` | «الأنماط» `/m/styles` | `studio.view`, `designer.view`, `studio.brochure_make` |
| `content.styles_default` | choosing a client's default style | `studio.brand` |
| `assets.usage_view` | a picture's versions and uses in the library panel | `assets.library` |
| `assets.edit_image` | «تعديل الصورة» | `assets.add` |

Pages: `PAGE_GRANTS` `marketing_packages`, `marketing_outdated`, `marketing_styles`. The database readers and the
endpoint enforce each key; the browser only hides what the person cannot use.

## Packages

A package (`app_mkt_packages`) is one request: a project, a title, the idea, which parts (words, design, brochure),
goals and whether it is a paid ad or an organic post. Each part is the Studio's own record — a writing card, a design,
a brochure — so it keeps its own approval, permission and worker:

- the words start when the package is requested, in the client's default writing style;
- the design starts once the words are approved, in the client's default design style (a design always needs words,
  so asking for a design alone asks for the words too);
- the brochure starts beside them, in the client's default brochure style.

A part that cannot start says why in plain words on the package (`attention`): its worker is off, its style is missing,
the AI budget is closed, or the person lacks that part's own key (`needs_maker`). Each part starts only with the key that
starts it on its own page (`studio.make`, `designer.make`, `studio.brochure_make`), held by whoever moves the package on:
the package key never opens the writer, designer or brochure designer by itself. Approving the words (`card_approve`)
starts the package's design at once (the design only), with the approver's keys. «شغّل الأجزاء المتوقفة» is a visible button that
starts whatever can start now, after the likely cost. A style can be chosen on the package until its part exists; only
approved styles are offered, and choosing one only saves it: no AI work starts until «شغّل الأجزاء المتوقفة». Archiving a package keeps its parts; a warning it was answering waits for a decision again.

Requesting a package and preparing an update start AI work, so the likely cost is shown first (`useAiCostConfirm`,
`docs/ai-billing.md`).

## Outdated materials

Two triggers watch the project's facts and flag the project's material in `app_mkt_material_flags`
(`app_private.mkt_project_materials`):

- `zz_mkt_flag_price` on `app_unit_events`: the `total_price` (sale) or `asking_rent` (rent) of a unit **on offer**
  changed (a sold or reserved unit's final price is not a marketing change);
- `zz_mkt_flag_sold_out` on `records`: the last available unit of a type in a project stopped being available. When a
  unit of that type is on offer again, its open sold-out warnings close by themselves.

What is flagged, one warning per piece of work:

- approved work and work being made (words being written or waiting for approval, a design being drawn or in review, a
  brochure queued or made), so nothing approved after the change carries the old facts;
- a post covers the words and the design it was made from; a campaign is flagged only while it has no approved post;
- never retired material: what an approved update replaced («حُدِّثت») or what was marked no longer used;
- never the parts of an update still being made: a change that lands meanwhile reopens the warning it answers when that
  update is approved, instead of closing it. "Meanwhile" is commit order, not the clock (`20261221900000`): each warning
  counts its changes (`change_seq`), asking for an update records the count it answers (`prepared_seq`, trigger
  `ac_mkt_flag_prepared_seq`), and the approval reopens the warning when the count grew. Both write the same warning row,
  so its lock orders them; a change committed between asking and the words being written is counted as later, which can
  only ask a person once more. Warnings asked for before that release keep the older time rule.

One open warning per material and reason gathers every later change of the same kind (`changes`, `change_count`), so
ten price edits are one warning. A trigger failure is logged as a warning and never stops the unit's own save.

For each warning a person with `content.outdated_update` either:

- **prepares the update** (`flag_prepare`): a package that remakes the material on the project's facts as they are
  now, in its client's styles, marked as replacing it. The update is approved like any work; once its part is approved
  the warning closes as «حُدِّثت» by itself (`zz_mkt_flag_answered`, `zz_mkt_flag_ready`); a brochure update closes when
  the new brochure is released for sending (`released_at`), not when it is made. A material with no saved goal (a
  campaign, an imported post) asks for the goal of the new words first (`no_goal`);
- records that it **still holds** («ما زالت صحيحة», with the reason, 3 to 300 characters). For a post this is the
  post's own facts check, so it also needs `content.recheck` (the key the post's page asks for) and a post the person
  sees: `app_mkt_flag_post_confirm` records the same `facts_confirmed` event as «ما زالت صحيحة» on the
  post's page, and that event settles the post's open warnings from either place (`zz_mkt_flag_post_confirmed`). One price change flags every material of the project, so the dialog offers a switch
  (off by default, naming the materials) to save the same reason for the other open warnings from the same change (same
  project, reason and unit type) that the person may settle. Each is still its own `flag_decide`; if one fails, the
  dialog names what was saved and what was not, and a retry sends only the rest; or
- records that it is **no longer used** («لم تعد مستخدمة»): it is not warned about again.

A compact line on «الحزم» and at the top of the requests page «الطلبات» says how many materials wait for a decision.

## Styles

Every client has its own writing, design and brochure styles, learned from that client's examples on the writer's,
designer's and brochure designer's own pages, each showing a sample before it is approved. «الأنماط» lists, per client
the person sees, the default of each kind (`app_mkt_clients.writing_profile_id`, `design_profile_id`,
`brochure_profile_id`) and lets a holder of `content.styles_default` choose among that client's approved styles or the
standard style (`app_mkt_style_default_set`). New work for the client starts from it through
`app_private.mkt_client_style`: the writer's new cards, brochures and packages all read it, never the company-wide
default, for another client.

## Picture versions and edits

In the library's side panel, a file that is marketing material shows its versions (the original and every edit made
from it) and everywhere any version is used: posts, publishing, approval pictures (`app_mkt_asset_usage`).

«تعديل الصورة» adjusts light, contrast, warmth, saturation and straightness (±15°) in the browser, on the picture's own
pixels (`src/lib/marketingContent/picture.ts`). Nothing is painted in, moved or removed, so the property stays true; a
turn crops to the largest same-shaped picture inside, so no corner is filled. Saving uploads the result and records it
as a new version (`app_mkt_asset_version_add`): same project, client and rights, its parent the picture it came from,
the edit kept with it. The original never changes. Coordinator decision (owner may reverse): classical adjustments in
the browser, not the AI image edit, which stays behind the designer's own switch.

## Marketing clients

Every reader here filters by marketing client: the chosen client, or every client the person sees, and refuses a
client the person does not see (`mkt_client_denied`). The endpoint checks that every record and project an action names
belongs to a client the caller sees (`guardClients`). The same change makes the older Content readers follow the
client too: the writer's and designer's setup counts, the freshness badges, the post importer, the writer, designer
and brochure lists, and the requests, calendar and publishing views (through `clientView` in the Marketing shell).

## Decisions

Coordinator decisions, owner may reverse:

- picture edits are classical adjustments in the browser, saved as a new version (above);
- `content.package_make` lets a package start writing and design work, as `studio.make` and `designer.make` do;
- the request form has six boxes (project, title, idea, parts, goals, publishing); the call to action is left to the
  writing card, and formats and brochure options use their defaults.

## Work sent back

Turning work down at an approval step (`changes_requested`) reopens it at an earlier step for whoever did that step
before, with the note kept (`data.revision.note`, the round's `rejected_note`). Since 20261226500000 that person also
gets the shared Marketing notice «أُعيد إليك» on Home (Plans and Home's `app_private.mkt_notify_returned`), with the
note, the content's title and a link to `/m/content/<id>` (for a row, its first piece with a title and «(+N)» for its other
live pieces since 20261227300000, a number because one name serves both languages; the link opens the row). The trigger `zz_mkt_content_return_notice` fires only on the first task of a round, and only when the round before
closed `changes_requested`; it calls the helper only once it exists, and a failing notice never fails the return. The
later steps of the reopened round (the approver included), a manual revision and a normal later round send nothing.
