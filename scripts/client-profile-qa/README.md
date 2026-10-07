# Client profile browser checks

Start the reserved Vite server on port 5203 without a configured Supabase database, then run:

```powershell
node scripts/client-profile-qa/check.mjs
```

Uses the installed Chrome executable and `playwright-core` already in the app dependencies. All fixtures and mutations stay in the preview's in-memory store. Private-file rendering is excluded because it requires authenticated database access.

Generated `desktop-ar.png`, `mobile-ar.png` and `mobile-en.png` are local ignored review artifacts. The script fails on browser errors, horizontal overflow, incorrect save versions, overwritten values, permission failures or wrong tab destinations.
