# Client called back outside the unified number

Salespeople also call from their own phones, outside the unified Maqsam number. A client who did not answer may then call back on that phone. The system never sees that call, so the closed follow-up still says «لم يرد» and the retry it created is still open.

**Sales → أدوات → «تسجيل اتصال عميل من خارج الرقم الموحد»** records that callback.

1. Enter the client's number (05…, 9665…, +9665… or Arabic digits).
2. The client's last five closed follow-ups are listed, latest first, with what each one created and is still pending. The latest one is selected.
3. Choose the result of the client's call and fill in what that result needs (a recontact date, a lost reason, notes).
4. Press «تسجيل النتيجة».

## What the database does (`alk_callback_correct`, migration 20261013200000)

- **Cancels** what the old result created and is still pending:
  - the follow-ups it created (`sales_event_key complete:<id>` or `previous_followup_id`);
  - the message sequence it started, or the one it was a step of, with that sequence's held messages.
- **Records the callback** as a new completed follow-up of the same type. Completed sales history is immutable, so `sales_guard` refuses to change an old result.
  - It has `contact_channel outside_unified_number`, `creation_source callback_correction`, `corrects_followup_id`, and `corrected_result_from`.
  - It belongs to the person recording it.
  - `sales_guard` validates the result and its required fields. `sales_effects` then applies the new result's client status, next task or sequence, exactly as for any recorded outcome.
- **Marks the old follow-up**: it keeps its result and gets `result_corrected_by`, `result_corrected_to`, `result_corrected_at`, and `result_corrected_by_user`. A follow-up can be corrected once; correct the newer one after that.
- **Logs it** in `alk_next_action_events` as kind `superseded`, rule `result_corrected:callback_outside_unified_number`.

## Who can record it

- A Sales member who can see the client and the follow-up: as before, any of the last five closed follow-ups.
- **The salesperson who made the call** (migration 20261025150000), even when the client is not theirs. A salesperson who sees only their own clients loses sight of a client once they close its call: the client keeps its owner, and the retry goes to the owner. They may still record the callback when the client's latest closed follow-up is their own (assigned to them or closed by them).
  - They see only that follow-up, `own_call_only` is true, and «فتح العميل» is hidden.
  - They may correct only that follow-up, so they never replace a newer result that someone else recorded.
  - If someone else recorded a newer result, or they never had a follow-up with the client, the tool says so in Arabic and asks them to have the client's owner or a sales manager record it.
  - `alkhoyool_private.callback_own_latest(client, actor)` decides this, in both `alk_callback_lookup` and `alk_callback_correct`.

## Limits

- The same press is recorded once (`correction_reference`).
- A booked appointment is not recorded here. Use «حجز موعد» in Tools, which closes the open booking calls itself.
- Results that need a visit or another appointment are not offered here either.
