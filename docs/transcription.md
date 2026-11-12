# Audio transcription (AI-22)

Customers' WhatsApp voice notes and call recordings become text, so people read them under the
message and the WhatsApp assistant and the client summary can use them. Ships **off**.

## What turns it on

1. `config/transcription.json` `activation.enabled` (product-wide, in code).
2. The company's `app_transcription_settings.is_enabled` (the fleet sets it with the AI worker).
3. The plan: feature `transcription` (module `ai_transcription`, `app_private.ai_feature_in_plan`).
4. Calls only: the calling setting `calls.own_transcription`, which decides whether a recording that
   arrived without the provider's transcript (Maqsam, Hatif) is queued at all. When the provider sent
   a transcript, it is used and nothing is queued.

While any of these is off, nothing is queued: `transcription_enqueue_message` answers `switched_off`
or `not_offered`. Work already queued when the plan stops offering the feature is closed by the AI
worker's 5-minute timer (`ai_worker_close_not_offered`).

## How it runs

- Official lines: the inbound handler (`api/_lib/transcription/voiceNotes.ts`, called from
  `api/_lib/whatsappCloud/ingest.ts`) keeps the voice note at `wassel-files/whatsapp-media/cloud/<id>`
  (the copy `/api/whatsapp/cloud-media` also serves) and queues `app_transcription_jobs`. Gateway
  voice notes keep being transcribed by the inbound media job that mirrors them.
- Calls: the calling session's `app_telephony_transcription_queue` is drained by the same lane.
- The AI worker's `transcription` lane converts the recording to a 16 kHz mono m4a, gives fal a
  private 10-minute link, and runs `fal-ai/wizper` with the language detected, then once more as
  Arabic for a clip of 1.5 s or more that came back empty. Every call is metered under the feature
  `transcription` and takes the AI budget's hold first.
- "Nothing said" is saved as empty with status `none`, never invented.
- Before fetching anything from Meta the inbound handler asks `transcription_open()` (read only):
  switched off, it stops; outside the plan the message keeps `transcript_status = 'not_offered'` and
  the chat shows "Not in your plan" under the voice note, never "Could not transcribe".
- The calls' claim (`transcription_call_claim_next`) follows the same company switch as voice notes.
- The WhatsApp assistant answers what a voice note says: when it claims a turn while the chat's newest
  customer audio is still `pending`, the turn moves 15 seconds on at a time, at most 90 seconds after
  the note arrived (`app_private.wa_agent_voice_wait_until`, patched into `wa_agent_claim`).
  `transcription_save` and a final `transcription_fail` bring that turn forward at once. Past 90
  seconds it answers with what it has (`[MEDIA_UNTRANSCRIBED]`).

## Rules

- A transcript never overwrites an existing one: `transcription_save` writes only into an empty
  transcript, the trigger `chat_messages_keep_transcript` keeps any existing transcript against every
  writer, and calls use `app_private.telephony_transcript_save`, which never overwrites either.
- Access: no new permission. A voice note's transcript follows its chat (Sales `conversations.view`,
  through `chat_messages`' row security); a call's transcript follows the call.

## Checks

- `node scripts/transcription/test-database.mjs`
- `node scripts/test-whatsapp-agent-database.mjs` (the assistant waiting for a voice note)
- `npx vitest run worker/src/transcription api/_lib/transcription`
