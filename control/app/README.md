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

## Layout convention

- One page per file: `src/pages/<Name>Page.tsx`.
- Data calls by area: `src/data/<area>.ts`; `fleet.ts` exports `loadFleet(source)` and accepts an injected RPC source.
- Shared synthetic data: `src/data/fake.ts`.
- Routes: the simple `routes` list in `src/App.tsx`; adding a page is one route entry.
- Shared locale and Riyadh date formatting: `src/i18n.ts`.

Keep provider clients behind injected functions. Offline mode and tests must never require a real control project.
