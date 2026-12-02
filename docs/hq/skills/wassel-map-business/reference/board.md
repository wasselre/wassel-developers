# Drawing on the HQ whiteboard

One board per workspace. Each **process** is a frame; its **steps** are boxes inside the frame. Two levels only:
no boards inside boards, no subprocesses. A step that is really a whole job becomes its own process, joined by an
arrow.

## What `get_board` returns

`get_board` (`workspace`) gives `processes` (each frame: id, title, note, rules, x, y, w, h, status, confirmed, who
confirmed, version, source ids, tickets), `steps` (each box: id, processId, kind, title, note, rules, x, y, version,
`sourceIds`, `screenKeys`, tickets), `edges` (arrows between steps; they may cross processes) and `links` (arrows
between processes). Read it before every drawing session and before every
batch of boxes, so you add to what is there and never draw a process or step twice.

## Box kinds

| `kind` | Arabic on the board | Use |
| --- | --- | --- |
| `start` | «بداية: …» / «نهاية: …» | The event that starts the process, and each way it ends |
| `step` | a short verb phrase, «تسجيل البلاغ وفتح تذكرة» | One piece of work by one role |
| `decide` | a question, «هل هي طارئة؟» | The work splits; one arrow per answer, each with its word |
| `note` | «سؤال مفتوح: …», «لا مصدر: …» | Open questions and flags, never a step |

## Coordinates

- A frame: `x, y, w, h` on the board. Default 900 by 400. Leave about 200 between frames. Lay frames out in the
  order the work flows.
- A box: `x, y` is its top-left corner inside its frame. Boxes are about 180 by 70; decisions about 160 by 110.
  Keep the frame's top 56 for its title.
- Arabic reads right to left: the first box near the frame's right edge (x about w − 220), the next 220 to its
  left, a new row 130 lower.
- When a frame fills up, grow it with `move_on_board` (`items: [{kind: "process", id, x, y, w, h}]`) before adding
  more. Move a box with `{kind: "step", id, x, y}`; give it another `processId` to move it to another process.

## Tools

- `add_board_process` (`workspace`, `title`, `x`, `y`, `w`, `h`, `after`): a frame; `after` = the process it follows,
  which draws the arrow between them.
- `add_board_box` (`processId`, `kind`, `title`, `note`, `x`, `y`, `after`, `label`): a box; `after` = the step it
  follows (any process of the workspace), which draws the arrow; `label` = the word on that arrow (a decision's
  answer: «نعم», «لا», «أكثر من 500 ريال»).
- `draw_arrow` (`from`, `to`, `label`, `dashed`): an arrow between any two steps of the workspace, also across
  processes (a hand-off).
- `link_processes` (`from`, `to`, `label`, `dashed`): an arrow between two processes on the process map.
  `unlink_processes` (`id` from `get_board` links) removes one.
- `save_box_text` (`kind: process | step`, `id`, `title`, `note`, `rules`, `boxKind`, `version`): a box's words.
  **`note` and `rules` replace what is there**: read the box first and send the whole new text, keeping what other
  people wrote.
- `save_step` (`id`, `roles`, `rules`, `exceptions`, `version`): a step's roles (who does it, up to 20 entries),
  rules (text) and exceptions (one per entry, up to 50). Only the fields you send change, and each replaces what is
  stored: read the step first (`get_process`) and send the whole list.

## Where words go

- Title: short. Details go in the note and rules.
- Roles (`save_step`): who does it («مدير الأملاك»). Flows collect their roles from here.
- Note: how often, numbers the sources give, and which source said it («المصدر: مقابلة أبو فهد 2026-11-20»).
- Rules: conditions and limits, one per line.
- Exceptions (`save_step`): the real exceptions met in the field, one per entry. Flows give each a station, and step 5
  turns them into test cases.

If a tool refuses (for example a stale `version`), read the board again, tell the owner in one line, and retry once.
