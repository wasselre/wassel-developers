import { z } from 'zod';
import { INSTR } from '../../settings.mjs';
// Changes 5a, 5b, 7, 7b (27 Dec 2026). A switch that is off gives the words of before, byte for byte. 5a is on by default (settings.mjs).
export const WORDS_5A = ' An OUTDOOR space of this home without a name (a terrace, roof, yard, garden or side strip) is an entry too, but only when it is clearly drawn AND a size is printed for it alone (both sides, or its square metres): type other, name empty.';
export const WORDS_5B = ' Any other space of this home without a name (an entrance, lobby, passage, corridor, light well or shaft) is an entry too, but only when its walls are clearly drawn AND a size is printed for it alone (both sides, or its square metres): type other, name empty.';
export const LINE_7_OLD = '- Lines outside the outer walls are for the whole home: do not use them for rooms.';
export const LINE_7_NEW = "- Lines outside the outer walls: go from both ends of the line straight into the drawing. When the two ends stand at the two walls of ONE room, the number is a side of that room, and also of a room further inside that lies between the same two walls. A line that runs over several rooms or over the whole home, or that ends anywhere else than at the two walls of the room, is not the size of a room: do not use it.";
// 7b = 7 without ", and also of a room further inside that lies between the same two walls". Written 27 Dec evening, never read by the AI yet.
export const LINE_7B = "- Lines outside the outer walls: go from both ends of the line straight into the drawing. When the two ends stand at the two walls of ONE room, the number is a side of that room. A line that runs over several rooms or over the whole home, or that ends anywhere else than at the two walls of the room, is not the size of a room: do not use it.";
const LEVELS = ['basement', 'ground', 'mezzanine', 'first', 'second', 'third', 'annex_or_roof', 'single_floor', 'unknown'];
export const TYPES = ['bedroom', 'majlis', 'living', 'dining', 'kitchen', 'maid', 'driver', 'laundry', 'store', 'dressing', 'studio', 'balcony', 'other'];
export const COUNTED = ['bedrooms', 'bathrooms', 'majlis', 'living', 'dining', 'kitchen', 'maid', 'driver', 'laundry', 'store', 'dressing'];
const num = z.number().nullable();

const PRINTED = `list: the numbers of rooms that the pages PRINT for this home OUTSIDE the drawing: a written list of rooms, a table, a numbered legend, or icons with words ("5 دورات مياه"). Names and labels written inside the rooms of the drawing are not a list. has_list false and every number null when there is none.
Give for each kind the number the list says; null when the list does not mention that kind (never 0 because it is missing, never a count from the drawing). A name listed once without a number is 1. Add up entries of the same kind over all floors. bedrooms holds master bedrooms and suites, never the maid's or driver's room. A suite that is said to have its own bathroom or dressing room adds 1 to those too. bathrooms holds guest, master and maid's toilets when they are listed. "Living & dining" is 1 living and 1 dining. A kitchen and an open (or preparation) kitchen are 2 kitchens. Diwaniya is not a majlis. Extras under headings such as features belong to the list too.
totals, in square metres, exactly as printed: total = the area of the home when one area is printed, or the one called total / المساحة الإجمالية / TOTAL AREA; built = only when called built-up area / مسطح البناء; private = only when called private, net, internal or unit area / المساحة الخاصة / UNIT AREA beside another total; balcony_or_terrace = every printed area of a balcony, terrace or private roof, each number once (empty when none). An area with its own name (built-up, unit) goes under that name only, never also under total. Land or plot area is none of these. Never add numbers up. null when not printed.
bathrooms_hold: whether the printed bathroom number holds the maid's (or driver's) toilet and the guest toilet, only when the PRINT lets you tell: "yes" when the list says the number holds it, "no" when that toilet is listed apart from the number, "cannot_tell" otherwise and when no bathroom number is printed. Never judge this from the drawing.
unsure: names of the fields above (for example "bathrooms", "total") whose print is hard to read or may belong to another home.`;
const Printed = { has_list: z.boolean(), list: z.object(Object.fromEntries(COUNTED.map((k) => [k, num]))), totals: z.object({ total: num, built: num, private: num, balcony_or_terrace: z.array(z.number()) }), bathrooms_hold: z.object({ maid: z.enum(['yes', 'no', 'cannot_tell']), guest: z.enum(['yes', 'no', 'cannot_tell']) }), unsure: z.array(z.string()) };

export const LOCATE = {
  effort: 'medium', maxOut: 6000,
  system: `You get the page picture(s) of ONE home (a flat, villa or townhouse) from a real-estate plan or brochure, Arabic or English. You find its floor drawings and copy what is printed beside them. You do not count rooms in the drawing.

floors: one entry for every floor plan drawing of this home, seen from above; a home with several levels has one drawing per level. box is [left, top, right, bottom] in pixels of that picture and must hold the whole drawing: every room, balcony, terrace, stair, garden, outside walls and the measuring lines round it, but not the printed list or legend of rooms beside it, and not another level's drawing.
Leave out: three-dimensional views when a flat plan is there too, photos, site maps, small key plans that show where the home sits in the building, and other homes. When only a three-dimensional view from above exists, use it. On an official unit sheet take only the detailed unit drawing, not the site plan or the building key plan. Give each level ONCE, the largest and clearest drawing; leave out a possible later extension.
level: from the printed title, or judged from the drawing; single_floor for a flat on one level. title: the printed words, or empty.
legend_box: the box of the printed list, table or numbered legend that gives names or sizes of this level's rooms; null when there is none. legend_picture: the number of the picture that box is in: the same picture as the drawing, or another page of this home when the drawing carries only numbers or letters and their list stands there. When the list is printed in two languages take the box that holds both, or the English one. 0 when there is none.

${PRINTED}`,
  schema: z.object({ floors: z.array(z.object({ picture: z.number(), level: z.enum(LEVELS), title: z.string(), box: z.array(z.number()), legend_box: z.array(z.number()).nullable(), legend_picture: z.number() })), ...Printed }),
};
export const TEXT = {
  effort: 'low', maxOut: 4000,
  system: `You get the page picture(s) of ONE home from a real-estate plan or brochure, Arabic or English. Copy only what is printed beside the drawing; look at every digit twice.

${PRINTED}`,
  schema: z.object(Printed),
};

const ROOMS = `Two lists come back: rooms (every room and outdoor space except the washing spaces) and wash (toilets, bathrooms, washbasin rooms). x, y is the middle of the space in pixels of picture 1. name: the printed name in short, or its number's name in the legend; the number itself when no list explains it; empty if nothing is printed.
drawn_as: empty when the printed name fits what is drawn, when no name is printed, and when the room is drawn empty. Only when the drawing clearly shows ANOTHER kind of room than the name says, say in at most eight words what is drawn (a room printed STORE that is drawn with a bed: "bed, toilet and shower"). Missing furniture, a table in a living room or a cupboard is no such case.

ROOM TYPES. The printed name decides; furniture decides only where nothing is printed.
- bedroom: master bedrooms and suites too. Never the maid's or driver's room. A room in the yard or on the roof, outside the home itself, that is called only ROOM or غرفة is not a bedroom: give it as other with type_unsure true.
- studio: the one open room to live and sleep in of a home that is printed STUDIO or ستوديو, or that has a bed in its only room. It is not a bedroom and not a living room.
- maid, driver: their sleeping rooms, counted apart. Without a name: a very small room with one narrow bed by the laundry, kitchen, roof or outside entrance.
- majlis: named majlis, men's or guest reception, or, without names, a closed sitting room by the entrance apart from the family living room. Diwaniya is "other".
- living: living, family, sitting room or hall (صالة, معيشة). A room called only HALL is a living room, unless it is clearly an entrance or a corridor (a narrow passage, the space behind the entrance door or round the stair): that is other. dining: ONLY where the word dining (dining, dinning, طعام, سفرة) is printed on the drawing for that place, or its number stands for dining in the legend. A table with chairs is never a reason for a dining entry, also when the plan prints no names at all. One open space with two printed names (living and dining, kitchen and dining) is one entry for each name. When the plan prints names, do not add a living, dining or sitting place that has only furniture and no name. The same name printed twice inside ONE open space is one entry. One room printed with two uses ("laundry and store", غرفة غسيل ومستودع) is one entry for each use, both at the same place; give the size to the first one only.
- kitchen: each kitchen named; an open or preparation kitchen beside a kitchen is a second one.
- laundry, store: named, or clearly drawn as a room for it. dressing: a room or closed walk-in space for clothes, named or drawn as such; a cupboard along a bedroom wall is not one.
- balcony: every balcony with that name, and also one without a name when it is clearly drawn: an open strip or platform outside the outer wall with a parapet or railing, reached through a door or glass door. Not a ledge for air conditioners, not a planter. other: terrace, roof, yard, garden, garage, lobby, entrance, corridor or stairs only when a name is printed, and anything else with a printed name.${INSTR['5a'] ? WORDS_5A : ''}${INSTR['5b'] ? WORDS_5B : ''}
A room without a name that you can recognise by its fittings is still an entry. But when the drawing or its legend names the bedrooms, living rooms, maid's room or store, a further room without any name is not counted as one of these unless its bed or fittings are clearly drawn: give it as "other". A cut-out may show part of a neighbouring home, often paler or mirrored: leave that out.
If the print is so pale that no fixture can be made out, a small room that is clearly a bathroom by its place, size and cubicle wall still gets one entry in wash with bowl "unsure".
type_unsure: true when you had to guess the type or whether it is a room of this home.

SIZES. Only numbers PRINTED on the picture, in metres (convert when printed in centimetres or millimetres: 350 is 3.50). Never measure, add, multiply or guess.
- When length x width is written for the room (inside it, or in the legend under its name or number), copy both. size_from = "written" when inside the drawing, "legend" when beside it.
- Otherwise use the measuring lines (size_from = "lines"). Each room has one line across and one line down; the number belongs to the line it sits on, and the line ends at the two walls it touches. Take for each direction the line that runs the FULL inside width or depth of the room, wall to wall, across cupboards; not a line for a part of the wall, a cupboard, a door, a counter or a recess. If a room is not a plain rectangle, length and width are the longest wall-to-wall lines in each direction, and width_2 is the printed line of its narrower part (the second width of an L-shape, or the part with the bed when a niche or an entrance passage is open to the room). width_2 is null for a plain rectangle and when no second line is printed. Follow every line to both ends before you use it.
- One open hall for two or three named places (majlis and dining, living and dining) with lines or a size only for the entire hall: give that size to the majlis, or when there is no majlis to the place whose name stands first, and write in its shared_with the names of the other places it covers. The other places get null for all sizes, size_unsure false, and the name of the first place in shared_with. shared_with is empty for every size that is the room's own.
- If a line runs on past this room into another room (not the open hall above), or only pieces of the wall are given, or you cannot tell whose line it is, that side is null and size_unsure is true. If only one side is printed give that one and leave the other null. A null is fine; a wrong number is not.
${INSTR['7b'] ? LINE_7B : INSTR['7'] ? LINE_7_NEW : LINE_7_OLD}
- area_ft2: the square feet printed for the room (ft², sq.ft), copied and never converted; null when none. area: only when square metres are printed for that room or terrace, inside it or just beside it ("Area = 4.07" next to a balcony). Levels such as +4.00, FFL, FCL, door codes (D3) and room numbers are not sizes.
- size_from = "none" when nothing is printed for the room. size_unsure: true whenever a digit is hard to read or the owner of the line is doubtful.

WASHING SPACES. What counts is the TOILET BOWL, not the washbasin.
A toilet bowl is a small closed oval joined to a tank or fixed straight to a wall. A bidet is a second small oval beside a toilet, without a tank. A washbasin is a round or oval bowl set INSIDE a counter or a square block, often with a tap. Do not take a washbasin, a chair, a washing machine, a floor drain or a shower head for a toilet.
A home often has a washbasin room (named Powder, Wash, مغاسل, or not named) that you walk through, or that lies beside, to reach a small toilet room: two spaces with one toilet between them. A shower, bath or toilet cubicle inside a bathroom, even with its own glass or partition and its own name (SHO., W.C), is part of that bathroom and not a space of its own. Two bathrooms back to back, each with its own door and its own toilet, are two spaces.
Look in every small room, along every wall, beside the maid's room, on the roof and in buildings apart from the house.
- bowl: "seen" only when you can make out the toilet bowl itself in THIS space; "covered" when a number, letters or a very poor print hide the place and its name says it is a bathroom, toilet or W.C; "unsure" when there is a shape that may be a toilet and you cannot tell; "none" when it has only a washbasin, shower or other things. Never write "seen" because of the name.
- basin: true when a washbasin is drawn in it.
- way_to: when this space is the washbasin room of a toilet room next to it, the position of that toilet room in the wash list (first = 1); otherwise 0.
Their sizes follow the same rules as rooms.

dining_words: "printed" when a word for dining, or a number that the legend explains as dining, stands on the drawing; "unreadable" when a label or number stands in the living hall, by a table or in a room, that cannot be read or has no legend in the pictures, and it might say dining; "none" in every other case, also when a table is drawn without any label. dining_kind: "own_room" for a closed dining room, "open_area" for a named part of an open hall, "merged" when one label names hall and dining together ("living & dining"), "none" when no word says dining.

cut_off: true only when part of this home's drawing is missing at the edge of the picture. drawing_too_poor: true only when the rooms cannot be made out at all.`;
const Size = { length: num, width: num, width_2: num, shared_with: z.string(), area: num, area_ft2: num, size_from: z.enum(['written', 'legend', 'lines', 'none']), size_unsure: z.boolean() };
const Floor = z.object({
  rooms: z.array(z.object({ x: z.number(), y: z.number(), name: z.string(), drawn_as: z.string(), type: z.enum(TYPES), type_unsure: z.boolean(), ...Size })),
  wash: z.array(z.object({ x: z.number(), y: z.number(), name: z.string(), bowl: z.enum(['seen', 'covered', 'unsure', 'none']), basin: z.boolean(), way_to: z.number(), ...Size })),
  dining_words: z.enum(['printed', 'none', 'unreadable']), dining_kind: z.enum(['own_room', 'open_area', 'merged', 'none']),
  cut_off: z.boolean(), drawing_too_poor: z.boolean(),
});
export const FLOOR_A = { effort: 'medium', maxOut: 12000, schema: Floor, system: `You read ONE floor of a home from its floor plan: which rooms it has and the sizes printed for them. Search the picture in strips from top to bottom.\n\n${ROOMS}` };
export const FLOOR_B = { effort: 'low', maxOut: 12000, schema: Floor, system: `You walk through ONE floor of a home on its floor plan and write down each room and the size printed for it. Start at the entrance or the stair and go through every door, into the smallest rooms too.\n\n${ROOMS}` };
export const FLOOR_C = { effort: 'medium', maxOut: 12000, schema: Floor, system: `You settle which rooms ONE floor of a home has, and their printed sizes. Picture 1 is the floor plan. Pictures called "window" are enlarged parts of it, printed darker so that faint fixtures and thin numbers show; two earlier readings did not agree about these places. Study the windows first: what each fixture is, where the walls and doors are, where each measuring line ends. Then give the rooms of the WHOLE floor, with x and y in pixels of picture 1.\n\n${ROOMS}` };
export const SIZES = {
  effort: 'medium', maxOut: 8000,
  system: `You read the printed size of some rooms on a floor plan. Picture 1 is the floor; each window is an enlarged part of it round one room. You get the list of rooms with their place in picture 1. Give one answer for each number in the list.

${ROOMS.slice(ROOMS.indexOf('SIZES.'), ROOMS.indexOf('WASHING SPACES.'))}`,
  schema: z.object({ answers: z.array(z.object({ no: z.number(), ...Size })) }),
};
export const MEASURE = {
  effort: 'medium', maxOut: 10000,
  system: `You work out room areas from a floor plan drawing that prints no sizes. The size of ONE room is given; use it to find the scale: compare that room's inner walls in pixels with its size in metres, across and down. Then, for every other room in the list, find its inner walls in pixels, turn them into metres and give length, width and area in square metres (for a room that is not a rectangle, area is the real floor area). Sizes are inside the walls. If the space is open to another one, take the part that carries its name and set unsure to true.
numbers_visible: true when the picture itself prints a size or area of any room.`,
  schema: z.object({ rooms: z.array(z.object({ no: z.number(), length: num, width: num, area: num, unsure: z.boolean() })), numbers_visible: z.boolean() }),
};

// Fix 1 (26 Dec 2026), the size check. Step W: the AI marks inner walls in pixels, nothing else; the code finds the scale and compares.
const SHAPES = z.enum(['rectangle', 'l_shape', 'niche', 'open']);
const WALL_RULES = `A room's rectangle runs between the INNER faces of its walls: [left, top, right, bottom].
- A wall is a dark band or a pair of parallel lines. Follow the walls; never the furniture, the text, the measuring lines, the floor pattern or the swing of a door. Go across a door or window opening in the line of its wall.
- Cupboards and wardrobes along a wall stand inside the room: go on to the wall behind them. Shower, bath and toilet cubicle belong to their bathroom.
- whole: the room at its widest and deepest, wall to wall, with its niches and legs. main: null for a plain rectangle; otherwise the main part alone.
- shape: "rectangle"; "l_shape" (whole = round both legs, main = the larger leg); "niche" (a bedroom with an open wardrobe niche or its own small entrance passage: main = the part with the bed); "open" (one side has no wall and the space runs on into another place: whole = the entire open space, main = the part that carries this name).`;
export const WALLS = {
  effort: 'medium', maxOut: 9000,
  system: `You mark where rooms stand on a floor plan. Picture 1 is one floor of a home. You get a numbered list of its rooms, each with a point inside it (x to the right, y down, in pixels of picture 1). For each number give the rectangle of that room in pixels of picture 1.

${WALL_RULES}
- unsure: true when a wall cannot be made out or you had to guess an edge.
The numbers printed on the picture play no part here: do not use them, do not think in metres, do not calculate. Judge each edge only by the lines you see. Before you answer check every rectangle: left is smaller than right, top smaller than bottom, the given point lies inside, rooms side by side share one wall and do not lie over each other.`,
  schema: z.object({ rooms: z.array(z.object({ no: z.number(), shape: SHAPES, whole: z.array(z.number()), main: z.array(z.number()).nullable(), unsure: z.boolean() })) }),
};
// Step V: the second look, enlarged, only for rooms whose printed and drawn size are far apart. A question goes out only when this look agrees.
export const FITS = {
  effort: 'medium', maxOut: 9000,
  system: `You check printed room sizes on a floor plan. Picture 1 is one floor of a home; each window is an enlarged part of it round one room. For these rooms a first rough look found that the printed size and the drawn size do not go together. The rough look may be wrong, the copied number may be wrong, or the print itself may be wrong. Find out which, for each number in the list.

1. The print. Copy again, digit by digit, the size printed for this room, from the drawing or its list: length and width in metres, and the square metres; null for what is not printed. size_is_for: "this_room", "open_space" (the size of the entire open space this room is a part of), "other_room", or "cannot_tell".
2. The walls. Mark the room again, now in pixels of its own WINDOW picture.
${WALL_RULES}
3. fits: is the printed size possible for this room? You are told what the drawing gives by the scale of the other rooms on this floor.
"yes": it is possible, also when it holds the room's own niche, cupboards, entrance passage or leg, the entire open space the room is a part of, or when the rough look simply marked the room too small or too large.
"no": it cannot be the size of this room: it is clearly larger or smaller than anything drawn there, or it is only reached by counting in another room, a wall pillar or a passage that is not part of the room.
"cannot_tell": the walls or the print are not clear enough.
why: one short sentence with what you saw.`,
  schema: z.object({ answers: z.array(z.object({ no: z.number(), length: num, width: num, area: num, size_is_for: z.enum(['this_room', 'open_space', 'other_room', 'cannot_tell']), shape: SHAPES, whole: z.array(z.number()), main: z.array(z.number()).nullable(), fits: z.enum(['yes', 'no', 'cannot_tell']), why: z.string() })) }),
};
