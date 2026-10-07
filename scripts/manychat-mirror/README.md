# ManyChat mirror collector

Account 1569714 only. Reuses the owner's authorized Browserbase project and saved
ManyChat-only Context, with existing Playwright dependencies. No Google Sheet or
new Browserbase project. Cookie values, keys and CSRF/client headers stay out of
Git and logs. Private archive paths must be outside the checkout.

The internal authenticated Inbox reads were observed and validated on this account;
they are not public ManyChat APIs and may change. Requests validate account/contact
identity and use only three allowlisted paths. No send/acknowledgement/automation
endpoint is replayed. The bootstrap opens an existing closed thread, which may
affect read state. CAPTCHA solving is disabled.

## Running the authorized export

From this feature worktree, paths rather than secrets are passed to commands:

```powershell
node scripts/manychat-mirror/backfill-all.mjs <private-archive> <authorized-browserbase-config> <saved-ManyChat-state>
node scripts/manychat-mirror/transport-cli.mjs watch --output <private-archive> --browserbase-config <authorized-browserbase-config> --state <saved-ManyChat-state>
node scripts/manychat-mirror/transport-cli.mjs export --output <private-archive>
node scripts/manychat-mirror/media.mjs <private-archive>
node scripts/manychat-mirror/publish.mjs <private-archive> unused dry-run
```

`backfill-all.mjs` runs finite seventeen-minute batches in sequential Browserbase
sessions, resuming incomplete history at its saved older cursor. Read starts are
limited to ten per second, with bounded retries/backoff. A failed session retains
its archive; three consecutive runs without progress stop the controller. This job
does not activate an ongoing worker or write to the application. Never run concurrent
jobs against the same archive/Context, including from another output folder.

The watcher performs one bounded newest-activity reconciliation. Cold threads,
older edits, source retention/deletions and field-only changes require wider
reconciliation; this is not universal webhook coverage or a proven latency target.

For a graceful stop, create `<private-archive>/.stop-request`. Jobs finish their
in-flight reads, export the checkpoint, and release/verify their browser session.
Remove that specific marker only when deliberately resuming. Do not force-kill
the collector or remove locks without checking their owners and cloud state.

## Private files

- `raw-transport/*.json`: immutable source responses and observation metadata.
- `profiles/*.json`, `contacts.jsonl`: full retained contact details.
- `messages.jsonl`: source-ID deduplicated messages, full models and author data.
- `system-events.jsonl`: source events such as tags, fields and automations.
- `conversations.jsonl`: raw latest thread metadata, including channel states.
- `manifest.json`: inventory cursor, thread/channel checkpoints and runs.
- `receipt.json`: counts and explicit coverage limitations.
- `media-originals/index.json`: downloaded/failed original-file evidence.
- `browser-state/*`: account/project/Context bindings, no API key.

The legacy DOM pilot uses `raw/*.jsonl` and is kept separately. It captured 227
messages in ten conversations but missed older pages: the transport pilot captured
338 messages and 321 system events in those threads. Stable DOM-top observations
are never accepted as verified earliest boundaries. The cursor-based inventory
reached 11,629 unique contacts and a source terminal cursor. Full backfill counts
are in the private receipt, not hardcoded here.

Original file downloads are scoped to the observed `manybot-files.manychat.io`
and `manybot-files.s3.eu-central-1.amazonaws.com` hosts, omit credentials, reject
redirects, and cap size at 512 MiB with a free-disk reserve. Known incoming media URLs and template headers
are included alongside attachment payloads. Raw attachment
references remain even if bytes expire or cannot be retrieved. Fourteen original
URLs from the pilot downloaded successfully; full media coverage is not verified.

## Prepared app publisher and continuing runtime

The pending migration and Chats read pane are local only. Publishing requires a
reviewed release to independent Alkhoyool and an independently issued target config:

```dotenv
SUPABASE_URL=https://bcarvwvdwybriatohjoz.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<independent Alkhoyool server credential>
MANYCHAT_MIRROR_WRITE_ENABLED=true
MANYCHAT_MIRROR_COLLECTOR_ENABLED=true
```

These dedicated flags do not enable the app's general worker or external actions.
An independently bound target configuration is saved privately outside the
checkout with both capability flags `false`; it has not been activated. After the
explicitly approved locked release and live verification:

```powershell
node scripts/manychat-mirror/publish.mjs <private-archive> <independent-target-config> publish
node scripts/manychat-mirror/runtime.mjs <private-archive> <authorized-browserbase-config> <saved-ManyChat-state> <independent-target-config>
```

The runtime retains discovered activity in a durable pending queue until its
history windows are saved, including across failures/restarts. It reconciles
activity, publishes idempotent changes only to the three
new mirror tables, and stops on failures. Its publisher watermark advances after
all upserts succeed. Do not import historical data through operational
`chat_messages`; existing sales triggers can replay business effects. The read
pane polls the mirror every fifteen seconds but collector/source latency must be
measured live. Missing old items are not inferred to be deletions.

## Normal text reply investigation

`normal-reply.mjs` validates the native one-contact WhatsApp reply intent and
provides an **offline-only UI rehearsal**. It has no executable live-send mode.
The exact native request was observed in a cookie-authenticated Browserbase
session with outbound traffic blocked. See `docs/manychat-replies.md` for the
source evidence, automation side effects and required outbox/confirmation design.

```powershell
node --test scripts/manychat-mirror/normal-reply-checks.mjs
```

## Validation

```powershell
node --test scripts/manychat-mirror/checks.mjs
node scripts/manychat-mirror/database-checks.mjs
npx vitest run src/lib/manychatMirror/client.test.ts
powershell -NoProfile -File scripts/verify-session.ps1
```

Twenty-seven collector/archive/publisher checks, seven synthetic database checks and five
UI-data checks cover scope, repeated messages, pagination, crash recovery, restart
deduplication, foreign-project rejection and read/write permissions. The synthetic
preview is `/manychat-mirror-preview.html` in the reserved development server,
development-only and absent from the production entrypoint. Migration, import,
production feed and continuing activation remain pending explicit release.
