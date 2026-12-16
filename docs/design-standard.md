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
| B1.9 | Hint brown `#7C6D60` is used only for the example text inside an empty box (P7.8) and the words of a button that cannot be pressed yet or a tick box that cannot be changed (P1.8). |

Recorded owner decision, 13 December 2026 (Saad, "blue for sure", after seeing both versions side by side): water on the Esri map (sea, lakes, rivers) is blue-grey `#8FA6B2`, so it can't be read as land. No other use.

Recorded owner decision, 13 December 2026 (Saad): the device frames in the shared preview, and the post drawn inside them, use realistic device colours (21st.dev iPhone 16 Pro and MacBook Pro by Ali Imam) instead of the B1 palette. B1 still applies to everything around them.

The same decision, later that day: the app drawn inside a device looks like the platform itself, with its details (status bar, top bar, actions, menus), colours, gradients and emoji, and its text keeps the proportions of a real 390 px phone, so the sizes of B2 do not apply inside it. He approved the Instagram, comments and WhatsApp drawings. The WhatsApp chat and the comments are drawn the same way. It covers `DeviceFrames.tsx`, `PostPreview.css` and the folder `deviceScreens/` in `src/components/ui/standard/`, and nothing else. The drawing is hidden from screen readers, which get one description; our own arrows and a video's controls inside it keep their real size. No like, comment or name is made up.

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
| B6.2 | Money shows the official Saudi riyal symbol (U+20C1) left of the number in both languages, with a space between, and always two decimals for an exact amount: the symbol, then 36,000.00. With a word or a minus the symbol stands left of the whole ("1.34 مليون", "-5,000.00"). A label, a column header and the inside of an amount box show the same symbol. The amount and its symbol stay on one line; never a bare number without the unit. In code the text is the letters "SAR 36,000.00" / «36,000.00 ر.س», and the app's font draws the symbol in their place, so what leaves the app (messages, email, Excel, PDFs, contracts, a copied price) and a screen reader have letters. |
| B6.3 | Dates are written "الاثنين 16 نوفمبر · 4:30 م": weekday, day, month, then time after a middle dot. |
| B6.4 | The current year is not written; another year is written after the month ("16 نوفمبر 2027"). |
| B6.5 | Weeks start on Sunday in every calendar and week view. |
| B6.6 | Codes, phone numbers, amounts and percentages inside Arabic text are wrapped so they never reverse (`<bdi>`). |
| B6.7 | Phone numbers are shown as "050 000 1234". |
| B6.8 | Relative times are used for the last 2 days ("قبل ساعتين"، "أمس 9:12 م") and full dates after that. |
| B6.9 | If Arabic-Indic digits ever appear (for example in a document a customer asks for), the decimal mark is ٫ and a percentage carries ٪. |

Recorded owner decision, 13 December 2026 (Saad): the official Saudi riyal symbol replaces "SAR" and «ر.س» on every screen. He asked: "Can you put the new real symbol instead of SAR?" Shown the picture in both languages with the Saudi Central Bank's rule (the symbol always left of the number), he chose "Arabic and English": one sign everywhere on the screens, labels too. Asked about WhatsApp, email, Excel and contracts, he chose "Yes, keep letters", so clients always see a readable price. Two decimals for exact amounts is his decision of 7 December. This replaces his choice of «ر.س» earlier on 13 December. B6.2 changed from "Money is written "1,340,000 ريال"; in tight places "1.34 مليون"; never a bare number without the unit." to the text above; P13.S3.3 from "Units in one form: «ريال» in the label («المتأخر (ريال)»), not «ر.س» after every value."; P13.S5.4 from "Units in the column header («المبلغ (ريال)»)."; B6.2's line in section 4 from "«ريال» in a box label or a column header"; and checklist row 8 from "money without "ريال"". The words stay where the currency is named and is not a unit: «ريال سعودي» as an account's currency, an amount written out in words, and the text of contracts, invoices and other legal documents. The symbol's shape is never redrawn, stretched or mirrored (the bank's guidelines, pages 16 and 17); the shared pieces are in `src/components/ui/standard/format.ts`, the font in `scripts/fonts/make_riyal_font.py`.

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
| P1.8 | A button that cannot be pressed yet has no fill, a border at 14% and its words in hint brown (B1.9), whatever its kind; its reason stays under it (P1.5, W7). On a coloured ground (sand, red or green) the words stay earth, because hint brown is too pale there (A1). A tick box that cannot be changed follows the same rule and never fades: its reason stays earth, and one that is ticked keeps an earth edge, a cream fill and earth words. |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, owner UI rules 3, 8 and 11): P1.1 changed from "The family is: main (earth fill, cream text), secondary (white, earth border and text), quiet (earth text only), danger (`#8E2F22` fill, white text), icon button (44 × 44, `aria-label`)." to the text above, so a quiet button reads as a button and not as a link. P1.5 changed from "A disabled button stays visible with its reason under it (W7); never hide the only way forward." to the text above: several secondary buttons side by side become one actions menu, the shared `ActionsMenu` (`src/components/ui/standard/ActionsMenu.tsx`), and the menu never hides an action only because it cannot be used yet.

Recorded owner decision, 13 December 2026 (Saad, "yes to all nine", after seeing before and after pictures in English and Arabic): P1.8 and B1.9 added. Before, a button that could not be pressed had a cream fill and earth words, close to the quiet button, so it looked as if it could be pressed. The pictures showed `#7F7063`, which is 4.4:1 on the cream page ground; `#7C6D60` looks the same and keeps A1 (4.5:1) on white and on cream. The look is drawn once in the shared button (`src/components/ui/standard/Button.css`); no page draws its own.

Recorded owner decision, 13 December 2026 (Saad, "yes to all ten", to the question whether buttons that cannot be pressed yet keep today's brown on coloured backgrounds): one sentence added to P1.8. Hint brown is 3.6 to 4.1:1 on sand, red and green, under A1's 4.5:1. Each such ground sets the words' colour once on itself (`--standard-button-off-words`); on white and cream nothing changes.

Recorded owner decision, 13 December 2026 (Saad, "yes to all six", the sixth being the clearer look of tick boxes that cannot be changed, after seeing before and after pictures in English and Arabic): one sentence added to P1.8, and the tick box added to B1.9. Before, such a tick box faded as a whole, its reason too: 3.5:1 on white, under A1's 4.5:1. The look is drawn once in the shared tick box (`src/components/ui/standard/Field.css`); no page draws its own.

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
| P3.5 | On a phone a question or short task opens as a bottom sheet; on a computer as a centred card over a dimmed, lightly blurred page (Saad, 13 Dec 2026: windows stand in the middle, with round corners and a blurred page behind, not at the side). The blur is the token `--standard-window-blur`; it is off when a person asks for less motion or transparency, and only the top window blurs. |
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
| P7.8 | Example text inside an empty box is hint brown (B1.9), so it never looks typed in. Where the example could pass for a real answer, such as a name, it starts with "For example:" («مثال:»). Typed text stays shade. |

Recorded owner decision, 6 December 2026 (Property Management study of Osool, Prototype 1 «rule B»): P7.1 changed from "The label sits inside the box and moves to its top when filled; the box is at least 56 px tall." to the text above, for shorter forms that read at a glance. It is built once in the shared field and picker (`src/components/ui/standard/Field.css`, `Pickers.css`); no screen sets its own field box size, and `scripts/product/check-design.mjs` (`no-field-size-copies`) refuses a stylesheet that does. Errors stay under the box (P7.4).

Recorded owner decision, 13 December 2026 (Saad, "yes to all nine", after seeing before and after pictures in English and Arabic): P7.8 and B1.9 added. He chose both proposals: the lighter text everywhere, through the one rule of the shared field (`src/components/ui/standard/Field.css`), and "For example:" where the example could pass for a real answer. A short hint that is not an example, such as «اختياري», "Search…" or "Choose a date", gets the lighter text only.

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

On a computer (1366 × 900) the first screen of any page shows what it is, its key figures and the start of its main list or next step. On a phone (390 × 844) the same, in one column. A little information never takes a lot of space.

P13 keeps the ids of the owner-approved wording, prefixed P13 so they do not clash with section 5 (F) and section 6 (S): P13.F is the frame and P13.S1 to P13.S9 the page. Each page is one kind, P13.K1 to P13.K5, written into its layout in section 4: pick one, then follow its layout. The measured checks, P13.M, are rows 21 to 27 of the checklist in section 9.

#### P13.F Frame (everything above the page content)
| Rule | |
|---|---|
| P13.F1 | At 1366 × 900, everything above the page content (top bar, workspace section bar, page header) is at most 170 px tall. |
| P13.F2 | The workspace section bar is ONE row. If its places don't fit, the rest go in one «المزيد» item at the end. Never two rows. The current place is always visible: if it would fall inside «المزيد», it takes the last visible slot. A task page opened from a section (no section bar) is exempt. |
| P13.F3 | The location (path) shows once: in the top bar. The page does not repeat it. |
| P13.F4 | Back is a quiet icon button at the start of the page header row, labelled with the page it returns to. |

Recorded owner decision, 14 December 2026 (the owner, "I approve. Go work on the sales workspace.", after the design-fit study of every workspace: 47 page groups in 9 workspaces, one standard with scoped exceptions), choice B: P13.F2 is unchanged and Marketing has no exception to it. A workspace whose sections each hold places (Marketing: home, projects, studio, social, ads, results) folds its two navigation rows into this one bar: the current section as a picker at the start of the bar (it opens the workspace's sections, as Marketing's phone picker does today), that section's places after it.

#### P13.S1 Page header: one row
| Rule | |
|---|---|
| P13.S1.1 | The title, at most THREE status tags, and the actions share ONE row. More tags go into the details card. |
| P13.S1.2 | Actions on that row: at most one main (filled) button, at most one secondary button, and ONE actions menu («إجراءات أخرى») holding every other page action. Back/Close and a quiet refresh icon are not counted. |
| P13.S1.3 | Nothing sits alone on its own row under the header: no lone button, tag, alert or sentence. |
| P13.S1.4 | A greyed action stays listed with its reason (P1.5, P13.S7.2). |
| P13.S1.5 | The title is the record's name. Its kind («مالية المالك», «وحدة») is a quiet label beside it. |
| P13.S1.6 | A page's own views (2–3, for example «المباني \| كل الوحدات», «نظرة عامة \| المسند إليك») are a compact switch in the header row, never a row of their own. A home page whose sections are tabs opens on an overview. |
| P13.S1.7 | A stage's action sits only on its stage row in the stages box; it is not repeated as a header button. |
| P13.S1.8 | Show the «إجراءات أخرى» menu only when it holds at least one action. |

#### P13.S2 Say it once
| Rule | |
|---|---|
| P13.S2.1 | Name, number and location appear once. No crumb row, subtitle line or card first line that repeats them. |
| P13.S2.2 | The same figure never shows twice (a box and a chip, a card and a header). |

#### P13.S3 Key-figure boxes
| Rule | |
|---|---|
| P13.S3.1 | The 3–4 figures a person acts on are boxes: a big value, a short label, an optional small hint line. A box may hold a date or a short status («22 ديسمبر») as well as a number. A fifth figure goes in a box's hint line or the side card, never a second row of one box. |
| P13.S3.2 | Four boxes per row on a computer, two on a phone. A box is at most about 88 px tall. |
| P13.S3.3 | Units in one form: the riyal symbol in the label (written «المتأخر (ر.س)» / "Late (SAR)", B6.2), not repeated after every value. |
| P13.S3.4 | On a list page the boxes are the filters: clicking a box filters the list and shows it selected. Do not also show chips for the same counts. Other filters go in the one filter row. |
| P13.S3.5 | Only figures the app already has. Never invent a count. |

#### P13.S4 Cards and columns
| Rule | |
|---|---|
| P13.S4.1 | One full-width card under another is wrong on a computer unless the content needs the width (a wide table). |
| P13.S4.2 | A card with three values or fewer shares its row with another card; never alone across the full width. |
| P13.S4.3 | Side cards are compact: label–value pairs in two columns, lists of ≤ 5 rows with «عرض الكل». |
| P13.S4.4 | Card-level actions stay in the card's head. Many state buttons become one «تغيير الحالة» menu in that card. |
| P13.S4.5 | Nothing to do takes one line: an empty next step, empty list or section without data is ONE quiet line («لا توجد صيانة مفتوحة — طلب صيانة»), never a box or a table with headers. |
| P13.S4.6 | Stages of a record (approval, signing, handover) are one compact box listing every stage and its action, greyed with the reason until possible. Never a stack of full-width stage boxes. |

#### P13.S5 Tables and lists
| Rule | |
|---|---|
| P13.S5.1 | Rows 56–64 px; the header one line of 40–44 px. |
| P13.S5.2 | Status is a tag in its own column. A short reason is a second small tag or a short text in its own column, never hidden only in a tooltip. |
| P13.S5.3 | One row per period or item. Versions of the same period are ONE row with a «النسخة n» mark; older versions open on expand. |
| P13.S5.4 | Units in the column header (written «المبلغ (ر.س)» / "Amount (SAR)", B6.2). |
| P13.S5.5 | Urgent rows (late, due, emergency) first when the page is about acting on them. |
| P13.S5.6 | Search (with its placeholder and accessible name), filters and the result count on ONE row above the list. The result count shows only while a search or filter is on, so it never repeats the «الكل» box. |
| P13.S5.7 | Long values end in «…» with the full value on hover and when opened. Latin text inside Arabic is isolated so it reads correctly. |
| P13.S5.8 | A row shows it opens (a chevron at the row end, a hover background). |

#### P13.S6 A page with little data shows more
| Rule | |
|---|---|
| P13.S6.1 | If the content ends in the top half of the screen, open the newest item already expanded (the latest statement with its lines, the current lease's schedule) instead of leaving the space empty. |
| P13.S6.2 | Never pad with invented content or decorative blocks. |

#### P13.S7 Help and reasons
| Rule | |
|---|---|
| P13.S7.1 | A page or card explanation goes behind an ⓘ button beside its title. Never a card or a whole sentence row. |
| P13.S7.2 | The reason an action is greyed or blocked is always visible on the page (beside the action or in the stages box), never only on hover. |
| P13.S7.3 | A banner (warning, notice) is one compact line with its action; never a tall box. |
| P13.S7.4 | A warning that applies now, or text that decides what is allowed («أي فرق يمنع الإقفال»), stays visible as one compact line, never only behind ⓘ. |

#### P13.S8 Keep everything
| Rule | |
|---|---|
| P13.S8.1 | Every piece of information and every action the page has today stays: moved to a side card, an ⓘ, an expand or the actions menu, never dropped. |
| P13.S8.2 | Permissions, data and behaviour don't change. Layout only. |

#### P13.S9 Phone (390 × 844)
| Rule | |
|---|---|
| P13.S9.1 | One column, main content first. No sideways scroll of the page. |
| P13.S9.2 | The page's main button and «إجراءات أخرى» stay in the app's fixed bottom action bar, as the app does today. The header keeps the title, at most one status tag and the view switch. |
| P13.S9.3 | Boxes two per row. |
| P13.S9.4 | A table row becomes a compact card: name and key value; status tag; chevron. Two lines, or three when two can't hold the facts; less important facts go into the opened record. |
| P13.S9.5 | The top bar is one row of at most 56 px; the section bar is one row of swipeable pills. |
| P13.S9.6 | The save bar of a form is fixed at the bottom; fields one per row, 44 px. |

Pieces: use the app's shared standard components and tokens (`src/components/ui/standard/`, `tokens.css`, `Button.css`; the PM card board `pm-standard--board` with `PmCard` sizes small, medium, wide and full in `src/pages/PropertyManagement/standardPm.tsx`). Compact fields (40 px computer / 44 px phone, label above), buttons that look like buttons (no plain clickable words), no underlined links, earth colour for links.

Recorded owner decision, 7 December 2026 (Property Management study of Osool, owner UI rule 16): P13 added, with P13.K1 to P13.K5 in section 4 and checklist rows 21 to 27. After comparing Osool's lease page with Wassel's at the same computer size, the owner said: "we still have this problem of not showing enough boxes, columns, and info. Little information takes so much space" and "It should not waste spaces … This should be part of the design standard." He approved the look of five examples and the first three blind-tested pages, agreed version 2 and its blind test on ten more pages, then agreed the eight fixes that make version 3, and on 7 December, asked whether to write version 3 into the design standard, answered "Yes, write it". The words above and in section 4 are version 3's, with its ids prefixed P13. An earlier P13 (e0962c44), written before the owner had agreed any wording, was withdrawn the same day (10bbc6b3); this one replaces it.

Where P13 meets earlier rules, two points were settled when it was written. P7.1 already sets the field box at 40 px on a computer and 44 px on a phone with the label above (owner decision, 6 December 2026), so P13.S9.6 and the pieces paragraph repeat P7.1 and add no new size. P13.S9.2's fixed bottom action bar is the page action bar the app already has (`PageActionsPhone` in `src/pages/PropertyManagement/money/PageActions.tsx`, and `TaskPage`'s save on a phone; owner UI rule 11), not the phone workspace menu bar that F4 withdrew, so F4 stays withdrawn and L1.2 and L4.3 agree with it on a phone. The other meeting points read as below; where the words differ, P13 is the later owner decision and applies to what it names, and the earlier rule's words stand for everything else.

| Earlier rule | How it reads with P13 |
|---|---|
| B6.2 | The riyal symbol in a box label or a column header (P13.S3.3, P13.S5.4) is the value's unit, so the value is not a bare number. |
| F2 | The breadcrumb is the top bar's path (P13.F3); a page does not draw a second one. |
| P3.7, P7.6 | A step-by-step creation the owner approved (today: create a lease) keeps its steps (P13.K4); every other new record is one task screen. |
| P6.1, P6.2, P6.3, checklist row 10 | They govern a page's own tabs (P6.4); the workspace section bar follows P13.F2 on a computer and P13.S9.5 on a phone, and a page's own two or three views are the compact switch of P13.S1.6. |
| P7.5 | Boxes still sit by their width; P13.K4 allows a fourth column of narrow boxes on a computer. |
| P8.1 | On a computer, search, the one filter row and the count share one row (P13.S5.6), and the count shows only while a search or filter is on; when key-figure boxes are a list's filters (P13.S3.4), the same counts are not offered again as chips. |
| L1.1 | A list page with a «الكل» box does not repeat that count beside its title (P13.S2.2). |
| L2.1, L2.5 | The line of context under a record's name never repeats its name, number or location (P13.S2.1); key details sit in the side column (P13.K1), and every field stays one tap away. |
| L4.3 | On a computer the save sits in a bar fixed at the bottom (P13.K4), not at the end of the form or in the title row, where `TaskPage` still puts it. |
| L7.1, L7.2 | The list of groups stays; inside a group, settings sit in compact cards in two columns (P13.K5), each one row holding its one-line hint. |
| S1 | Inside a page, an empty card, list or section is one quiet line with its first action (P13.S4.5), never a box or a table with headers; S1's icon, line and main button stand for a screen that is empty as a whole. |

## 4. Layouts by unit type (L)

### L1 List (clients, units, payments, requests, files)
| Rule | |
|---|---|
| L1.1 | Order from the top: page title with count, search, the one filter row (P8.1), the list (P10). |
| L1.2 | The one main button (for example "إضافة عميل") sits in the title row on a computer and as a bottom button on a phone. |
| L1.3 | Late or blocked items come first, marked with a red edge and the reason. |
| P13.K2 | **List page** (many things: repairs, leases, buildings): header row, key-figure boxes that ARE the filters, one filter row, a full-width table. No side column. |

Recorded owner decision, 6 December 2026 (owner UI rule 12): L1.1 changed from "Order from the top: page title with count, saved views (P8.1), search and chips (P8.2), the list (P10)." to the text above, following P8.1.

### L2 Record page (client, unit, project, request)
| Rule | |
|---|---|
| L2.1 | The top shows who or what it is (name, one line of context, stage). |
| L2.2 | The next step card comes right after the top: the action, why, how late, one main button, and the one-tap results when the action is a call. |
| L2.3 | Then what the person wants or what the record is ("تبحث عن" sentence), then what was sent or done. |
| L2.4 | On a phone, contact actions sit in a bottom bar (اتصال، واتساب، موعد، النشاط، الملف); on a computer, in the side column with the latest activity. |
| L2.5 | Full details (every field) are one tap away ("الملف الكامل"), not on the first screen. |
| P13.K1 | **Record page** (one thing: a unit, a lease, an owner): header row, key-figure boxes, then two columns from 1200 px: MAIN about 2/3 (next step, the main list or schedule), SIDE about 1/3 (details, people, papers, history, short secondary lists). |

### L3 Board (manager's view of many people or items)
| Rule | |
|---|---|
| L3.1 | Counters first: at most four, each a number with what it means, red only for late. |
| L3.2 | On a phone: one list, late first, filtered by person chips. |
| L3.3 | On a computer: one list of what needs attention, late first, with the counters (L3.1) as its filters (P13.S3.4); each row names its person and its stage. |
| L3.4 | Every item on a board shows its next step and who owns it. |

Recorded owner decision, 14 December 2026 (the owner, "I approve. Go work on the sales workspace.", after the design-fit study of every workspace: 47 page groups in 9 workspaces, one standard with scoped exceptions), choice A: L3.3 changed from "On a computer: a person × stage grid where every cell is a button that lists its items beside the grid." to the text above. The manager's board stays a list of what needs attention; no person × stage grid is built.

### L4 Form (add or edit)
| Rule | |
|---|---|
| L4.1 | Ask only what the next step needs; everything else is "إضافة تفاصيل" later. |
| L4.2 | Boxes follow P7; choices follow P4; the save follows P5.1. |
| L4.3 | On a phone the save button is fixed at the bottom; on a computer it sits at the end of the form and in the title row. |
| L4.4 | Leaving a form with changes keeps them as a draft; it does not ask. |
| P13.K4 | **Form page** (create or edit): fields side by side in 2–4 columns, sections as compact groups, the save bar fixed at the bottom holding the main button. Picks (tenant › building › unit) and details in one flow. Where the owner approved a step-by-step wizard (for example create a lease: tenant › building › unit › details › review), keep the wizard: its steps are one compact row, and each step follows these rules. |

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
| P13.K3 | **Home page** (a summary: today, finance overview): header row, then a grid of cards of mixed sizes (small / medium / wide / full) with no empty cells. |

### L7 Settings
| Rule | |
|---|---|
| L7.1 | Settings are grouped into at most 8 groups listed on the side (computer) or as a list (phone). |
| L7.2 | Each setting says what it changes in one line under its name. |
| L7.3 | Changes save on their own with P5.1 feedback; risky changes (access, deleting) follow P3.2. |
| P13.K5 | **Settings page**: groups as compact cards in two columns; each setting one row (label, control, short hint). |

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

Recorded owner decision, 13 December 2026 (Saad): the phone/laptop switch in the shared device preview may turn the device; nothing else moves. It is the `turn` prop of `DevicePreview` (`src/components/ui/standard/DevicePreview.tsx`): at most 300 ms, and none under `prefers-reduced-motion`.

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

Recorded owner decision, 14 December 2026 (the owner, "I approve. Go work on the sales workspace.", after the design-fit study of every workspace: 47 page groups in 9 workspaces, one standard with scoped exceptions): six exceptions, each for the screens in its scope only. On those screens every other rule still holds; a screen outside a scope follows the standard in full. Where the row above says «own layout», these exceptions now say what that layout may do; the file library, sign-in, the reservation link and PDFs are not covered by them.

| Exception | What differs from the standard | Why | Scope |
|---|---|---|---|
| E1 Live chat | The list and the conversation take the full height; no key-figure boxes (P13.S3); a chat row is two lines (about 72 px) instead of a 56–64 px table row; the content is measured with a chat open; on a phone the typing box replaces the page's action bar (P13.S9). | A conversation moves and grows; the typing box stays under the thumb; boxes and table rows have nothing to show here. | WhatsApp chats; the client page's WhatsApp tab. |
| E2 Boards of columns | The board may scroll sideways inside its own box, as a wide table may (P10.3); the page never does. Cards follow the phone card rule (two to three lines). On a phone a board is one list (L3.2). | A stage or a day per column is the point of a board; more columns than fit is normal. | The clients board, the publishing board. Not the manager's board (L3, choice A above). |
| E3 Editors with a live preview | The preview keeps the side third and stays in view while the form scrolls; no key-figure boxes (P13.S3); the device drawing keeps its real look (recorded decision of 13 December 2026, B1). | The person checks each word against the post as they type. | The writing card, the designer, brochures, document templates, the website editor, the document editor. |
| E4 Calendars | A day cell may hold up to three items and «+n أخرى», taller than a table row; the week starts on Sunday (B6.5); on a phone the calendar is an agenda list. | A month is read as a grid; cutting it into rows loses the week. | The content calendar. |
| E5 Maps | The map fills the content area; its list sits beside it on a computer and in a sheet on a phone. This was already «own layout» above. | A map needs its area to be usable. | The project finder, geo review and labelling, market intelligence. |
| E6 Drawing canvases | Deferred: decided when the builders are reopened (`config/builders.json`). Until then nothing is excepted. | Closed today by their switch. | The model builder, the workflow builder. |

Recorded owner decision, 16 December 2026 (Saad, final yes on the WhatsApp Chats drawing «chats-v5b», relayed by the coordinating session after four rounds of pictures): E1 also covers the chat list's controls and the client panel. The list's queues (لي · غير مُسندة · الكل) are its tabs, each with its count and how many have unread messages; the line, the kind of chat and the status are one row of compact choice menus (`ActionsMenu` with checked items) that swipes sideways on a phone, instead of the shared filter row (P8.1) and its removable chips (P8.4); the empty result offers «مسح الكل». What the assistant is doing in a chat (handed to the team, answering) is a group heading with its count that opens and closes, not a chip on the row; a row keeps at most one small tag. Beside the conversation, from 1240 px, the client status panel (who, contact, the stage as green ticks with a red step when the current task is late, next, latest) with a «الحالة | الشكل السابق» switch; narrower, the same panel opens as a sheet from the client's name. The green ticks are `StageTicks` (`src/components/ui/standard/StageTicks.tsx`), the five steps of P12.1 drawn another way; P12 stands everywhere else.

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
| 8 | Numbers | Reversed codes or numbers, Arabic-Indic digits, money without the riyal symbol, or the symbol right of its number | B6.1, B6.2, B6.6 |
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
| 21 | Frame | At 1366 × 900 more than 170 px above the page content; a section bar on two rows; the current place hidden in «المزيد» | P13.F1, P13.F2 |
| 22 | First screen | After a change, no clearly higher count of facts on the first screen (or, on a page with little data, the bottom half still empty); content filling less than 60% of the first screen | P13, P13.S6.1 |
| 23 | Page header | An element alone on a row under the header; more than 3 tags beside the title; more than one main or one secondary header button, or other page actions outside the one menu | P13.S1.1, P13.S1.2, P13.S1.3 |
| 24 | Cards | A label–value card more than 40% empty width (tables excluded) | P13.S4.1, P13.S4.2 |
| 25 | Tables | Rows under 56 px or over 64 px; a second line for status; a reason only in a tooltip | P13.S5.1, P13.S5.2 |
| 26 | Repeats | A name, number, location or figure shown twice | P13.S2.1, P13.S2.2 |
| 27 | Phone space | At 390 × 844 more than one column, sideways scroll, the main button or «إجراءات أخرى» outside the bottom bar, rows not as P13.S9.4, a top bar of more than one row | P13.S9 |

Rows 21 to 27 are P13.M, the measured checks of P13: measure rows 21 to 26 at 1366 × 900 in Arabic, and row 27 at 390 × 844.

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
