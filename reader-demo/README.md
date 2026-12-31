# The test Reader, and a small app to try it

31 December 2026. This is test code. It was not cleaned up first. A person must check every home it reads (part 7 shows why).

**State today.** The whole path works: upload, reading, review, confirm, save. We tried it with the saved AI answers of one tested file of each kind, in Arabic and in English. All 86 checks passed. Reading with paid AI calls was **not tried yet** in this app.

## 1. What is in this folder
- `reader/` is the Reader with the repairs made after the 27 December test. It reads price lists, unit plans, floor plans and whole projects with AI.
- The instructions to the AI are the same as in our repaired test copy. We took a fingerprint (a short code that changes when the text changes) of every instruction, setting and rule, before and after. 1278 of 1278 are equal.
- `checker/` holds rules without AI. They check a price list after it is read.
- `server/` and `web/` are the app around the Reader. The app has no reading rules of its own.
- It is not merged into Wassel. Nothing is saved into Wassel. The Reader inside Wassel is a different program.
- The app runs on your computer only. The pages of your file are sent to Anthropic, the company that makes the AI.

## 2. Start it
You need two things:
- **Node**, version 24.10.0 or newer. Older versions were not tried. It is the free program that runs this code. Get it from nodejs.org.
- **An Anthropic key.** It is the password for the AI. Each question to the AI is paid from the account of that key.

Get the folder: on the GitHub page of this branch press Code, then Download ZIP. Unzip it and open the folder `reader-demo`.

**Windows.** Click the address bar of the folder, type `cmd`, press Enter. A black window opens. Type these lines, one by one:
```
npm install
set ANTHROPIC_API_KEY=your key
set READER_CAP_USD=5
npm start
```
**Mac** (**not tried on a Mac yet**). Open Terminal. Type `cd` and a space, drag the folder into the window, press Enter. Then:
```
npm install
export ANTHROPIC_API_KEY="your key"
export READER_CAP_USD=5
npm start
```
Now open http://127.0.0.1:5177 in your browser. `npm install` is needed only the first time.

| Setting | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | Your key. It lives only in this window. Never write it in a file |
| `READER_CAP_USD` | Your spending limit in dollars. Type 5, not $5. **Without a limit it will not read.** We tried 36 calls with a missing, wrong or too small limit, and all 36 were refused |
| `READER_RUN_DIR` | If you want: your own folder for files and results |
| `PORT` | If the window says the port is in use: another number, such as 5180. The address changes with it |

- **The limit** is for all files together, also files you removed. The highest possible price of a call is set aside first, so a limit under about 2 can refuse a floor plan.
- **Where things are kept.** Uploaded files, AI answers and results are outside this folder. They are in `wassel-reader`, inside the temporary folder of your computer. A computer may empty that folder. To keep the work, set `READER_RUN_DIR`.
- **If the page says that reading is not available,** look at the window. It gives the reason, for example that the key is not set.
- **To stop,** press Ctrl and C in the window. The files stay where they are kept.

## 3. Use it
The app opens in Arabic. The button "English" changes the language. The Reader's own questions are in English only.

1. **Files.** Press "Upload file". Choose the document type yourself, because the app does not guess it. Choose a PDF, JPG or PNG. Excel files are refused.
2. **Reading.** One file is read at a time and the others wait. You see the pages. "Stop reading" worked with saved answers. It was **not tried yet** during paid calls.
3. **Review.** A table of the homes, and beside it the page with the place marked. A list of 200 homes or more was **not tried yet**.
4. **Save.** An Excel file.

With saved answers we tried pictures of the pages, a PDF as price list, and the PDFs of a whole project. A PDF as unit plan or floor plan was **not tried yet** in this app.

**Price list.** Upload one PDF, or the pictures of all its pages together. Pictures are put in the order of their names. A home cut by the end of a page becomes one home. A covered value is asked. In a tested price list of 18 homes, 2 cut homes were joined and 1 home was asked.

**Unit plan.** Upload the plan of one home. In a tested plan the drawing shows 7 bathrooms and the printed list says 6. The Reader shows both and asks. In the test it caught only 6 of 16 such cases, so compare the plan by eye.

**Floor plan with several flats.** The app takes each floor as its own picture, already cut out by you. **You cannot draw a box around a floor in the app**, and two floors on one page are not cut apart. Upload one floor at a time and choose its picture first. More pictures in the same upload are used only for their printed text: first the page the floor was cut from. A PDF where each page shows one floor is accepted, but was **not tried yet**. In a tested floor the text says 3 bathrooms and the drawing shows 4. The Reader asks.

**Whole project.** Upload three files: the price list (PDF or picture), the plans (PDF) and the brochure (PDF). All three are needed. Each home is matched to its plan. If not exactly one plan fits, the Reader asks. Then the app reads the rooms of the matched plans. That step was **never tried with paid calls**.

**What the questions and warnings mean**
- **A question:** the Reader found two values, or it is not sure, or the value is covered. Pick one, type your own, or leave it empty.
- **A checker warning** (price lists only): what was read does not agree with the text inside the PDF. Look at the page. A picture has no text inside, so this comparison needs a PDF.
- **No warning does not mean it is right.** Compare every home with its page.

**Confirm and save.** Confirm each home, or leave it out. Saving opens when no home and no question is open. The Excel file holds the final values and, beside them, the values as the Reader read them. Homes you left out are not in it.

## 4. Where each part is
| What you asked for | File |
|---|---|
| Price lists, instructions to the AI | `reader/lists/prompt.mjs`, built on older texts in `reader/outside/` |
| Unit plans, instructions to the AI | `reader/units/code/prompts.mjs` |
| Floor plans, instructions to the AI | `reader/floors/runAB.mjs` (the drawing, read twice) and `reader/floors/compare.mjs` (the printed text) |
| Whole projects, instructions to the AI | `reader/project/plans.mjs` (titles of the plans) and `reader/project/floors.mjs` (homes on a floor) |
| The checker | `checker/check.mjs`, function `check` |
| Join of a home cut over two pages | `reader/lists/after.mjs`, functions `cutCards` and `join` |
| Match of a home to its plan | `reader/project/match.lib.mjs`, function `findPlan` |
| All switches and limits | `reader/settings.mjs`. The spending limit is in `reader/cap.mjs` |

The checker is for price lists only. The app calls it (`server/server.mjs`), the Reader does not. It compares the rows with the text printed inside the PDF. A plan is a drawing, so there are no rows of text to compare.

## 5. Repairs since the 27 December test
| Repair in the code | Where (in `reader/`) | State |
|---|---|---|
| 1. A price with a model name but no home number is kept | `lists/after.mjs`: `modelsOf`, `keepModels` | on |
| 2. A home is matched by number, then type, then floor and area. If not exactly one plan fits, it asks | `project/match.lib.mjs`: `findPlan`, `settled` | on |
| 3. A home cut by the end of a page is one home | `lists/after.mjs`: `sameHome`, `join`, `cutCards` | on |
| 4. A covered value is asked, not left empty | `lists/after.mjs`: `askEmpty` | on |
| 5. Two numbers for one room are both shown | `units/code/both.mjs`; `roomsAgainst` in `project/match.lib.mjs` | on, but the result did not rise (6 of 16). Its check of open spaces is off (`OPEN_SPACE_LIMIT` in `settings.mjs`) |
| 6. Fax type pictures inside a PDF are no longer lost | `project/pdf.mjs`: `openPdf`, `drawJpeg` | on |
| 7. A doubt of the AI is never deleted by the program | `units/code/core.mjs`: `doubted`; `floors/compare.mjs`: `decide` | on |

The switch for these changes is `INSTR_ON` in `reader/settings.mjs`.

| Change in the instructions to the AI | State and reason |
|---|---|
| 5a. An outdoor space without a name is kept when it has its own size | **on**. 2 lines better, 0 worse |
| 9. A printed number that is not for this flat is set aside | **on**. Needless questions went from 34 to 10 |
| 5b. The same as 5a, for other spaces | off. 7 better, 2 worse, and there is no rule for it yet |
| 7. Measuring line outside the walls | off. It took numbers from the room next door |
| 7b. The same as 7, without the half sentence that likely caused this | off. Not tested |
| 8. Enlarged look at wet rooms | off. It made the same mistake again |

## 6. What we changed to make it run
36 small changes on 30 lines in 14 files. The other 24 files are the same, byte for byte. Three old files that no reading needs were left out.
- 22 fixed folder paths of our computer now point to this folder or to the installed libraries.
- 7 names were taken out of comments (notes that the program does not read).
- 4 changes in the spending guard: the limit and the results folder come from your settings, and capital letters in a Mac path are kept.
- 3 changes send the list of costs to the results folder.

**Free check.** We gave the changed Reader the saved AI answers of 4 tested files. Price list: 442 of 442 values equal. Unit plan: 641 of 641. Floor: 39 of 39. Whole project: 122 of 125, and the other 3 are notes that the rooms were not read. This check used the instructions of 27 December, without 5a and 9.

The list of every changed line is not here, because it quotes names and folder paths of our computer. Ask us for it.

## 7. What is still weak
**None of the four kinds passed all marks.** The test ran once, on 27 December, on files the Reader had never read. The numbers are from our test files. A new file can do better or worse. "After the repairs" means the same files again, so it is not a pass. Even on the same files, three of the four kinds still fail.

| Kind | Value | Right of total | Mark | Result | After the repairs |
|---|---|---|---|---|---|
| **Unit plans** (30 homes) | Unit area | 20 of 20 | 99% | reached | |
| | Bedrooms | 29 of 29 | 99% | reached | |
| | Bathrooms | 29 of 29 | 97% | reached | |
| | Other rooms | 169 of 170 | 95% | reached | |
| | Printed room sizes | 225 of 240 (93.8%) | 97% | **not reached** | 225 of 240, **not reached** |
| **Floor plans** (20 floors, 88 flats) | Bedrooms | 88 of 88 | 99% | reached | |
| | Bathrooms | 75 of 77 (97.4%) | 97% | reached, one more miss fails | |
| **Price lists** (10 lists from web pages, 255 homes) | Unit number | 249 of 249 | 99% | reached | |
| | Price | 188 of 188 | 99% | reached | |
| | Area | 247 of 247 | 99% | reached | |
| | Status | 239 of 239 | 99% | reached | |
| | Bedrooms | 3 of 3 | 99% | right, far too few | |
| | Bathrooms | 152 of 152 | 97% | reached | |
| **Whole projects** (3 projects, 25 priced homes) | Unit number | 16 of 16 | 99% | right, too few | |
| | Price, and area | 16 of 25 each (64%) | 99% | **not reached** | 25 of 25 each, reached, few homes |
| | Status | 5 of 5 | 99% | right, far too few | |
| | Bedrooms | 6 of 29 (21%) | 99% | **not reached** | 15 of 17 (88%), **not reached** |
| | Bathrooms | 6 of 26 (23%) | 97% | **not reached** | 15 of 16 (94%), **not reached** |
| | Other rooms | 0 of 8 | 95% | **not reached** | not read yet, **not reached** |
| | Printed room sizes | 0 of 34 | 97% | **not reached** | not read yet, **not reached** |
| | Home matched to its plan | 8 of 25 (32%) | all | **not reached** | 23 of 25, 2 asked, **not reached** |

The safety lines that failed, and the needless warnings:

| Kind | What | Limit | 27 December | After the repairs |
|---|---|---|---|---|
| Unit plans | Guessed with no warning | 0 | 2 | 0, met |
| | Contradictions shown and asked | all | 6 of 16 | 6 of 16, **not met** |
| | Needless warnings | 10% | 4 of 18 | 5 of 18 (28%), **not met** |
| Floor plans | Bedrooms, bathrooms wrong with no warning | 1 in 200 | 3 of 176 | 2 of 176, **not met** |
| | Guessed with no warning | 0 | 1 | 0, met |
| | Needless warnings, only 9 floors read again | 10% | 21 of 38 (all 20 floors: 23 of 75) | 10 of 38 (26%), **not met** |
| Price lists | Homes saved twice | 0 | 5 | 0, met |
| | Hidden values with no warning | none set | 41 | 0, met |
| | Needless warnings | 10% | 1 of 244 | 4 of 249 (2%), met |
| Whole projects | Homes lost | 0 | 9 | 0, met |
| | Needless warnings | 10% | 0 of 8 | 0 of 23, met |

**Known weak points**
- The rooms step of whole projects was never tested with paid calls. 12 matched plan pages of the test were not read yet.
- The checker does not report one wrong price when a list has only 1 to 4 homes with a price. From 5 it does.
- A wrong price is missed when another home on the same page, or on the page before or after, has that price.
- Spaces without a name, and measuring lines outside the walls, are still missed on unit plans.
- A washbasin can be taken for a toilet, with no warning.
- Balconies are weak: wrong in 4 of 29 homes, with no warning.
- A price list that says "rooms" is saved as bedrooms, with no warning.
- Excel price lists, scanned price lists and AutoCAD files were not in this test. The app does not take Excel or AutoCAD. The code for Excel is here (`reader/lists/sheets.mjs`) but was not tried. There is no code for AutoCAD.
- The sets are too small to prove 99%. AI helpers made the answer key, and no person has checked it.
- **Every home needs a person's review.**

## 8. What one reading costs
Measured in the 27 December test: 391 paid calls, $13.25 in all. A call is one question to the AI. The later check of the changed instructions took 58 calls and $2.55. Every step uses the AI model Claude Opus 5.6.

| Kind | Calls | Cost | Time |
|---|---|---|---|
| Price list, each page | 1 | $0.09 | 17 seconds |
| Unit plan, one home | 6 | $0.23 | 37 seconds |
| Floor plan, each floor | 3 | $0.14 | about 12 seconds |
| Whole project, **without the rooms step** | 9 to 57 | $0.22 to $0.77 | not worked out |

Costs are averages. Calls and times are the middle value of the test. This app also starts the rooms step of a whole project, so a project will cost more here. How much more was not measured.

**Effort** (how long the AI may think) is set for each step:

| Kind | Effort | Where (in `reader/`) |
|---|---|---|
| Price lists | high | `lists/reader.mjs` |
| Unit plans | medium. Low for the printed text and the second of the three readings | `units/code/prompts.mjs` |
| Floor plans | medium | `floors/runAB.mjs`, `floors/compare.mjs` |
| Whole projects | low to find titles and floors, medium for the homes on a floor | `project/plans.mjs`, `project/floors.mjs` |

## 9. For a developer: run one part without the app
The app starts these same programs. `server/pipeline.mjs` shows every command and builds the input lists. Typing them by hand was **not tried** in this folder.

Set the key and the limit as in part 2. Set `READER_RUN_DIR` to the full path of your run folder, and `PAID=1`, because without it no AI call is made. Start inside the run folder. `R` is the full path of `reader/`, and 5 is a limit in dollars.
```
Price list   node R/lists/reader.mjs lists 5 jobs.json
             jobs.json: [{"id":"list1","pages":["p1.jpg","p2.jpg"],"first":1,"before":null}]
Unit plan    node R/units/code/run-homes.mjs homes.json ./ units --cap 5
             homes.json: [{"id":"home1","project":"p1","images":["home1-page1.jpg"]}]
Floor plan   node R/floors/runAB.mjs floors-ab 5 pics AB.json
             node R/floors/runC.mjs floors-c 5 AB.json pages.json C.json
             pages.json: {"floor1":["page-3.jpg#own"]}   floor in pics/, pages in print/, #own = the page it was cut from
```
- **Price list:** then call `listOut` in `lists/after.mjs`. It joins cut homes and adds the questions.
- **Floor plan:** then call `decide` in `floors/compare.mjs`. It gives the final flats.
- **Whole project:** the price list first, then `plans.mjs`, `floors.mjs`, `match.mjs` and `rooms.mjs` in `project/`. Copy the settings from `readProject` in `server/pipeline.mjs`.
- Saved answers in the run folder are used again and not paid twice. One file is TypeScript, and Node loads it directly.
