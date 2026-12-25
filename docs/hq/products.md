# HQ products

Owner decisions, 2026-12-23. One place in HQ to run the development of every product and talk about it, instead of
email. It replaces the Goals page, New asks, the daily update form and development tickets as a place of work
(`goals.md` is the record of the earlier page). Client support tickets stay and can start a goal.

## The pages

| Page | Address | What it answers |
| --- | --- | --- |
| My turn | `#/turn` (first page) | who needs my answer (Reply), what I build next (Do), what I must try or agree (Check) |
| Products | `#/products`, `#/product/<id>` | four tabs, one thing at a time: Goals («الآن», then every open goal under the part it belongs to), Discussions (and decisions), Plans and documents, About (what we want, what a client can be told today, who leads, relationships). Earlier tab links open the tab that holds them now |
| Goal | `#/goal/<id>` | its step, one responsible person, its two plans, "Done when", the builder's checklist |
| Discussion | `#/discussion/<id>` | the only place people talk; either plan, in any version, opens beside it and chosen lines are commented on |
| Plan or document | `#/doc/<id>` | the text, its versions, what changed between two of them, who agreed |
| Dashboard | `#/dashboard` | goals live of the total, product by step, what holds most back; no counts per person |
| + (every page) | | the quick actions, linked to any product or goal without opening it |

Products have parts, two levels only. A part's product manager and technical lead are its product's unless set.

## Rules the database keeps

All in `control/supabase/migrations/20261223200000_hq_products.sql`, `20261224100000_hq_plan_types.sql`, `20261224200000_hq_discussion_plan.sql` and `20261225100000_hq_products_glance.sql`, `control_private.hq_pr_run(actor, via, op, args)`.

- **Steps:** Wanted, Planning, Building, On TEST, Live. Building needs a product, a responsible person, an agreed
  technical plan that fits the business plan, and at least one "Done when" line. Live needs every line to work, and a lead marks it. Late, stuck and postponed are
  separate from the step.
- **Who checks:** each line is a business need (product manager), technical (technical lead), or the owner's (money,
  prices, permissions, company access), or a named person. Whoever builds the goal never checks it. A line left with
  nobody can take an independent Claude review, with its report. A failed line returns to the builder alone.
- **Two plans**, on a product and on a goal. The *business plan* says what we imagine and why (product manager or
  business analyst); the *technical plan* says how we build it (technical lead). On a product they cover the whole and
  the order of its goals; on a goal, only that goal. A small goal can do with the technical plan alone, but a business
  plan that waits for an answer is answered before building starts. One that was refused holds nothing up.
- **Versions:** each plan has one current version, and every earlier one stays readable. A change is proposed with its
  reason, and both leads agree. Writing it counts as the writer's own agreement, so the product manager's plan waits for
  the technical lead only, and the other way round. The owner answers for a lead the product does not have.
- **Check again:** a technical version always remembers the business version it was written for. When a newer business plan is
  agreed, the technical lead updates the technical plan or confirms that it still fits (`plan.fits`); building does not
  start before that. A goal already being built keeps going and shows the mark.
- **"Now":** at most eight lines that replace the old text. Anyone but the responsible person, and Claude, saves a draft.
- **Where a discussion belongs:** no discussion is loose. Every list row and the discussion itself name its product, its
  subproduct, its goal and the plan it is about, with the level that plan is of ("Business plan of the subproduct"). The plan
  is one of the plans over its place: the goal's, the subproduct's or the product's (`plans` lists them; any other is
  refused, and a plan no longer over the place is not shown after a move). Starting one asks for the place and, where
  plans exist, the plan or "Not about a plan", which is kept as an answer; a discussion nobody answered for says "Not
  chosen" and has its own filter. Claude is refused without a place. Quoting a plan's lines links a
  discussion that had none. A product's page lists and counts the discussions of its subproducts and their goals.
- **Discussions:** a comment keeps the words and version it was written on. Whoever is asked stays "waited on" until
  they answer or press Seen.
- **Waiting:** goals and products wait on each other or on an outside party, never in a circle.
- **Secrets:** text that looks like a key or password is refused.

## Who may do what

Keys, set per person in Users: `hq.products.view`, `.discuss`, `.plan`, `.build`, `.check`, `.dashboard`, `.manage`. The
migration gives all but `manage` to whoever has `hq.dev.use` or `fleet.release`, and `manage` to active holders of
`fleet.release` (the owner).

## Claude

Every action has a tool on the person's own `hq-dev` connection (My account → Claude connection), under the same keys:
`control/supabase/functions/hq-dev/products.mjs`. HQ records it as "via Claude". Claude shows the text and waits for a
yes before it sends, agrees, decides or deletes. Adding people and changing roles stay in HQ.

## What happens to what was there

- Goals keep their history and go under the product of their workspace; done ones are Live. One that was ready to check
  goes back to Building, so its builder sends it again with a TEST address and its checkers are asked.
- Emails from before can be brought in once with `public.hq_products_bring_emails` (service role): real writer and time,
  marked "From email", nobody told, keys refused. Their text never goes in the repository.
- An ask still waiting becomes an idea in a discussion. The old goals and asks calls only read.
- An open development ticket becomes a goal; the note stays on the Wassel map, and a new note there makes a goal.

## Notices

The phone gets four things: you were mentioned, your answer or decision is needed, something is ready to check, and what
you waited for finished or was postponed. The rest is in one morning summary. Email goes out only when the phone is off
or a notice stays unopened for a day, and an answer to that email lands in the discussion. Quiet hours hold everything.

HQ is a page added to the Home Screen from Safari (iOS 16.4 or later), named "Wassel HQ", with its own icon:
`control/app/public` (`hq.webmanifest`, `hq-sw.js`, `hq/`). The service worker shows notices only; it stores no data.

### Switching them on (all off until every part is set)

1. Deploy `control/supabase/functions/hq-notify` with the other Control functions, JWT check off (the clock proves itself
   with a secret, an incoming email with its signature).
2. Its environment: `HQ_NOTIFY_ENABLED=true`, `HQ_ORIGIN`, `HQ_PUSH_PRIVATE_KEY`, `HQ_PUSH_SUBJECT`, and for email
   `RESEND_API_KEY`, `HQ_NOTIFY_FROM`, `HQ_NOTIFY_REPLY_DOMAIN`, `HQ_NOTIFY_INBOUND_SECRET`.
3. `control_settings`: `hq_push_public_key` (the public half of the push key) and `hq_notify` = `on`. Control's vault:
   `control_origin` and `hq_notify_secret`. The database clock `hq-notify` then posts only when something may be due.
4. For answers by email: receiving on for the reply domain at the mail provider, and its webhook to `/hq-notify/inbound`.

Built to the published web push and mail provider documents. Not yet seen working with a real phone or mailbox.

## Release order

1. The control migration. Until it is in, HQ's product pages fail and the old pages would still work.
2. The functions `hq-dev` and `hq-notify`.
3. HQ itself. Releasing the migration without HQ leaves the old Goals page read-only, so do the three together.

Way back: the previous HQ and `hq-dev` can be put back, but the old Goals page stays read-only until
`control_private.hq_goals_entry` is restored by a new migration. No goal, ask or ticket is deleted by this one.

### The Products table (`20261225100000_hq_products_glance.sql`)

After the discussion-plan migration (it uses `hq_pr_under`), then the screens. It only reads. `products` gains `glance` per product:
the furthest step of a goal still being worked on, live, stuck and late goals, its own two plans (without one, how many
of its goals have it agreed), open discussions, unread messages and open
mentions for the person reading, and the last change. A product's row covers its subproducts, as its page does. To undo it, a new migration takes the `glance`
key out of `hq_pr_read` and drops `hq_pr_glance`. Apply it in one transaction.

### The discussion-plan release (`20261224200000_hq_discussion_plan.sql`)

The migration in one transaction, `hq-dev` right after it, then the screens: the new screens ask the database for `plans`,
and from the migration on Claude cannot start a discussion without a place. The screens from before keep working.

### The two-plan release (`20261224100000_hq_plan_types.sql`)

1. HQ first, and wait until it is live. It works on the database from before: one plan, shown as it was.
2. The control migration, in one transaction. It stops without changing anything if a function it changes is not the
   expected one.
3. The functions `hq-dev` and `hq-notify`. Not before the migration: the old database would take a business plan for the
   only plan. Between the two, Claude cannot start a new plan.

Way back: `hq-dev` can be put back. HQ and the database only go forward: the HQ from before does not know the two plan
types.

## Checks

```bash
npx vitest run control/test/hq-products.test.mjs control/test/hq-products-view.test.tsx control/test/hq-notify.test.mjs control/test/hq-dev-connector.test.mjs
node control/test/rendered/hq-products.mjs
```
