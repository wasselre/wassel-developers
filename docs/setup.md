# Get started

`/setup` is the company's first-run guide. It derives completion from saved business data; nobody can store a "done" tick. The home page shows a slim banner while a required item is open. A person who can skip items can hide that banner for their account on that device. Their first home-page visit on a device opens `/setup` once, without redirecting any other route.

## Permissions and API

- `setup.view` (system): open Get started. A role holding it in any workspace grants it; the browser takes the strongest scope across that person's workspace roles.
- `setup.skip` (system): mark an item not needed or restore it. The person also needs the item's workspace configure permission. Skips are company-wide, record actor/time/reason, and are audited. A real done-check takes precedence over a skip.
- Both keys are seeded to every workspace's `manager` role and the Technical `admin` role. System owners pass access checks without a role-name decision at runtime.
- Each workspace item also requires its `settings_key` or the workspace's existing configure right, and an actual workspace of that kind. The item's link has its own normal page grant.
- The team card appears only with `users.invite`; each invitation uses the existing person save, `workspace.members.manage`, invitation persistence and `inviteUser` flow. A failed row can be retried without resending successful rows.

`app_setup_status()` is read-only and returns only the caller's visible items. `app_setup_skip()` and `app_setup_unskip()` change only setup state and its audit entries. `app_setup_progress()` is service-role-only and returns `{ key, state, required }` for company-side fleet progress; it has no browser grants and returns no labels or personal data. The fleet scheduler and Console display are outside this company-side task.

An item's `module` is checked on the server through `app_private.module_on(text)` when that function exists. The call is dynamic and guarded with `to_regprocedure`, so either migration order works. A missing module function means on, as agreed with the editions stream. An item's optional `service` is checked in the browser with `serviceOn`; it is not a permission substitute.

## Items and evidence

Required means it counts in the banner's remaining work. Optional items can still be completed or marked not needed.

- Technical:
  - `company_details` (required): a legal/display name, Saudi-format VAT number and address in the company profile or stored invoice-buyer details. `app_company_billing_save` checks `company.profile.manage`, accepts only the company/buyer fields, validates the 10-digit CR and 15-digit VAT beginning and ending with 3, and updates the profile and buyer atomically. It cannot change issuer, plan or margin. The same save is used by Company Settings.
  - `team_invited` (required): an active workspace member with an active user account who is not a system owner.
- Sales:
  - `sales_team_ready` (required): active members in the seeded `manager` and `agent` roles.
  - `sales_project_added` (required): a record in the `all_projects` model.
  - `sales_capture_on` (required): the saved Sales `capture.enabled` setting is true.
- Marketing:
  - `marketing_brand_ready` (required): the saved brand has a logo, at least one colour and at least one house rule.
- Projects & Inventory:
  - `inventory_project_units` (required): an `all_projects` record linked from a `units` record through `inventory_id`.
  - `inventory_price_list` (optional): a current client-sendable `price_list` file linked to a project, using the same `file_may_leave` rule as Project material.
  - `inventory_payment_plans` (optional): a unit with a nonempty saved `payment_plans` array.
- Property management:
  - `property_unit_managed` (required): an active managed unit linked to an active building.
  - `property_manager_assigned` (required): an active unit/building pair with a manager on either the unit or building.
  - `property_imported` (optional): a portfolio import whose status is `applied`.
  - Rent remains off until an accountant's posting rules and approver are recorded. This is an explanation on the page, not a task.
- Procurement:
  - `procurement_approvers_set` (required): an active member whose role grants request or award approval.
  - `procurement_links_chosen` (required): the Procurement settings contain an explicit Legal-exemption choice; JSON null is a saved choice.
  - `procurement_suppliers_added` (optional): an active supplier with approved or provisional trade status.
  - `procurement_single_quote_chosen` (optional): the single-source-reason setting has a saved boolean value.
- Finance:
  - `finance_cost_codes` (required): an active cost code.
  - `finance_approval_limits` (required): a nonempty saved approval-limits object.
  - `finance_budget_basis` (required): an explicitly saved `total` or `before_vat` basis.
  - `finance_payees_ready` (optional): an active party with a verified bank account.
  - `finance_export_chosen` (optional): a saved export-layout object.
- HR:
  - `hr_enabled` (required): the explicit HR workspace switch is on.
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
- HR's leave policy starts with editable legal defaults. There is no saved "policy confirmed" marker, so the presence of those rows cannot prove confirmation. HR also has no confirmed employee-import result to check.
- WhatsApp, calling/Hatif, social and advertising connections, AI writer/designer activation and wallet top-up belong to their named streams. Their items and checks must use the extension recipe above.

## Verification

- `npm run test:setup:db`: synthetic PGlite access, atomic company/buyer save, skip, service-only progress, missing-hook, module and workspace evidence checks.
- `npx vitest run src/lib/setup/*.test.ts src/lib/access/workspaceProfile.test.ts src/lib/companyProfile/format.test.ts`: registry, progress, home decisions, invitation retry/persistence and access tests.
- `node scripts/verify.mjs`: the repository's diff-related guards and checks.

No migration, live company, external invitation provider or production flow is exercised by those local checks.
