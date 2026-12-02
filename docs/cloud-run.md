# Running a company on Google Cloud (Dammam)

Wassel is moving every company from Supabase and Vercel in Mumbai to Google Cloud in Dammam (`me-central2`): Supabase's own open-source stack on one server per company, and this app on Cloud Run behind a regional load balancer. The plan is in the onboarding folder (`gcp-migration/ACTION-PLAN.md`, Version A).

**Everything here sits behind settings.** With them unset, which is every Vercel deployment today, the code behaves exactly as before. A company switches on the night it moves.

## The settings

| Setting | Where | What it does |
|---|---|---|
| `APP_DATA_ORIGIN`, `VITE_APP_DATA_ORIGIN` | server, browser build, worker, Edge Function secrets | The company's own stack, for example `https://test-data.app.wassel.re`. Replaces `https://<ref>.supabase.co` everywhere. Server and browser must be equal. |

`APP_PROJECT_REF` stays the company's identity: its old Supabase ref. It still names the device caches, the release ledger and the credentials (below).

## The address rule

`assertProjectUrl` (`src/lib/isolation/policy.ts`) and its copies in the worker, the Edge Functions and the scripts accept one database address per deployment:

- **`APP_DATA_ORIGIN` unset:** `https://<APP_PROJECT_REF>.supabase.co`, as before.
- **`APP_DATA_ORIGIN` set:** that exact address, plain https. Every hosted project, the company's own included, is refused, so a forgotten Mumbai address cannot write to the old database after the switch. `VITE_SUPABASE_READ_URL` (the hosted read replica) must stay unset and is ignored.
- **Malformed:** everything is refused. There is no fallback to the hosted address.
- **Outside production** only test addresses are allowed (`.example`, `.test`, `.invalid`, `localhost`), as only fake refs are.
- **The keys name the company.** A hosted address carries the ref; a stack's address does not. So on a stack, the keys must carry a `ref` claim equal to `APP_PROJECT_REF`, and every guard checks it: the build (`VITE_SUPABASE_ANON_KEY`, required for a production build), the server (`deploymentBound()` and the service client), the browser, the scripts' service client, and each Edge Function's service client. A deployment whose four addresses and keys all name another company's stack is refused.

The browser and the server use the same public address, so the links the server signs (files, sign-in) are links users can open.

## What the company's stack needs

- **Gateway address.** GoTrue's `API_EXTERNAL_URL` and Storage's public URL are the stack's public address (`APP_DATA_ORIGIN`), so sign-in links and file links point there.
- **Edge Functions.** The functions container gets `SUPABASE_URL` set to the public address (a self-run stack gives it `http://kong:8000` by default) and the secret `APP_DATA_ORIGIN`. Each function compares the two (`supabase/functions/_shared/projectOrigin.ts`) and refuses to act otherwise. "Verify JWT" is one setting for every function on a self-run stack: it is off, and each function checks the token itself (`supabase/functions/_shared/selfRunStack.test.ts` keeps it so). A self-run stack runs its functions folder as it is, and our functions import files outside their own folder, so they are bundled first: `node scripts/fleet/stack-functions.mjs --out <new dir>` (`--control` for control's). That writes one `<name>/index.ts` each, with only `npm:` imports left for the runtime to fetch, plus `main/index.ts`, the stack's router. The router serves exactly those functions and answers 404 for any other name. The output folder must be new, so no older function can stay behind. The whole folder is swapped in for the stack's functions folder (the old one kept aside to undo), and the functions container restarts. The stack's own event worker (`main/events/`, `main/logging.ts`) stays: the start command runs it, and without it the container doesn't start. `--stack-main <the stack's current functions/main>` copies it into the new folder; otherwise it is copied by hand before the swap.
- **Keys.** Mint the stack's anon and service keys with a `ref` claim equal to the company's `APP_PROJECT_REF`, as hosted keys carry one. Every guard refuses a key whose `ref` is not the company's (the address rule above), and so does the AI worker.
- **Control's functions** deploy with `--workdir control`, which cannot upload a file outside `control/`. Control has its own copy of the address rule (`control/supabase/functions/_shared/projectOrigin.ts`); `audit-isolation` keeps it identical to the company functions' copy and fails any Control function that imports past `control/`.
