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
| `content.outdated_view` | «مواد قديمة» `/m/outdated`, and the warning line | `content.view`, `campaigns.view`, `studio.view`, `designer.view`, `studio.brochure_make` |
| `content.outdated_update` | preparing an update, «ما زالت صحيحة», «لم تعد مستخدمة» | `content.recheck`, `studio.make`, `designer.make` |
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
the AI budget is closed. «متابعة الحزمة» starts whatever can start now. A style can be changed on the package until its
part has started. Archiving a package keeps its parts; a warning it was answering waits for a decision again.

Requesting a package and preparing an update start AI work, so the likely cost is shown first (`useAiCostConfirm`,
`docs/ai-billing.md`).

## Outdated materials

Two triggers watch the project's facts and flag every approved material of that project — posts, words, designs,
brochures and campaigns — in `app_mkt_material_flags`:

- `zz_mkt_flag_price` on `app_unit_events`: a unit's `total_price` (sale) or `asking_rent` (rent) changed;
- `zz_mkt_flag_sold_out` on `records`: the last available unit of a type in a project stopped being available.

One open warning per material and reason gathers every later change of the same kind (`changes`, `change_count`), so
ten price edits are one warning. A trigger failure is logged as a warning and never stops the unit's own save.

For each warning a person with `content.outdated_update` either:

- **prepares the update** (`flag_prepare`): a package that remakes the material on the project's facts as they are
  now, in its client's styles, marked as replacing it. The update is approved like any work; once its part is approved
  the warning closes as «حُدِّثت» by itself (`zz_mkt_flag_answered`, `zz_mkt_flag_ready`);
- records that it **still holds** («ما زالت صحيحة», with the reason, 3 to 300 characters); or
- records that it is **no longer used** («لم تعد مستخدمة»).

A compact line on «الحزم» says how many materials wait for a decision.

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

## Follow-ups

- The warning line is not yet on the requests page (`ContentTasks`), which another session holds; it is on «الحزم» and
  the «مواد قديمة» tab is in the Content bar.
