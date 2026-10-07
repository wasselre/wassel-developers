# Simplified client profile

The client profile uses three primary tabs in both the full page and the embedded chat/follow-up view:

- **Profile:** name, phone, assigned salesperson, stage, status, sales notes, preferences, and preferred projects/units.
- **Activity:** recent activity, WhatsApp, calls, assistant history, and expandable lead-source attribution.
- **Linked records:** incoming record relationships, the existing permission-aware private-files panel, and optional portal registrations.

Budget, location and property type are the initial preferences. Bedrooms, area, requirements and the existing preference-profile controls are expandable. Unknown preferences remain empty; the model's existing options and bounds drive the controls. Other stored fields remain available through More → Advanced view.

The compact shortlist uses the existing `client_property_options` records, status metadata and save helpers. Presented and Interested remain distinct. Previous rejected/closed options can be shown; detailed management remains expandable. Main-project interest keeps the existing assignment/routing field. Adding an option uses the existing picker, including its duplicate and eliminated-option protections.

Essentials save only edited, permitted fields, using the loaded record version. Unedited editors adopt other profile-section saves. Dirty editors keep their version and report concurrent edits instead of overwriting them. Notes keep their existing author/time/history format. Preferences retain their shared save helper and location/constraint sidecars. Queued saves are labelled local and pending sync.

Old `?tab=preferences`, `options`, `notes`, `timeline`, `whatsapp`, `calls`, `ai`, `related` and `portals` links resolve to their corresponding new section. Embedded close/back behavior and creation modals remain intact. No model, database, stored-data, capability or integration change is required.

## Local verification

Use `npm run dev -- --port 5203 --strictPort` and open `/client-profile-preview.html?recordfiles=0`. The preview uses synthetic in-memory data, requires no configured database, blocks remote requests and mocks annotation APIs. Its save adapter exercises successful, queued and conflicting outcomes without live writes. The `recordfiles=0` query excludes the private-file component which requires a connected database; its production wiring is retained.

`node scripts/client-profile-qa/check.mjs` checks desktop/mobile Arabic/English, primary tabs and old links, empty budgets, essentials/preferences version handoff, preserved sidecars and notes, shortlist interest, record edit/view denial, true concurrent edits and offline outcomes. It saves three local screenshots beside the script; those files are ignored. Nine navigation regressions run through Vitest. Full verification uses `powershell -NoProfile -File scripts/verify-session.ps1`.

This change is local until an explicit push/deployment request. Production database/private files and authenticated behavior have not been verified by the synthetic preview.
