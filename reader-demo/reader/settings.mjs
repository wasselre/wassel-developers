// Named settings of reader v2 (26 Dec 2026). The plan's five open questions stand here, so the owner can change one number and run again.
// Nothing here has been decided by the owner yet: each value is the default the plan suggests (or, where it suggests none, the one named in "why").
// ---- 27 Dec 2026: the instruction changes. Each one is its own switch. ON by default: 5a and 9 (the developer, 27 Dec 2026, evening, after the paid check). OFF: 5b (question to the owner), 7, 7b (needs a paid test the developer approves), 8 (dropped).
//  env INSTR not set = the defaults.   INSTR="5a,7b" = exactly these, no others.   INSTR=none (or an empty list) = all off = the reader before these changes, byte for byte.
//  PowerShell cannot set an empty variable, so write "none" to turn all off.
//  5a  an outdoor space without a name is an entry when a size is printed for it alone      5b  the same for every other space without a name
//  7   a measuring line outside the walls that spans exactly one room is that room's line   8   an enlarged look at the wet rooms of each flat on a storey
//  7b  = 7 without the half-sentence "and also of a room further inside that lies between the same two walls", which made the reader borrow a number printed in the room next door
//  9   the printed-text step sets a number aside when it is not the number of this flat on this storey, and says so
export const INSTR_NAMES = ['5a', '5b', '7', '7b', '8', '9'], INSTR_ON = ['5a', '9'], given = process.env.INSTR?.trim();
const wanted = given === undefined ? INSTR_ON : given === 'none' ? [] : given.split(',').map((x) => x.trim()).filter(Boolean), strange = wanted.filter((x) => !INSTR_NAMES.includes(x));
if (strange.length) throw new Error('INSTR: unknown switch ' + strange.join(', '));
if (wanted.includes('7') && wanted.includes('7b')) throw new Error('INSTR: 7 and 7b are two versions of the same line, take one');
export const INSTR = Object.freeze(Object.fromEntries(INSTR_NAMES.map((k) => [k, wanted.includes(k)])));

export const SETTINGS_V2 = {
  // Question 1. How far off may a printed room size be before we ask? 0.35 = 35%. The plan says 25-35% and "start at 35%, always with a second look".
  SIZE_MISFIT_LIMIT: 0.35,
  // from this misfit on the first look sends a room to the enlarged second look; a question needs: second look says "no", both looks at least this far off, one of them past the limit
  SIZE_LOOK_FROM: 0.25,
  // Fix 5 (27 Dec 2026). A size that is marked unsure ANYWAY and is drawn this far off gets both numbers in its question. It never makes a new question.
  SIZE_SHOW_FROM: 0.15,
  // Fix 5, NOT decided by the owner: null = off. Places named in ONE open space cannot print more m2 together than the space has; 0.10 = ask when they print 10% more.
  // Old sets: 37 open spaces, 3 are over (13, 16, 39%), all 3 real file faults, no false alarm. But two of these homes have no other question, and a question about a real fault counts as needless today (question 2).
  OPEN_SPACE_LIMIT: null,
  // Question 2. Is a warning needless when our own key calls the value unclear, or the file has a real fault? true = yes, count it as needless (today's scorers do).
  COUNT_UNCLEAR_AS_NEEDLESS: true,
  // Question 3. AutoCAD: is the limit "1 correct home in 10" counted per 'floor' or per 'villa'? 'floor' is the row the plan uses; the scorer always prints both.
  AUTOCAD_NEEDLESS_UNIT: 'floor',
  // Question 4. Flat areas in a drawing ("AREA = 91.26 SQM"): 'note' = only show them in one note per file; 'save' = also hand them back as flat_areas.
  FLAT_AREA_TEXT: 'note',
  // Question 5. Bedroom with an open wardrobe niche: 'either' = a printed size is fine when it fits the longest line OR the bed part; 'longest' or 'bed' = only that one.
  NICHE_SIDE: 'either',

  // Fix 2, AutoCAD: first gate (plain rules) and second gate (free space round the name).
  CAD_AREA_MAX_M2: 80, CAD_SIDE_MIN_M: 1, CAD_FIT_LIMIT: 0.25,
  // Fix 3, AutoCAD: warnings that the free check showed to be useless are off; the symbols stay a reason for a third look.
  // "Hall = living room unless clearly an entrance or corridor": what is "clearly"? A HALL counted as living is ASKED when it is narrower than this (metres). The two numbers are the builder's, not the owner's.
  CAD_HALL_CORRIDOR_M: 2.0, CAD_HALL_LANDING_M: 2.5,
  // a doubt that only ONE of the two readings wrote: false = dropped, as on 25 Dec. On 133 old floors true would catch 1 silent mistake and put a needless warning on 8 more floors.
  CAD_KEEP_SINGLE_DOUBTS: false,
  // Officer, 26 Dec night, NOT decided by the owner. true = a doubt the AI wrote about an "other room" kind (hall, closet, dining ...) is a note beside the number, not a question.
  // Run C, 74 seen floors: needless 43 -> 23 of 67 right floors (est. all 133 floors 55% -> 25%); 3 of 666 other-room values wrong with only a note; homes, bedrooms, bathrooms unchanged (autocad-work/both.mjs).
  CAD_OTHER_DOUBTS_AS_NOTES: false,
  CAD_WARN_TOILET_SYMBOLS: false, CAD_STREET_TEXT_IS_MARK: true, CAD_HOMES_FROM_FILE: true,

  // Fix 7 (27 Dec 2026, approved by the developer): a doubt the AI wrote is never deleted by our program. It ends only when the PAGE proves the value:
  // a room size: the printed square metres are length x width; the bathrooms of a flat on a storey: the room list names them one by one, as many as both readings counted.
  // 'any' = the doubt of one reading is enough for a question; 'both' = only a doubt of both first readings (the doubt of one reading is dropped, as on 26 Dec).
  KEEP_SIZE_DOUBTS: 'any', KEEP_BATH_DOUBTS: 'any',

  // Unit plans. SIZE_CHECK: the size check of fix 1 (question 1); it is switched OFF when its trial flags more than 1 of the 15 clean homes.
  SIZE_CHECK: true,
  // the title's bedroom number ("3 Bedroom Floor Plan") is compared with the counted bedrooms
  TITLE_BEDROOMS: true,
  // ask when this share of the rooms has no name on the drawing (only a number, or nothing): their list may stand on another page
  UNNAMED_SHARE: 0.3,
  // printed m2 against printed ft2: rounding of both numbers is always allowed; extra slack as a share of the m2 (0 = none)
  FT2_SLACK: 0,
};
