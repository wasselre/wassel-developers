# Edition contradiction register

Use this register when a feature called core does not fit both a developer's job and a marketer's job. The aim is
to keep one product and one schema without hiding a real difference behind a name.

## Resolution order

Try the cheapest step first. None of the steps needs a separate database schema.

1. **Setting with a per-edition default.** If the same job uses different words or steps, keep the feature core
   and make the difference a setting. Put its default in `config/editions.json` `defaults`. Sales stage names are
   an example.
2. **Split into a module.** If one part fits only one edition, keep the shared part core and make the extra part
   its own module. For example, reservations that hold units belong to developer sales; the client list stays
   shared.
3. **Move the module to one edition's default set.** If the whole feature fits only one side, include it in that
   edition's starting set. Another company can still buy the module.

**The owner decides which step applies.** Record the decision and its guarding test below. Do not resolve a
contradiction by copying code or hard-coding a customer or edition branch.

## Five checks

Run these checks from earliest to latest:

1. Before building, the business-workflow reviewer checks every core feature against a developer's job and a
   marketer's job in the acceptance brief and `FEATURE-REVIEW.md`.
2. On every push, `scripts/product/check-modules.mjs` refuses shared code that imports an edition module's files.
3. On every push, tests run with both the Developers and Marketers entitlement sets.
4. Before clients receive a release, it pauses at both test companies until a person checks both.
5. After release, a monthly report lists settings that most companies of one edition change away from the default.
   A default most companies change is the wrong default for that edition.

## Owner question: grandfathering and money (2026-11-11)

Open for the owner: What does "grandfathered" mean for money — free until when? How does an existing customer
company move to an edition plus add-ons? What does a wallet purchase do over a grandfathered row?

**ASSUMED until the owner decides:** Grandfathered rows stay in place, with no free-until date, until the owner
converts the company with
`scripts/fleet/entitlements.mjs apply-edition --allow-company <slug> --replace-grandfathered`. During conversion,
each paid add-on the company uses is first written as a `custom` row with a note. A wallet purchase over a
grandfathered row keeps it open-ended, with no `paid_until`, and logs the purchase.

## Register

When an entry is resolved, replace "open" with the chosen step and name the test that protects the decision.

| Date | Feature | Step chosen | Guarding test | Decided by |
| --- | --- | --- | --- | --- |
| 2026-11-11 | Careers/Hire versus HR "recruiting not in v1" | **Open** — no step chosen; owner question 7 asks whether they stay Wassel-only or become a later HR add-on | To be named with the decision | Owner; awaiting decision |
| 2026-11-11 | Sales split into core sales, `sales_developer` and `sales_marketer` | **Step 2** — split into a module | `scripts/product/check-modules.mjs` import boundary | assumed by the build, awaiting owner |
| 2026-11-11 | Per-edition sales stage labels and order | **Step 1** — setting with a per-edition default | `entitlements.test`: "Marketers catalogue keeps closed-stage values" | assumed by the build, awaiting owner |
| 2026-11-11 | Projects & Inventory for marketers: other developers' projects | **Step 2 later** — ED-72, deferred | To be named with ED-72 | assumed by the build, awaiting owner |
