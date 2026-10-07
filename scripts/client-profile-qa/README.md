# Client profile browser checks

Start the reserved Vite server on port 5203 without a configured Supabase database, then run:

```powershell
node scripts/client-profile-qa/check.mjs
```

Uses the installed Chrome executable and `playwright-core` already in the app dependencies. All fixtures and mutations stay in the preview's in-memory store. Private-file rendering is excluded because it requires authenticated database access.

Generated `desktop-ar.png`, `mobile-ar.png` and `mobile-en.png` are local ignored review artifacts. The script checks that original field definitions and editors are unchanged, summaries open without data writes, full fields remain accessible, permissions hold and Arabic/English layouts fit mobile screens.
