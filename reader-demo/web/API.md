# What the pages ask the server for
All answers are JSON, except a page image and a saved file. A failure is any answer that is not 2xx, with `{code}` (table at the end). The pages own the words in both languages: the server never sends a sentence to show, except the Reader's and the checker's own `text`, written in English.

**Who may ask.** Any page of the server (`/`, `index.html`, `review.html`) sets the cookie `wassel_page`. The browser sends it back by itself and the page cannot read it. Without it every call below answers 403 `not_allowed`; so does another address than `127.0.0.1` or `localhost`, and a call from another site. The cookie stays the same after a restart, as long as the run folder is the same.

| # | Call | Sends | Returns |
|---|---|---|---|
| 1 | GET /api/files | | `{files:[file]}` newest first |
| 2 | POST /api/files (multipart) | `type`; `file`, or for a project `list`, `plans`, `brochure` | `{file}` at once; reading goes on behind |
| 3 | GET /api/files/:id | | `{file}`; asked every second while waiting or reading |
| 4 | POST /api/files/:id/stop | | `{file}`; changes nothing if the file is not waiting or reading |
| 5 | POST /api/files/:id/read | | `{file}`: read again, only after stopped or failed; it goes to the end of the line |
| 6 | DELETE /api/files/:id | | 204; the page asks first in a pop-up and sends this after the yes |
| 7 | GET /api/files/:id/result | | `{record}`; 409 `not_ready` before the reading is finished |
| 8 | POST /api/files/:id/answer | `{home or null, question, value}`; null value = leave empty; null home = a file question | `{record}` |
| 9 | POST /api/files/:id/homes/:home | `{state:"open"\|"confirmed"\|"left_out"}` and/or `{values:{price:914000}}` | `{home}`; a typed value does not close a question, only call 8 does |
| 10 | POST /api/files/:id/confirm-all | | `{record}`: confirms only open homes with no open question |
| 11 | GET /api/files/:id/save?format=xlsx\|json | | the file; its state becomes `saved` |
| 12 | GET /api/files/:id/pages/:n | | the image of page n, from 1. Every `picture` below is already this address |

**Sending a document (call 2)**
- `file` and `list` may be sent several times in one call. In the order sent they are the pages of ONE document (pictures or PDF). `plans` and `brochure` are one PDF each; a second one is ignored.
- `floor_plan`: one PDF where each page is one floor. Or pictures: the first is the floor, the others are the printed pages, first the page the floor was cut from.
- The same document sent again in a new call is a new file with its own id. It is read again and paid again.

**Saving (call 11)** is refused with 409 `homes_open` and `{open:n}` until every home is confirmed or left out AND every file question has an answer (null counts as an answer). `open` = open homes + file questions without an answer. An open file question does not stop a home from being confirmed.

**A change after saving.** Calls 8, 9 and 10 put a `saved` file back to `review`. Their answer does not hold the state of the file: ask call 3.

## Shapes
- **file** `{id, name, type, state, pages_done, pages_total, homes, added_at, message}`. type: price_list, unit_plan, floor_plan, project. state: waiting, reading, review, saved, stopped, failed. `message` is null, or on a failed file: `reading_unavailable` (the reason is in the window of the server: no key, no limit, the AI did not answer) or `file_unreadable`. A file that is too big or of a wrong type is refused in call 2, so it never gets into the list.
- **record** `{kind, file_questions, file_notes, homes}`, and for a project `plan_pictures`: the images of all plan pages, in order. file_notes `[{code, text}]` are only to read.
- **home** `{id, label, numbered, page, picture, spot, values, rooms, questions, checker, state}`. state: open, confirmed, left_out.
- **numbered** false = no number was read for this home; the label is then only its place in the list. For a unit_plan the label is the name of the file.
- **spot** `{x,y,w,h}` in shares of the page, 0 to 1; null = no mark. In a floor_plan it also has `point: true`: a small square round the middle of the flat, not its walls.
- **value** `{key, value, from, unsure, read}`. null = not known. `read` = what the Reader read. `from` = where it was read, a few English words (`list, page 3`), or `person` after a change.
- **value keys**: number, building, floor, type, area, price, status, bedrooms, bathrooms; on a unit_plan also other rooms it counted (majlis, living, kitchen, maid ..); on a project also plan_page. status: available, reserved, sold. type: flat, villa, townhouse, or the file's own word.
- **plan_page** also has `picture`: the image of the home's plan. It follows the page the person picks; null = no plan. (`picture` of the home itself is its page in the price list.)
- **question** `{id, code, field, text, choices, answer}`. choices `[{value, from}]`, may be empty. `answer` is missing until answered; null = left empty. code: missing, status_by_mark, no_plan, currency, room_size, room_name, rooms_without_name, two_counts, unsure_count, check, other.
- **rooms** `[{name, floor, length, width, area, from, unsure}]`, for unit_plan and project. **checker** `[{field, text}]`, only for price_list; else empty.

## Codes
| Status | Code | When |
|---|---|---|
| 400 | `bad_request` | the body cannot be read; unknown `type`, `state` or `format` |
| 400 | `no_file` | a file is missing; a project needs all three |
| 400 | `bad_value` | the value does not fit the field, or the home has no such field; nothing is changed |
| 403 | `not_allowed` | no cookie, another address, or another site |
| 404 | `not_found` | no such file, home, question, page or call |
| 409 | `not_ready` | asked before the reading is finished; or read again while not stopped or failed |
| 409 | `home_has_questions` | a home with an open question cannot be confirmed; it can be left out |
| 409 | `homes_open` | see Saving; comes with `open` |
| 413 | `too_big` | over 200 MB in one upload (`READER_MAX_MB` changes it), or over 1 MB in calls 8 and 9 |
| 415 | `wrong_type` | not a PDF, JPG or PNG by its content; plans and brochure: only PDF |
| 415 | `file_unreadable` | a PNG that does not open |
| 500 | `failed` | something broke; the reason is only in the window of the server |
