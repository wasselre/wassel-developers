# ManyChat message mirror prototype

Reuses the session/Context REST pattern already present in
`worker/src/portals/browserbase.ts` and the existing `playwright-core` dependency.
No new Browserbase project, library, database, Sheet or infrastructure is created.

The executable commands are a ten-conversation pilot, a bounded watcher probe and
an offline archive export. This is not yet the all-contact production backfill or
an app integration. The source account is fixed to ManyChat **1569714**.

## Run

Use an authorized local configuration containing:

```dotenv
BROWSERBASE_API_KEY=<existing project key>
BROWSERBASE_PROJECT_ID=<existing project id>
MANYCHAT_BROWSERBASE_CONTEXT_ID=<context authenticated to ManyChat>
```

The Context must belong to that project and have an existing ManyChat login. The
collector command does not create a Context or copy browser cookies. Authenticate manually
in Browserbase Live View when required. Sessions read the Context with
`persist: false`, disable automatic CAPTCHA solving, and stop on login/account
redirects. Recording/logging is disabled. The session timeout is twenty minutes;
the collector requests release in `finally`.

`login.mjs` prepares a ManyChat-only Context in the existing project and parks a
twenty-minute session for manual sign-in. It selectively reads the Browserbase
key/project from the owner's authorized file without copying the environment.
State and temporary Live View links stay in a private folder outside the checkout; no API key is saved
there. After sign-in and opening account 1569714's Inbox, it automatically runs
the ten-conversation closed-thread pilot, writes its receipt and releases the
session while saving the ManyChat login in that Context:

```powershell
node scripts/manychat-mirror/login.mjs --browserbase-config C:/Users/rayan/Claude/wassell-claude-code/.env.local --state C:/Users/rayan/AppData/Local/Alkhoyool/manychat-mirror/1569714-pilot/browser-state/manychat-browserbase-state.json --output C:/Users/rayan/AppData/Local/Alkhoyool/manychat-mirror/1569714-pilot
```

If sign-in uses an emailed one-time link, open that link inside the remote browser
address bar. Opening it only in local Chrome does not authenticate Browserbase.
Run this command again to reuse the saved Context after an expired login session.

Alternatively, after explicit approval to transfer ManyChat session cookies, the
owner can enable Chrome's **Allow remote debugging for this browser instance** at
`chrome://inspect/#remote-debugging`. `cookie-sync.mjs` attaches to that existing
Chrome profile using the exact endpoint from Chrome's `DevToolsActivePort` file
and its browser consent prompt. The installed Playwright channel shortcut drops
the target ID from the second line; the helper preserves it. It waits up to three
minutes for approval. It requires a tab for account 1569714, reads cookies only
for ManyChat URLs, excludes all other domains, then disconnects from local Chrome.
It reuses the saved Browserbase Context, verifies Inbox access, and runs the same
closed-thread pilot. Cookie values remain in memory and are never saved to files
or printed. This can still fail if ManyChat rejects the transferred session.

```powershell
node scripts/manychat-mirror/cookie-sync.mjs --browserbase-config C:/Users/rayan/Claude/wassell-claude-code/.env.local --state C:/Users/rayan/AppData/Local/Alkhoyool/manychat-mirror/1569714-pilot/browser-state/manychat-browserbase-state.json --output C:/Users/rayan/AppData/Local/Alkhoyool/manychat-mirror/1569714-pilot
```

Disable Chrome remote debugging after transfer. The existing Browserbase Context
then holds the transferred ManyChat authentication state for future collectors.

If Chrome's debugging handshake fails despite approval, add `--cookie-file` with
the path to a local **ManyChat-only JSON cookie export** outside the checkout. This
skips the Chrome connection. Common cookie-editor `expirationDate` and `sameSite`
fields are normalized; files containing other domains are rejected. Never paste
cookies into chat or check them into Git. The helper does not delete the owner's
original export. Cookies can still be rejected by ManyChat in the remote browser;
the account/Inbox checks must pass before any archive capture starts.

Live check on 7 October: Chrome 154 debugging was enabled and its approval prompt
accepted repeatedly, but both the channel shortcut and published WebSocket endpoint
timed out before connection. No cookies were read/transferred and no Browserbase
session or archive was created by those attempts. Manual JSON import is prepared
but has not been run.

From the feature worktree, supply only the chosen configuration path. Do not paste
keys into commands, logs or chat. Use a private output folder outside the checkout:

```powershell
node --env-file=C:/path/to/authorized-browserbase.env scripts/manychat-mirror/cli.mjs pilot --output C:/path/to/private-manychat-archive
node --env-file=C:/path/to/authorized-browserbase.env scripts/manychat-mirror/cli.mjs watch --output C:/path/to/private-manychat-archive --cycles 3
node scripts/manychat-mirror/cli.mjs export --output C:/path/to/private-manychat-archive
node --test scripts/manychat-mirror/checks.mjs
```

The pilot selects All chats / All channels / Newest and discovers up to ten
conversations. To choose a representative sample, pass `--ids` followed by up to
ten comma-separated numeric IDs observed in Inbox links. Opening a thread may
change its read state: this side effect still needs controlled verification.

## Archive and restart

- `raw/*.jsonl`: immutable DOM observations including source IDs, text, HTML,
  direction, bot/author markers, original date tooltips, controls and media links.
- `messages.jsonl`: one current record per account/conversation/channel/source ID.
  Updated content replaces the normalized record; raw versions remain available.
- `manifest.json`: checkpoints, channel boundaries, failures and run status.
- `receipt.json`: counts and explicit coverage limitations.

Each raw snapshot is atomically renamed and flushed before its checkpoint. A
restart reopens each thread at its latest page, scrolls older pages again and
deduplicates by source ID. It recovers a raw snapshot even if the process crashed
before checkpoint update. It does not resume directly at an older scroll offset.
Archive and Context locks prevent concurrent runs on this computer. A stale lock
requires inspecting the recorded owner; the collector does not delete it for you.

The watcher checks the latest ten conversations per cycle and captures their
messages until it overlaps a previously archived message ID. It publishes a new
local archive and receipt each cycle. This tests incremental reconciliation; it
does not establish complete account coverage or a guaranteed latency. Cold
conversations need the full inventory/backfill and periodic broader reconciliation.

## Evidence and limits

On 7 October 2026, the connected Chrome browser was used to inspect ten existing
closed WhatsApp conversations. Loaded messages carried distinct `data-mid` IDs and
incoming/outgoing markers. One thread expanded from 14 to 34 message IDs after
scrolling, reaching 4 October. The nine other initially loaded windows contained
111 messages combined. These are UI observations, not a Browserbase archive run.

No image/video/audio elements appeared in those inspected message blocks. Media
bytes, additional channels, quoted messages, source timezone, terminal history
boundaries and read/assignment effects remain unverified. Media URLs alone are
not an attachment backup; links may expire. Timestamps remain raw strings without
invented seconds or UTC conversion. ID-less observations remain only in raw data;
same-text/time hashes are not treated as reliable identities.

Pagination stops after four stable top observations or sixty iterations. A stable
top is marked `stable_top_unverified`; it never sets `fullHistoryVerified=true`.
The pilot cannot certify an entire conversation until source terminal boundaries
and delayed-loading behavior have been verified. A page-limit boundary requires
investigation rather than silent completion.

On 7 October the owner authorized reading the existing Browserbase settings from
Wassel's `.env.local`. A live API check returned HTTP 200 for that configured
project. A ManyChat Context and remote browser session were prepared; the login
page was visibly verified in Live View. Facebook sign-in reached repeated CAPTCHA
challenges before code-delivery choices. The owner stopped that route; the session
was released and its API status verified as COMPLETED. Authentication is pending.
An earlier response-check mismatch created one unused empty Context, named
`alkhoyool-manychat-1569714-fork-57c9e6b6`; its name is recorded in the private state folder
for dashboard cleanup. It has never held credentials or run a browser session.
No history collection, full export, ongoing worker, database import or app read adapter has run. New
messages will not appear in Alkhoyool until a scoped app adapter and runtime are
implemented and verified. Do not use the existing operational `chat_messages`
ingest for historical data: its message triggers can replay sales effects.

Official references: [Contexts](https://docs.browserbase.com/platform/browser/core-features/contexts),
[Sessions API](https://docs.browserbase.com/reference/api/create-a-session),
[Session release](https://docs.browserbase.com/reference/api/update-a-session).
