# ManyChat «تجاهل» → not qualified

Owner decision, 18 October 2026. Migration `20261019000000_alkhoyool_manychat_ignore_tag.sql`.

## What it does

A client whose ManyChat contact carries the **«تجاهل»** tag (id `49031439`):

| Client's stage | What happens |
|---|---|
| «جديد» or «مهتم» | Becomes **«غير مؤهل» / «غير مهتم»**, marked `not_qualified_source = manychat_ignore` (with the stage and status it had before). Its open tasks are cancelled (`cancel_reason = manychat_ignore`, unassigned). |
| «غير مؤهل» or «خاسر» | Stage unchanged; open tasks cancelled. |
| Anything further along (visit booked, visited, reservation, closed) | Left alone, tasks included. |

**While the tag stays**, any new task for the client (from the bot, calls, WhatsApp, or by hand) is created already cancelled and unassigned, like test numbers. This applies at stages «جديد», «مهتم», «غير مؤهل» and «خاسر».

**When the tag is removed** in ManyChat, a client this rule made «غير مؤهل» returns to **«جديد» / «جديد»**, and new tasks are allowed again. A client that was «غير مؤهل» for another reason stays as it is. A client with two ManyChat contacts stays «غير مؤهل» while either one still has the tag.

## How it knows

- The tag's state comes from ManyChat's own `tag_added` / `tag_removed` events in the mirror (`alkhoyool_manychat_items`, brought in by the collector). The latest event wins, so an older event read late never flips it.
- A trigger on new mirror events (`zz_alk_manychat_ignore`) applies the rule within one collector cycle of the tag reaching the app.
- A contact linked to a client later (a new client, a phone change) brings the rule with it.
- State per contact: `alk_manychat_ignored` (tagged_at, removed_at).
- The tag id lives in `alk_manychat_ignore_tags`; another tag can be added there with the same meaning.

## Clients already tagged on 18 October

The migration adds the rule only. Clients already tagged were classified afterwards in short batches (so the app-wide sales lock is never held long):

```sql
SELECT alkhoyool_private.manychat_ignore_sync(contact_id)
  FROM (SELECT DISTINCT contact_id FROM public.alkhoyool_manychat_items
         WHERE account_id = '1569714' AND item_kind = 'system'
           AND payload->>'sourceEventType' IN ('tag_added', 'tag_removed')
           AND payload->'model'->>'tag_id' = '49031439'
         ORDER BY contact_id LIMIT 25 OFFSET <n>) z;
```

Result on 18 October: 526 contacts currently tagged. 487 clients became «غير مؤهل» (481 from «جديد», 6 from «مهتم»). 32 were already «غير مؤهل». 7 further along were left alone: 3 «مغلق ناجح», 2 «موعد زيارة», 1 «زيارة», 1 «طلب حجز». None had open tasks at the time.

## Checks

- `node scripts/manychat-ignore/checks.mjs` (7 PGlite checks)
