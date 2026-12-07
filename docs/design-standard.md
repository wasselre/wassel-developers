> Required repository design standard. Adopted into project instructions on 2026-11-19 from the owner-approved 2026-11-11 specification. The numbered rules below are preserved verbatim. This tracked copy is the reference for future work in this repository; update it only with an explicitly recorded owner decision.
>
> Section 10 is the original historical proposal, not a statement of current enforcement. Implemented checks now live in `scripts/product/check-design.mjs`, `scripts/product/check-design-rendered.mjs`, and `scripts/product/rendered/`; `scripts/verify.mjs` invokes applicable checks. Consult those files for actual coverage. Baseline allowances and passing checks do not waive the numbered rules or the independent review requirements in `AGENTS.md`.

# Finishing specification: Wassel for Developers

Version 1, 2026-11-11. Written from the show villa (canvas "Developers app: three versions", page "Chosen") and
the owner's approved mix. Drawn as the canvas page "Specification". Every rule has a number a reviewer can cite
("fails P3.2"). Each rule is one sentence that can be checked by looking at a screen or reading its code.

How to read the numbers: **B** basics, **W** words, **P** pieces, **L** layouts by unit type, **F** frame and
movement, **S** states, **A** access and quality. Section 9 is the inspection checklist; section 10 proposes
automatic checks.

---

## 1. Basics (B)

### B1 Colours, each with one job
| Rule | |
|---|---|
| B1.1 | The page ground is cream `#F8F5E9`; cards, sheets and pop-ups are white `#FFFFFF`. |
| B1.2 | Text is shade `#302820`; secondary text, links and the main button are earth `#6B4226`. |
| B1.3 | Sand `#E8D9C0` is used only for chips, selected fills, avatars and tonal backgrounds. |
| B1.4 | Copper `#B8734F` is used only for icons, rings, the undo bar's time line and selected outlines, never for text. |
| B1.5 | Borders are earth at 14% to 30% opacity (`rgba(107,66,38,0.14–0.30)`); dividers inside a card at 10%. |
| B1.6 | "Late", "failed" and "danger" are `#8E2F22` on `#F6DED8`; "on track", "done" and "accepted" are `#2F5634` on `#E2ECDF`; nothing else uses red or green. |
| B1.7 | Quiet grey `#8A7A6C` appears only on text of 16 px or larger; smaller quiet text uses earth `#6B4226`. |
| B1.8 | No colour outside this list (plus the dark shade band `#302820` for the undo bar, the call screen and dark headers), and no gradients. |

### B2 Type
| Rule | |
|---|---|
| B2.1 | The only typeface is Tajawal at weights 500, 700 and 800; Amiri appears only in expressive titles on public pages (sign-in, reservation link, PDFs). |
| B2.2 | Sizes are 14 meta and labels, 16 values, 18 body, 20 section titles, 24 phone page titles, 28 computer page titles (30 at most); no text below 13 px, and 13 px only in the phone bottom menu and stage labels. |
| B2.3 | Line height is 1.5 for interface text and 1.7 to 1.8 for Arabic paragraphs. |
| B2.4 | A screen has one page title (`h1`); section titles are `h2`, card titles `h3`. |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, owner UI rule 2): B2.2 changed from "Sizes are 14 meta, 16 labels and values, 18 body, 20 section titles, 24 phone page titles, 28 computer page titles (30 at most); no text below 13 px, and 13 px only in the phone bottom menu and stage labels." to the text above. A field or filter label is 14 px, as P7.1 puts it above its box; values stay 16 px.

### B3 Spacing, size and corners
| Rule | |
|---|---|
| B3.1 | Spacing uses the 8 px step (4 inside small parts, then 8, 12, 16, 24, 32). |
| B3.2 | Every tappable thing is at least 44 × 44 px on a phone and at least 40 px tall on a computer. |
| B3.3 | Corners: 12 px on buttons and boxes, 16 px on cards, 20 px on the top of sheets, 28 px on phone frames, 999 px on chips. |
| B3.4 | Phone pages have 16 px side padding; computer pages have 24 px top and 32 px side padding. |

### B4 Shadows and lines
| Rule | |
|---|---|
| B4.1 | Cards have a border and no shadow. |
| B4.2 | Only pop-ups, sheets, panels opened beside a field and the undo bar have a shadow, and only `0 8px 24px rgba(48,40,32,0.12)`. |

### B5 Icons
| Rule | |
|---|---|
| B5.1 | Icons are inline stroke drawings in the lucide style (24 grid, 2 px stroke, round ends), 20 px in buttons and lists. |
| B5.2 | Icons are hidden from screen readers (`aria-hidden="true"`), and an icon-only button has an `aria-label`. |
| B5.3 | No emoji anywhere in the interface. |
| B5.4 | An arrow that means "back" points right (→) and "forward" points left (←). |

### B6 Numbers, money and dates
| Rule | |
|---|---|
| B6.1 | Digits are Latin (0–9) everywhere in the app. |
| B6.2 | Money is written "1,340,000 ريال"; in tight places "1.34 مليون"; never a bare number without the unit. |
| B6.3 | Dates are written "الاثنين 16 نوفمبر · 4:30 م": weekday, day, month, then time after a middle dot. |
| B6.4 | The current year is not written; another year is written after the month ("16 نوفمبر 2027"). |
| B6.5 | Weeks start on Sunday in every calendar and week view. |
| B6.6 | Codes, phone numbers, amounts and percentages inside Arabic text are wrapped so they never reverse (`<bdi>`). |
| B6.7 | Phone numbers are shown as "050 000 1234". |
| B6.8 | Relative times are used for the last 2 days ("قبل ساعتين"، "أمس 9:12 م") and full dates after that. |
| B6.9 | If Arabic-Indic digits ever appear (for example in a document a customer asks for), the decimal mark is ٫ and a percentage carries ٪. |

## 2. Words (W)

| Rule | |
|---|---|
| W1 | Buttons say what happens, as a verb: "اتصل الآن"، "إرسال الوحدتين"، "تأكيد الموعد"; never "موافق" or "تنفيذ". |
| W2 | A next step is written as an action with its reason under it ("اتصل بها لحجز موعد زيارة" / "سألت أمس عن دفعة أولى أقل من 10%"). |
| W3 | Messages after an action say what happened in the past tense with the name ("سجّلنا: لم ترد"، "أرسلنا وحدتين لسارة"). |
| W4 | Failures say what went wrong, what is safe and what to do ("لم يُحفظ: لا يوجد اتصال. بياناتك ما زالت هنا." + "إعادة المحاولة"). |
| W5 | No technical words on screen: no table names, error codes, ids or English field keys. |
| W6 | Empty places say what will appear there and offer the first action. |
| W7 | A disabled button has its reason written under it ("اختر وحدة واحدة على الأقل"). |

## 3. Pieces (P): one entry each, when to use it and when not to

### P1 Buttons (version 1 family, version 3 rule)
| Rule | |
|---|---|
| P1.1 | The family is: main (earth fill, cream text), secondary (white, earth border and text), quiet (earth text with a visible shape, a border or a fill, even at rest; never plain clickable text), danger (`#8E2F22` fill, white text), icon button (44 × 44, `aria-label`). |
| P1.2 | Each screen state shows exactly one main button; a sheet or pop-up may have its own one. |
| P1.3 | Use a danger button only for an action that cannot be undone, and only inside the confirmation that asks for it. |
| P1.4 | A busy button keeps its size, shows a spinner and cannot be tapped twice. |
| P1.5 | A disabled button stays visible with its reason under it (W7); never hide the only way forward; in an actions menu an action that cannot be used yet stays listed, greyed, with its reason, and only a missing permission removes it. |
| P1.6 | Do not use a link-styled text for an action that changes data; use a quiet button. |
| P1.7 | On a phone the main button of a task screen is full width and 48 to 52 px tall, within thumb reach. |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, owner UI rules 3, 8 and 11): P1.1 changed from "The family is: main (earth fill, cream text), secondary (white, earth border and text), quiet (earth text only), danger (`#8E2F22` fill, white text), icon button (44 × 44, `aria-label`)." to the text above, so a quiet button reads as a button and not as a link. P1.5 changed from "A disabled button stays visible with its reason under it (W7); never hide the only way forward." to the text above: several secondary buttons side by side become one actions menu, the shared `ActionsMenu` (`src/components/ui/standard/ActionsMenu.tsx`), and the menu never hides an action only because it cannot be used yet.

### P2 Date and time (version 2 quick picks, version 3 free times)
| Rule | |
|---|---|
| P2.1 | Never use the browser's own date or time box. |
| P2.2 | Picking a date starts with quick choices (اليوم، غداً، الأحد القادم، بعد أسبوع) and a strip of the next 7 days; a full month grid is one tap away ("تاريخ آخر"). |
| P2.3 | When booking with a person (visit, meeting), show that person's free times as buttons and taken times crossed with "محجوز". |
| P2.4 | The chosen value is written in full (B6.3) before it is confirmed, with the Hijri date under it in 14 px when the job needs it. |
| P2.5 | On a phone the picker opens as a bottom sheet; on a computer it opens as a panel beside the field. |
| P2.6 | Do not use the picker for a past date the person cannot choose; past days are shown but not tappable. |

### P3 Pop-ups and confirmations (version 3)
| Rule | |
|---|---|
| P3.1 | An action that can be undone happens at once and shows the undo bar (P5.2); it does not ask "are you sure". |
| P3.2 | Only an action that cannot be undone asks first, and the question states what will be lost. |
| P3.3 | Deleting something important (a file, a record with history) asks the person to type its name before the red button works. |
| P3.4 | Never use the browser's grey boxes (`confirm`, `alert`, `prompt`). |
| P3.5 | On a phone a question or short task opens as a bottom sheet; on a computer as a centred card over a dimmed page. |
| P3.6 | A pop-up has a title, at most one main button, a way to close (button and tapping outside), and does not open a second pop-up on top. |
| P3.7 | A task that needs more than 6 boxes or its own history is a page, not a pop-up; creating a record is one task screen (`TaskPage`) with sections and a progress bar, and editing an existing record opens its section in place on the record's own page, never a separate edit page. |

Use the shared `TaskPage` for a long editor in the current routed screen. Keep its record/access guard, return address and list state in the owning page; use `Overlay` for short tasks. The page surface supplies the shared save action and phone bottom bar.

Recorded owner decision, 6 December 2026 (Property Management study of Osool, owner UI rules 6 and 10): P3.7 changed from "A task that needs more than 6 boxes or its own history is a page, not a pop-up." to the text above. Where the paragraph above says a long editor, read it as creating a record or a task of its own; an existing record's details are edited in place on its page.

### P4 Choosing from a list (version 3)
| Rule | |
|---|---|
| P4.1 | Up to 7 choices are shown as buttons or chips, all visible, the current one filled. |
| P4.2 | More than 7 choices open a picker with a search box at the top and the most recent choices first. |
| P4.3 | On a phone the picker fills the screen; on a computer it opens as a list card under the field. |
| P4.4 | Never use the browser's own dropdown. |
| P4.5 | The current choice is always visible without opening anything. |

### P5 Message after an action (version 3, plus version 2's undo bar)
| Rule | |
|---|---|
| P5.1 | A save shows its result on the button itself ("تم الحفظ" with a tick for 2 seconds). |
| P5.2 | An action that can be undone shows the undo bar: dark bar at the bottom, what happened (W3), "تراجع", and a copper line showing the 5 seconds left. |
| P5.3 | A failure shows a red banner right above the form, in plain words (W4), with "إعادة المحاولة", and stays until fixed or closed. |
| P5.4 | Messages never cover the main button or the field in error. |
| P5.5 | Do not show a success message for something the person can already see change on screen, except for the undo bar. |

### P6 Tabs and sections (version 2 on phones, version 1 on computers)
| Rule | |
|---|---|
| P6.1 | On a phone: a segmented control with at most 3 sections plus "المزيد" opening the rest in a sheet. |
| P6.2 | On a computer: underline tabs with counts, all visible, wrapping to a second line; never a sideways scroll. |
| P6.3 | Header rows and tab rows never look scrollable (no scrollbar, no cut-off item). |
| P6.4 | Use tabs only to switch between views of the same thing; do not use tabs as the app's navigation. |
| P6.5 | A record with more than 8 sections is redesigned: sections merge or move to the side column. |

### P7 Form boxes (version 2; version 3 for first-time guided steps)
| Rule | |
|---|---|
| P7.1 | The label sits above the box in 14 px; the box is 40 px tall on a computer and 44 px on a phone; a required box has an asterisk in its label, and an optional box may say «اختياري» inside it. |
| P7.2 | Phone numbers have a fixed "+966" part; money boxes add thousands separators as you type and show the amount in words under them. |
| P7.3 | Two or three exclusive choices are large choice cards (P4.1), not a dropdown. |
| P7.4 | An error is shown under its box in red, says what is wrong and how to fix it, and appears after leaving the box, not while typing. |
| P7.5 | On a computer boxes sit two or three per row, chosen by their width; on a phone they sit in one column, except related boxes (من / إلى), which share a row. |
| P7.6 | Creating a record is one task screen with sections and a progress bar, its picks and details together; the one-question-per-step form is not used, not even the first time. |
| P7.7 | Every box has a real `<label>`; placeholders never replace labels. |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, Prototype 1 «rule B»): P7.1 changed from "The label sits inside the box and moves to its top when filled; the box is at least 56 px tall." to the text above, for shorter forms that read at a glance. It is built once in the shared field and picker (`src/components/ui/standard/Field.css`, `Pickers.css`); no screen sets its own field box size, and `scripts/product/check-design.mjs` (`no-field-size-copies`) refuses a stylesheet that does. Errors stay under the box (P7.4).

Recorded owner decision, 6 December 2026 (Property Management study of Osool, owner UI rules 6 and 10): P7.5 changed from "On a computer boxes sit two per row; related boxes (من / إلى) share a row on a phone too." and P7.6 from "The guided one-question-per-step form is used only the first time someone does a task (first client, first project setup), never for daily work." to the text above. A form uses several columns, chosen by each box's width, not one full-width box per row. Section 8's «import steps: guided, P7.6» predates this decision.

Implementation requirement for P7.2: use the shared `MoneyField` for fields defined as whole riyals. Where the existing business field permits cents, use `DecimalMoneyField`; keep its canonical numeric text when submitting. Do not round or truncate a valid financial amount to fit a whole-riyal control. Both controls use the standard field, separators and amount explanation. Preserve each field's original limits and server validation.

### P8 Search and filters (version 2 quick chips, version 3 saved views on top)
| Rule | |
|---|---|
| P8.1 | A list has one filter row, «تصفية», under its search box: the saved views (drawn as chips), a thin line, the quick chips, «المزيد من التصفية» with its chosen filters, «مسح الكل» and the one result count; the same filter is never offered in two ways. |
| P8.2 | Chips filter at once and do nothing else (they never show or hide page buttons), and a pressed chip is itself the way to take its filter off. |
| P8.3 | On a phone the chip row may swipe sideways; on a computer it wraps. |
| P8.4 | Active filters are visible as chips that can be removed one by one, and "مسح الكل" appears when two or more are on. |
| P8.5 | A search with no results says so and offers to clear the filters (S1). |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, owner UI rules 5 and 12): P8.1 changed from "Saved views sit at the top of a list as large buttons ("عملائي اليوم"، "المتأخرون"، "مواعيد هذا الأسبوع")." and P8.2 from "Under them: one search box and a row of quick toggle chips that filter at once, with the result count." to the text above, so a list never shows two filter mechanisms. The shared `ListControls` (`src/components/ui/standard/ListControls.tsx`) draws the row: «مسح الكل» appears from two filters (a view other than the starting one counts) and returns to the starting view; on a phone the row wraps up to three lines, then becomes one sideways line, with «مسح الكل» and the count on a line of their own under it. P8.3 to P8.5 stand.

### P9 Files (version 3 for reservations, version 2 elsewhere)
| Rule | |
|---|---|
| P9.1 | Where papers are required (reservation, contract, hiring), show a checklist of the required papers with their state (ناقص / تم الرفع / مقبول) and "ناقص 2 من 4". |
| P9.2 | Elsewhere, adding files offers three large choices on a phone (تصوير، من الصور، ملف) and drag and drop on a computer. |
| P9.3 | Uploading shows progress per file; a failed upload stays in the list with "إعادة المحاولة". |
| P9.4 | Tapping a file opens a preview over the page with close and download; it never leaves the page. |

### P10 Lists (version 2 cards on phones, version 1 table on computers)
| Rule | |
|---|---|
| P10.1 | On a phone each row is a card: the name or code first, the key number large, two or three facts, a status chip. |
| P10.2 | On a computer the same list is a table with a clear header row, the identifying column first, status chips and sortable number columns. |
| P10.3 | A table wider than its box scrolls inside its own box with the first column fixed; the page itself never scrolls sideways. |
| P10.4 | Selecting rows shows a bar with the count and the actions for the selection. |
| P10.5 | Lists longer than 50 rows load more as you reach the end and show the total. |

### P11 Chips and status
| Rule | |
|---|---|
| P11.1 | A status is a chip (28 px, 14 px bold text) using only the colour pairs of B1.6, sand or quiet. |
| P11.2 | Late is always shown in words with how late ("متأخرة ساعتين"), not only by colour. |
| P11.3 | A filter chip is 40 px tall; when on it is filled shade with cream text. |

### P12 Stage progress
| Rule | |
|---|---|
| P12.1 | A client's stage is shown as a five-step bar (جديد، مهتم، موعد، زيارة، حجز) with the current step in bold. |
| P12.2 | Stages beyond the bar (تمويل، الإفراغ، مغلق) replace the bar with a chip. |

### P13 Use of space (owner UI rule 16)
| Rule | |
|---|---|
| P13.1 | A computer screen shows enough boxes, columns and information, and a little information never takes a lot of space: at 1366 × 900 the first screen of a record shows what it is, its key numbers and the start of its main list or next step. |
| P13.2 | A record page lays its cards on the card board, several per row in different sizes (today `PmCard` sizes small, medium, wide and full on `pm-standard--board`, `src/pages/PropertyManagement/standardPm.tsx`): side cards (details, owners, papers, history) sit beside the main ones (next step, schedule, actions), one column on a phone, and P6.5 still applies. |
| P13.3 | Key numbers are boxes in rows of four on a computer and two on a phone, each a number with its label (L3.1 stays for home counters), and a few facts are never stretched across a full-width card with half of it empty. |
| P13.4 | An item-card grid fills its width with cards of at least 300 px and a 16 px gap (`repeat(auto-fill, minmax(300px, 1fr))`: three per row at about 1024 px of content, one on a phone), and a phone list card is at most 200 px tall (P10.1). |
| P13.5 | A page or record header is one row: title and status, the main button (P1.2) and the rest in one actions menu (P1.5, owner UI rule 11), with refresh as a quiet icon button and no button alone on its own row. |
| P13.6 | A computer table row is 56–64 px under a one-line header of 40–44 px, status is a chip in its column and never an extra line under every row, and there is one row per period or item, with any split shown on expand. |
| P13.7 | Sibling cards are 16 px apart, and the content column is at most 1280 px wide. |

Recorded owner decision, 7 December 2026 (owner UI rule 16): P13 added. After comparing Osool's lease page with Wassel's «تحصيل العقد» page at the same computer size, the owner said: "we still have this problem of not showing enough boxes, columns, and info. Little information takes so much space", and "It should not waste spaces … This should be part of the design standard." P13 writes down two approvals of his from 6 December 2026 that had not reached this document: the compact-cards walkthrough (several cards per row in different sizes, side cards) and the Osool measurements (grid and cards per row, cards, lists and tables, records; proposals 6, 7 and 8), which give its numbers. Earlier rules stand where P13 is silent.

## 4. Layouts by unit type (L)

### L1 List (clients, units, payments, requests, files)
| Rule | |
|---|---|
| L1.1 | Order from the top: page title with count, search, the one filter row (P8.1), the list (P10). |
| L1.2 | The one main button (for example "إضافة عميل") sits in the title row on a computer and as a bottom button on a phone. |
| L1.3 | Late or blocked items come first, marked with a red edge and the reason. |

Recorded owner decision, 6 December 2026 (owner UI rule 12): L1.1 changed from "Order from the top: page title with count, saved views (P8.1), search and chips (P8.2), the list (P10)." to the text above, following P8.1.

### L2 Record page (client, unit, project, request)
| Rule | |
|---|---|
| L2.1 | The top shows who or what it is (name, one line of context, stage). |
| L2.2 | The next step card comes right after the top: the action, why, how late, one main button, and the one-tap results when the action is a call. |
| L2.3 | Then what the person wants or what the record is ("تبحث عن" sentence), then what was sent or done. |
| L2.4 | On a phone, contact actions sit in a bottom bar (اتصال، واتساب، موعد، النشاط، الملف); on a computer, in the side column with the latest activity. |
| L2.5 | Full details (every field) are one tap away ("الملف الكامل"), not on the first screen. |

### L3 Board (manager's view of many people or items)
| Rule | |
|---|---|
| L3.1 | Counters first: at most four, each a number with what it means, red only for late. |
| L3.2 | On a phone: one list, late first, filtered by person chips. |
| L3.3 | On a computer: a person × stage grid where every cell is a button that lists its items beside the grid. |
| L3.4 | Every item on a board shows its next step and who owns it. |

### L4 Form (add or edit)
| Rule | |
|---|---|
| L4.1 | Ask only what the next step needs; everything else is "إضافة تفاصيل" later. |
| L4.2 | Boxes follow P7; choices follow P4; the save follows P5.1. |
| L4.3 | On a phone the save button is fixed at the bottom; on a computer it sits at the end of the form and in the title row. |
| L4.4 | Leaving a form with changes keeps them as a draft; it does not ask. |

### L5 Pop-up and sheet
| Rule | |
|---|---|
| L5.1 | Follow P3: phone sheet, computer centred card, one main button, a title that names the task. |
| L5.2 | A sheet is never taller than 90% of the phone screen; longer content becomes a page. |

### L6 Workspace home ("Today")
| Rule | |
|---|---|
| L6.1 | It answers "what do I do now": late items first, then today's items, each with its one action. |
| L6.2 | Numbers on a home page are counters (L3.1), each opening the filtered list. |
| L6.3 | No charts on a home page unless the person's job is to read them (manager, marketing results). |

### L7 Settings
| Rule | |
|---|---|
| L7.1 | Settings are grouped into at most 8 groups listed on the side (computer) or as a list (phone). |
| L7.2 | Each setting says what it changes in one line under its name. |
| L7.3 | Changes save on their own with P5.1 feedback; risky changes (access, deleting) follow P3.2. |

## 5. Frame and movement (F)

| Rule | |
|---|---|
| F1 | On a computer the side menu is on the right, white, 240 px wide, with the logo, the workspaces with icons, and the current one marked in sand. |
| F2 | On a computer the top of each page shows a breadcrumb (14 px) and the page title (28 px); there is no second top bar. |
| F3 | On a phone the top bar is 56 px: back on the right (→ with the previous page's name), up to two icon actions on the left. |
| F4 | Withdrawn for now: a phone workspace bottom bar is not required, and the rule is revisited after the sections-in-sidebar navigation work lands. |
| F5 | Back always returns to where the person came from, with their filters and scroll kept. |
| F6 | Sheets slide up, pop-ups fade in, both in 200 ms; nothing else moves. |
| F7 | The page never scrolls sideways at 390 px or 1366 px wide. |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, phone measurements): F4 changed from "On a phone the workspace menu is a bottom bar of at most 5 items, the current one marked; a record page replaces it with its own contact bar (L2.4)." to the text above. A record page's own contact bar (L2.4) stands. While F4 is withdrawn, checklist row 16 does not apply its phone-menu check.

## 6. States (S): every screen draws all five

| Rule | |
|---|---|
| S1 | Empty: an icon, one line saying what will appear here, and the first action as the main button. |
| S2 | Loading: grey shapes in the layout of the content (not a spinner over a blank page), shown after 300 ms. |
| S3 | Failed: the banner of P5.3 in place of the content, with "إعادة المحاولة"; what was typed is kept. |
| S4 | No access: says who can give access and offers "اطلب الوصول"; it never shows a blank page or an error code. |
| S5 | Saved: P5.1 on the button, or the undo bar (P5.2) when the action can be undone. |

## 7. Access and quality (A)

| Rule | |
|---|---|
| A1 | Text contrast is at least 4.5:1 (3:1 for 24 px and larger). |
| A2 | Every control is a real `<button>`, `<a>`, `<input>` with a `<label>`; no clickable `<div>`. |
| A3 | The whole interface is right to left (`dir="rtl"`), including icons that show direction (B5.4). |
| A4 | Nothing is clipped or overlaps at 390 × 844 and at 1366 × 900. |
| A5 | Focus is visible on every control on a computer. |

## 8. Unit types: which layout each screen uses

| Screen | Unit type |
|---|---|
| Client page, unit page, project page, purchase request | Record page (L2) |
| Clients, units, payments, requests, review queue, team & access | List (L1) |
| Manager's board | Board (L3) |
| Workspace home, Property management Today, My HR | Workspace home (L6) |
| Add client, purchase request form, import steps | Form (L4) (import steps: guided, P7.6) |
| Visit booking, delete file, send units | Pop-up or sheet (L5) |
| Sales settings, technical settings | Settings (L7) |
| WhatsApp, map, content calendar, document editor, file library, sign-in, reservation link, PDFs | Own layout: needs the owner's eye (marked on the canvas) |

## 9. Inspection before handover: the checklist

A reviewer inspects each screen at 390 × 844 and 1366 × 900, in all five states, and rejects the screen if any
line below fails. Each rejection cites the rule number.

| # | Look for | Reject if | Rule |
|---|---|---|---|
| 1 | Main buttons | More than one earth-filled button in a screen state | P1.2 |
| 2 | Browser boxes | A browser date box, dropdown, or grey confirm/alert/prompt box | P2.1, P4.4, P3.4 |
| 3 | Asking | "Are you sure" before something that can be undone | P3.1 |
| 4 | Undo | An undoable action with no undo bar | P5.2 |
| 5 | Colours | A colour outside B1, copper text, red or green used for anything but late/done | B1.4, B1.6, B1.8 |
| 6 | Text sizes | Text under 13 px; quiet grey under 16 px | B2.2, B1.7 |
| 7 | Touch | A tap target under 44 px on the phone | B3.2 |
| 8 | Numbers | Reversed codes or numbers, Arabic-Indic digits, money without "ريال" | B6.1, B6.2, B6.6 |
| 9 | Dates | A date not in the form "الاثنين 16 نوفمبر · 4:30 م"; a week starting on Monday | B6.3, B6.5 |
| 10 | Tabs | A tab or header row that scrolls sideways on a computer; more than 3 + "المزيد" on a phone | P6.1, P6.2, P6.3 |
| 11 | Lists | A table on a phone; cards on a computer list of more than 10 rows | P10.1, P10.2 |
| 12 | Forms | A label used as a placeholder; an error without the fix; a dropdown for 2 to 7 choices | P7.7, P7.4, P4.1 |
| 13 | Words | A button that says "موافق"; a technical word or code on screen; a failure without what to do | W1, W5, W4 |
| 14 | States | Any of the five states missing or blank | S1–S5 |
| 15 | Layout order | The next step not right after the top on a record page; late items not first on a list or home | L2.2, L1.3, L6.1 |
| 16 | Frame | A second top bar on a computer; more than 5 items in the phone menu; back that loses filters | F2, F4, F5 |
| 17 | Overflow | Anything clipped, overlapping, or the page scrolling sideways | A4, F7 |
| 18 | Icons | An emoji; an icon-only button without a label | B5.3, B5.2 |
| 19 | Elements | A clickable `<div>`; an input without a `<label>` | A2, P7.7 |
| 20 | Try | A salesperson cannot do the screen's main job on their own phone without help | (salesperson try) |
| 21 | Use of space | At 1366 × 900 the first screen lacks the key numbers or the start of the main list or next step; a card half empty; a button alone on its own row; a line repeated | P13.1, P13.3, P13.5 |

## 10. Keeping it from drifting: proposed automatic checks (proposal only, not added anywhere)

These could run on every change in `wassel-developers`. They are proposals for the owner's decision.

| Check | What it looks for | Rule |
|---|---|---|
| no-browser-date | `type="date"`, `"datetime-local"`, `"time"`, `"month"` in `src/**/*.tsx` | P2.1 |
| no-browser-dropdown | `<select` in `src/**/*.tsx` outside the shared picker | P4.4 |
| no-grey-boxes | `window.confirm(`, `confirm(`, `alert(`, `prompt(` in `src/**` | P3.4 |
| no-hand-made-popups | `fixed inset-0` outside the shared Sheet and Dialog components | P3.5, P3.6 |
| named-colours-only | any hex or rgb colour in `.tsx` or `.css` that is not in the named set of B1 | B1.8 |
| no-copper-text | the copper colour used as `color:` | B1.4 |
| one-main-button | in each rendered screen of the test pages, count of main buttons visible = 1 (Playwright at 390 and 1366) | P1.2 |
| tap-size | in each rendered screen, every button or link at least 44 × 44 at 390 wide | B3.2 |
| no-sideways-scroll | page `scrollWidth` equals the window width at 390 and 1366 | F7, A4 |
| no-emoji | emoji characters in `.tsx` strings | B5.3 |
| latin-digits | Arabic-Indic digits in interface strings | B6.1 |
| labels | every `<input>`, `<select>`, `<textarea>` has a matching `<label>` or `aria-label` | P7.7, A2 |
| contrast | text contrast below 4.5:1 in the rendered test pages (axe-core) | A1 |
