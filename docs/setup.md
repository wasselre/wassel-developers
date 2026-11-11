# Get started

`/setup` is the company's first-run guide. It derives completion from saved business data; nobody can store a "done" tick. The home page shows a slim banner while a required item is open. A lasting Settings entry shows the number of open required items to anyone who can open the guide.

The home banner's Hide choice and first-home visit flag are intentionally per person and per device. They do not synchronize between devices and remain until that device's application storage is cleared. A person who can skip items can hide the banner; their first home-page visit on each device opens `/setup` once, without redirecting any other route.

## Permissions and API

- `setup.view` and `setup.skip` are `any` workspace permissions, offered in every workspace's Roles catalogue and inherited by the Manager role of workspace kinds created later.
- Both keys are seeded to every existing workspace's `manager` role and the Technical `admin` role. System owners pass access checks without a role-name decision at runtime.
- A person sees ordinary workspace items only when they hold `setup.view` in that item's workspace. Company details appears with `company.profile.manage`; Invite the team appears with `users.invite`. Either company-action key, or `setup.view` in any workspace, opens `/setup`.
- Skipping also needs `setup.skip` and the item's own configure permission in that workspace. Skips are company-wide, record an optional reason of up to 500 characters, actor and time, and are audited. A real done-check takes precedence over a skip.
- Each item's link has its own normal page grant. The team card uses the existing person save, `workspace.members.manage`, invitation persistence and `inviteUser` flow. An existing email adds the selected workspace role while preserving the person's other roles; it does not send a second invitation. Successful rows are not re-sent, while failed rows keep their result and can be retried.

`app_setup_status()` is read-only and returns only the caller's visible items. `app_setup_skip()` and `app_setup_unskip()` change only setup state and its audit entries. `app_setup_progress()` is service-role-only and returns `{ key, state, required }` for company-side fleet progress; it has no browser grants and returns no labels or personal data. The fleet scheduler and Console display are outside this company-side task.

An item's `module` is checked on the server through `app_private.module_on(text)` when that function exists. The call is dynamic and guarded with `to_regprocedure`, so either migration order works. A missing module function means on, as agreed with the editions stream. An item's optional `service` is checked in the browser with `serviceOn`; it is not a permission substitute.

## Company details and the invoice buyer

Company details completes only when the stored buyer on `app_ai_billing_settings` has a name, a Saudi-format VAT number and an address. The name may come from legal or display names. Commercial registration is optional. Saving Company profile in Settings remains a profile-only save through `app_company_profile_save`; it cannot complete this item by itself.

The client's Get started card is the normal source for the buyer. Its `app_company_billing_save` call validates the profile, merges each nonempty buyer value into the stored buyer, and commits both changes atomically. Empty form fields leave existing buyer values unchanged. Legal names fall back to display names after trimming. VAT must be 15 digits beginning and ending with 3. Commercial registration is checked only when a nonempty value is supplied and differs from the stored buyer value, so an unchanged legacy value does not block unrelated edits. The card shows which buyer-derived fields remain missing. It cannot change issuer, plan or margin.

`scripts/fleet/ai-billing.mjs --buyer-file` is only for Wassel corrections, not normal client setup. The next nonempty save of a field in the client's Get started card overwrites that field; empty fields preserve it.

## Items and evidence

Required means it counts in the banner's remaining work. Optional items are counted separately and can still be completed or marked not needed.

- Technical:
  - `company_details` (required): name, valid VAT and address on the stored invoice buyer, as above.
  - `team_invited` (required): an active workspace member with an active user account who is not a system owner.
- Sales:
  - `sales_team_ready` (required): active members in the seeded `manager` and `agent` roles. Creating people and sending invitations requires the Technical `users.invite` permission, normally held by a system owner or Technical administrator.
  - `sales_project_added` (required): a record in the `all_projects` model.
- Marketing:
  - `marketing_brand_ready` (required): the saved brand has a logo, at least one colour and at least one house rule.
- Projects & Inventory:
  - `inventory_project_units` (required): an `all_projects` record linked from a `units` record through `inventory_id`.
  - `inventory_price_list` (optional): a current client-sendable `price_list` file linked to a project, using the same `file_may_leave` rule as Project material. Its configure key is `workspace.settings.manage`.
  - `inventory_payment_plans` (optional): a unit with a nonempty saved `payment_plans` array.
- Property management:
  - `property_unit_managed` (required): an active managed unit linked to an active building.
  - `property_manager_assigned` (required): an active unit/building pair with a manager on either the unit or building.
  - `property_imported` (optional): a portfolio import whose status is `applied`.
  - Rent remains off until an accountant's posting rules and approver are recorded. This is an explanation on the page, not a task.
- Procurement:
  - `procurement_approvers_set` (required): an active member whose role grants request or award approval.
  - `procurement_links_chosen` (required, displayed as “Legal review threshold”): the Procurement settings contain an explicit Legal-exemption choice; JSON null is a saved choice.
  - `procurement_suppliers_added` (optional): an active supplier with approved or provisional trade status.
  - `procurement_single_quote_chosen` (optional): the single-source-reason setting has a saved boolean value.
- Finance:
  - `finance_cost_codes` (required): an active cost code.
  - `finance_approval_limits` (required): a nonempty saved approval-limits object.
  - `finance_budget_basis` (required): an explicitly saved `total` or `before_vat` basis.
  - `finance_payees_ready` (optional): an active party with a verified bank account.
  - `finance_export_chosen` (optional): a saved export-layout object.
- HR:
  - `hr_enabled` (required): HR is on by default when its switch table or HR row is absent; only an explicit off row leaves this item open. The item links to HR settings.
  - `hr_calendar_ready` (required): saved leave-year, weekend, fixed-holiday and holiday settings.
  - `hr_joining_checklist` (optional): a nonempty saved joining-task list.
- Legal:
  - `legal_reviewer_assigned` (required): an active member with `legal.review` in a role.
  - `legal_terms_ready` (optional): approved standard terms.
- Website:
  - `website_domain_chosen` (required): a nonempty primary domain.
  - `website_page_published` (required): the site is online and a due, uncancelled release has at least one page.
  - `website_tracking_added` (optional): a nonempty tracking-tags object.

Every check is `app_private.setup_check_<item-key>()`. Checks use security-definer functions only to read evidence; setup tables and check functions have no browser grants. Tables or functions that may be absent are guarded before dynamic execution. A check returning SQL null is open, never done.

## Add an item from another stream

1. Create an item file under `src/lib/setup/items/`, call `registerSetupItems` with its bilingual labels, hint, existing settings link, kind/order/required flag, and optional module/service.
2. Add one import for that file to `src/lib/setup/items/index.ts`.
3. In that stream's own new migration, insert the `app_private.setup_items` row with `ON CONFLICT (key) DO NOTHING` and create its evidence check. Guard dependencies that may not exist yet.

Until the check function arrives, both status functions **omit** the item rather than pretending it is open or done. The registry rejects duplicate browser keys; the database key is the cross-stream identity. Include empty and done synthetic PGlite coverage and any needed registry/service tests. Do not add company facts or sample business rows to a migration.

## Gaps for the workspace owners

- Sales lead sources have no confirmed saved configuration check in this branch. The Sales journey has a versioned default catalogue, but no distinct evidence that its setup was confirmed rather than seeded; an item needs that confirmation contract.
- Contact capture is enabled by company onboarding and has no app switch. It is therefore not a Get started checklist item.
- Procurement's checklist item covers only the Legal review threshold; there is no confirmed Finance-link evidence check yet.
- HR's leave policy starts with editable legal defaults. There is no saved "policy confirmed" marker, so the presence of those rows cannot prove confirmation. HR also has no confirmed employee-import result to check.
- Invitation Reply-To wording and behaviour belong to the separate email stream, not this company-side guide.
- WhatsApp, calling/Hatif, social and advertising connections, AI writer/designer activation and wallet top-up belong to their named streams. Their items and checks must use the extension recipe above.

## Verification

- `npm run test:setup:db`: synthetic PGlite access and role re-saves, buyer merge/completion, skip reasons, service-only progress, missing-hook, module, HR-default and workspace evidence checks. Its header documents the real migrations attempted, their PGlite blockers and each explicit stand-in.
- `npx vitest run src/lib/setup src/pages/Setup src/lib/access src/lib/companyProfile`: registry, progress, home decisions, invitation retry/membership, company-error mapping and access tests.
- `node scripts/verify.mjs`: the repository's diff-related guards and checks.

No live company, external invitation provider, rendered browser flow or production flow is exercised by those local checks.
