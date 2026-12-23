# Control operator app

This standalone React app is for Wassel operators, not client deployments. It uses the repository's React, Vite, Tailwind and Supabase packages, but has its own root and entry point. It does not share the main app's deployment binding or runtime.

## Run locally

```sh
npm run control:dev -- --port 5201
```

With no control connection configured, the app uses only synthetic records from `src/data/fake.ts` and displays the sample-data banner in Arabic and English. Setting `VITE_CONTROL_FAKE=1` forces this offline mode. No company data or provider credentials are included in the fake.

A future real connection takes `VITE_CONTROL_SUPABASE_URL` and `VITE_CONTROL_SUPABASE_ANON_KEY` from the environment. Do not put a project URL or key in source. In real mode the app asks for an operator email and verifies a Supabase email one-time code before loading data. The database's `fleet_overview` and `fleet_open_alerts` functions enforce `fleet.view`; a database refusal becomes the no-access state. Cost values are shown only when returned by `fleet_overview`, which enforces `fleet.costs.view`. The browser does not grant either permission.

Run the view and design-rule checks with:

```sh
npx vitest run control/test/fleet-view.test.tsx
```

## Wassel HQ (مقر وصل)

The app opens on Wassel HQ: clients, support tickets, website meeting requests, prices, the change log and the fleet view, routed by the address hash (`#/clients`, `#/clients/<slug>`, `#/tickets/<id>`, `#/requests`, `#/request/<id>`, `#/prices`, `#/audit`, `#/fleet`). Request links retain their originating status tab. The new-request badge refreshes every two minutes and on window focus or visibility, and appears in the browser title. In offline mode the app uses the in-memory synthetic HQ in `src/data/fakeHq.ts`; changes there last until the page reloads.

In real mode the app reads `hq_me` after sign-in. A signed-in account that is not an operator is turned away (a switched-off one is told so). Sign-in is email and password, with an emailed one-time code one tap away; everyone keeps their own name, mobile number, email and password under My account (`#/account`), and holders of `hq.users.manage` add and manage users under Users (`#/users`, Edge Function `hq-users`). Since 2026-11-28 `control_settings.hq_require_aal2` is off by owner decision, so there is no authenticator step; setting it back to on brings the authenticator-app step back before any HQ page, and every `hq_*` database function refuses without it. Buttons are hidden for permissions the operator lacks, but the database makes every decision.

Switches set here are HQ's intention only: `scripts/fleet/hq-sync.mjs push` sends them to the company and `record` stores the company's read-back. Prices start empty; the owner sets them here. Wallet top-ups stay with `scripts/billing.mjs` (see `docs/billing/bank-transfer-topups.md`).

Run the HQ screen checks with:

```sh
npx vitest run control/test/hq-view.test.tsx
```

## Products (المنتجات)

My turn (`#/turn`, the first page), Products, goals, discussions, plans and the dashboard: pages in
`src/pages/hq/products/`, calls in `src/data/products.ts`, sample data in `src/data/productsFake.ts` on the real control
chain. Details, notices and their set-up: `docs/hq/products.md`.

## Development space (مساحة التطوير)

`#/dev` (permission `hq.dev.use`): per workspace, the sources, the process board (`@xyflow/react`), the screens
catalogue with pictures, development tickets and the Claude connection. Pages in `src/pages/hq/dev/`, calls in
`src/data/dev.ts`; in offline mode it runs the real control chain on PGlite (`src/data/devFake.ts`). Details:
`docs/hq/dev-space.md`.

```sh
npx vitest run control/test/hq-dev-space.test.mjs control/test/hq-dev-connector.test.mjs control/test/hq-dev-fake.test.ts
```

## Layout convention

- One page per file: `src/pages/<Name>Page.tsx`; HQ pages live in `src/pages/hq/`.
- Data calls by area: `src/data/<area>.ts`; `fleet.ts` exports `loadFleet(source)` and accepts an injected RPC source.
- Shared synthetic data: `src/data/fake.ts`.
- Routes: the simple `routes` list in `src/App.tsx`; adding a page is one route entry.
- Shared locale and Riyadh date formatting: `src/i18n.ts`.

Keep provider clients behind injected functions. Offline mode and tests must never require a real control project.
