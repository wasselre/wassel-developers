# Simplified Client 360 view

The scope is presentation only. Client field definitions, schema, stored values and the complete original editing form remain unchanged. The original PreferencesTab editor is restored byte-for-byte to the feature baseline; the replacement essentials form was removed.

All header actions are grouped under a single Tools / الأدوات button. The tray starts collapsed and reveals the existing actions, including the previous More actions, without changing their callbacks or permissions.

The three primary tabs are:

- **Profile:** compact summaries of identity, phone, stage/status, salesperson, preferences, shortlist and recent sales notes.
- **Activity:** recent records, WhatsApp, calls, assistant history and expandable lead attribution.
- **Linked records:** incoming relationships, the existing private-files panel and optional portal registrations.

Edit client details opens the unchanged full record form. Edit preferences expands the unchanged original preference editor, including all fields, profiles and save behavior. The shortlist shows existing statuses as badges; detailed management opens the existing options and main-project editors. No fields were deleted or renamed and no replacement save path is used for client essentials. Unknown values stay unknown.

Existing tab links resolve to their new sections; preferences links open the original editor. Embedded chat/follow-up views retain close/back behavior. No migration, database edit, capability change or deployment is required for this local change.

## Verification

Start the reserved server with `npm run dev -- --port 5203 --strictPort`. Open `/client-profile-preview.html?recordfiles=0` for synthetic in-memory data. The preview requires no configured database, blocks remote requests and mocks annotations. The original editor uses an in-memory save adapter for testing. Private-file rendering is excluded from synthetic QA because it needs authenticated database access; its original production wiring remains.

`node scripts/client-profile-qa/check.mjs` verifies source equality for model definitions, migrations, full form and preference editor; summary-only default rendering; access to original fields; preference saving and data preservation; old links, history, permissions and mobile Arabic/English. Screenshots are ignored local review files beside the script. Run `powershell -NoProfile -File scripts/verify-session.ps1` for repository checks.

This is local-only until an explicit push/deployment request. The synthetic preview does not verify authenticated production/private-file behavior.
