# The brochure designer (AI-24)

Printed project brochures (a vector PDF and one preview per page) made by the AI for the company's own
projects, in the company's own brand. Ported from the source system's brochure designer by intent. Ships
**off**.

## What turns it on

1. `config/studio-brochures.json` `activation.enabled` (product-wide, in code).
2. The company's `mos_brochure_settings.is_enabled` (the fleet sets it with the AI worker).
3. The plan: feature `brochure_design` (module `ai_brochures`). Outside the plan nothing is queued: the
   endpoint refuses and a trigger on `mos_brochure_jobs` refuses too; work queued before the plan changed is
   closed by the AI worker's 5-minute timer with the reason on its row.

## Who may do what

| Permission | Arabic | Seeded to | Opens |
| --- | --- | --- | --- |
| `studio.brochure_make` («Make brochures») | إنشاء البروشورات | roles holding `studio.make` | the Brochures tab, the library, readings, profiles, making and cancelling brochures |
| `studio.brochure_release` («Release brochures for sending») | اعتماد البروشورات للإرسال | roles holding `studio.approve` | releasing a made brochure to be sent (and stopping it), approving a profile, the review list |

Only a released brochure can be sent or put into project material. A made PDF is saved in the project's
Files as `internal_only`, which every send path skips. Its rights, kind, origin and confidentiality change
only inside `public.mos_brochure_release` / `mos_brochure_unrelease` (trigger `files_brochure_rights_guard`),
and it cannot be linked to a record before release (trigger `file_links_brochure_released`). Both guards
are `SECURITY DEFINER` with a fixed `search_path`, so they see the brochure even for a signed-in person who
cannot read `mos_brochures`. A brochure whose back cover has no contact lines is never released, and a
brochure (or a profile with a sample project) is refused at request time while the company profile has no
phone, email or Arabic address; the page says so, naming the company profile, before the cost prompt.
Everyone who opens the page (release-only people through `brochure_status`) sees whether the designer is on
and in the plan.

## The company's identity (product rule 4)

- Colours: four page tones made from the company's Brand palette (`palettesFor`, `worker/src/brochures/layouts.ts`).
- Logo: the Brand logo as its file is; the company's name in the headline type when Brand has none.
- Back cover: «تطوير وتسويق: <company>» (or «تطوير: <developer> · تسويق: <company>» when the project's
  developer is another company), then the company profile's support phone, email and Arabic address, and its
  website. Nothing of it is written in code.

## How it runs

- `brochure_ingest`: a library PDF (another company's brochure, from Files) becomes page pictures (pdftoppm),
  in the private bucket `brochure-library`. No model call.
- `brochure_read`: every page read off its picture, a digest per brochure, then writing types and page
  types, within the reading's budget.
- `brochure_profile`: one writing type becomes a profile (writing plan and page plan on the product's
  layouts), with a sample brochure on a chosen project.
- `brochure_make`: the project's verified facts and available unit types, its own pictures (never one with
  words or a logo on it), the units record type from `app_model_grants`, one writing call, a numbers check
  (a number not in the facts goes back once and is then dropped), Chromium draws the PDF.

Models are the source system's: `claude-sonnet-5-5` reads, `claude-opus-5-5` writes (`mos_brochure_settings`).
Every call goes through `callRole` with feature `brochure_design`, which holds the AI budget first.

Not ported: the source system's street map (a map provider this product has no reviewed capability for)
and its editable-document path (that editor is not in this product).

## Failures

The worker's own words stay in each row's `error` for support. The page reads only `error_kind`
(`app_private.brochure_reason`: not_in_plan, stopped, no_brand, budget, no_pictures, too_little, bad_pdf,
too_few_read, provider, other) and shows a translated message with what to do
(`src/pages/Marketing/studio/brochures/reasons.ts`). A brochure being retried shows no error.
A reading's budget is typed in riyals; the endpoint turns it into the provider dollars the worker counts
(`app_ai_billing_settings.usd_to_sar` and `margin_pct`).

## Checks

- `node scripts/brochures/test-database.mjs`
- `npx vitest run worker/src/brochures api/_lib/studio/brochureActions.test.ts`
