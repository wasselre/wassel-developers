/**
 * Splits a floor plate's measured rooms between the units it names.
 *
 * A unit is the rooms you can walk between without leaving it: from the room
 * its number is printed in, through open passages and doors, never into the
 * building's common space (corridors, stairs, lifts, lobbies). Units meet only
 * through common space, so where two units would meet, the room between them is
 * common space whatever it is called. A drawn door seals its opening (the room
 * finder needs that), leaving a pocket between its leaf and its swing, so rooms
 * are linked across a door's lines and that pocket, never across a wall.
 */
import type { Box } from '../types.ts';
import type { FloorRooms, Room } from './rooms.ts';
import { isVoidLabel, TOILET_WORDS } from './rooms.ts';

/** Words that name a building's shared space, never a unit's room. */
const COMMON_WORDS: ReadonlySet<string> = new Set([
  'CORRIDOR', 'CORR', 'LOBBY', 'STAIR', 'STAIRS', 'LIFT', 'ELEV', 'ELEVATOR', 'MECH', 'MECHANICAL', 'ELEC', 'ELECTRICAL',
  'TRASH', 'JANITOR', 'BIKE', 'MAIL', 'PARKING', 'GARAGE', 'VESTIBULE', 'AIRWELL',
]);
/** Spaces outside the home's walls: a unit's own, but not its floor area. */
const OUTSIDE_WORDS: ReadonlySet<string> = new Set(['ROOF', 'DECK', 'TERRACE', 'BALCONY', 'BALC', 'PATIO', 'PORCH', 'GARDEN', 'OUTDOOR']);
/** A door is this wide at most: across more than that, through a door's lines and the pocket its
 *  swing leaves, is not one door. */
const DOOR_ACROSS_M = 1.25;
/** Many drawings run the wall's two faces straight across a doorway (a threshold), which the room
 *  finder reads as wall. A walk may cross that much wall, but only where it crosses a door's own line. */
const DOORWAY_WALL_M = 0.4;
/** Where doors and windows share a pen, a door shows as its swing: this much line and pocket at least. */
const MIN_SWING_M = 0.12;
/** Rooms of a home: if one of these had to become common space, the split around it is in doubt. */
const HOME_WORDS: ReadonlySet<string> = new Set([
  'KITCHEN', 'BEDROOM', 'BED', 'MASTER', 'BATH', 'BATHROOM', 'TOILET', 'TOI', 'W.C', 'WC', 'LIVING', 'DINING', 'MAJLIS', 'DRESS', 'LAUNDRY', 'MAID', 'MAIDS', 'W.I.C', 'WIC',
]);
/** The most floor a room of these kinds has: a "BATH" of 60 m² is open ground the walls let in,
 *  so the unit around it is in doubt. A room that also names a living space has no limit. */
const ROOM_MAX_M2: Readonly<Record<string, number>> = {
  BATH: 15, BATHROOM: 15, TOILET: 15, TOI: 15, 'W.C': 15, WC: 15, 'P.R': 15, POWDER: 15, WASH: 15,
  CL: 15, CLO: 15, CLOSET: 15, 'W.I.C': 15, WIC: 15, PANTRY: 15, DRESS: 20, LAUNDRY: 20, LAUN: 20, UTILITY: 20, UTIL: 20,
  BEDROOM: 60, BED: 60, MASTER: 60, KITCHEN: 60, MAID: 30, MAIDS: 30, DRIVER: 30,
};
const OPEN_WORDS: ReadonlySet<string> = new Set(['LIVING', 'HALL', 'DINING', 'MAJLIS', 'FAMILY', 'GREAT', 'DEN', 'STUDY', 'OFFICE', 'SEATING', 'NOOK', 'FOYER', 'ENTRY', 'ENTRANCE']);
/** Two rooms open into each other along at least this much of a boundary. */
const MIN_OPENING_M = 0.3;
/** Unreached pockets smaller than this are a door's swing or a shaft, and may be crossed. */
const POCKET_M2 = 3;
/** A unit with less floor inside its walls than this was not found (its rooms open onto the street, or
 *  only a roof was reached): nothing measured of it is used. */
const MIN_UNIT_M2 = 8;
/** Each round a meeting of two units turns a room into common space; a plate has fewer rooms than this. */
const MAX_ROUNDS = 60;

export interface UnitRooms {
  /** Index of the label in the list given. */
  index: number;
  /** False when a home room beside the unit had to be made common space (two units seemed to share
   *  it) or one of its rooms is too big for its label (a 60 m² "BATH" is open ground): where this
   *  unit ends is in doubt and nothing measured of it is to be used. */
  trusted: boolean;
  rooms: Room[];
  /** Indoor floor area: the rooms inside the home's walls. */
  areaM2: number;
  /** Roofs, decks, terraces and balconies the unit opens onto. */
  outsideM2: number;
  bedrooms: number;
  toilets: number;
  /** Every room word in the unit, for the evidence panel. */
  words: string[];
  /** A stair inside the unit goes up or down ("UP", "DN"): it is a duplex or a villa whose other
   *  storey is drawn on another sheet, so its rooms here are only part of it. */
  continues: boolean;
}

export interface PlateSplit {
  units: UnitRooms[];
  /** Rooms left as common space: labelled so, or standing between two units. */
  common: Room[];
}

const key = (a: number, b: number): number => (a < b ? a * 2_097_152 + b : b * 2_097_152 + a);

/** Which rooms open into which, with the length of the opening in grid pixels. */
export function roomOpenings(found: FloorRooms, metersPerPoint: number): Map<number, Map<number, number>> {
  const { width, height } = found.bounds;
  const solid = found.walls.data;
  const bound = found.bounds.data;
  // A door's line: the door layer's, where the drawing has one; else any line that closes a room but
  // is no wall (doors and windows share a pen on such exports).
  const door = found.doors?.data ?? null;
  const isDoor = (p: number): boolean => (door ? door[p] === 1 : bound[p] === 1 && !solid[p]);
  const regions = found.regions;
  const kept = new Set(found.rooms.map((room) => room.id));
  const metersPerPixel = metersPerPoint / found.bounds.scale;
  // Regions too small to be rooms (a door's swing, a duct) can be crossed; large ones (the outdoors) cannot.
  const sizes = new Map<number, number>();
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i]!;
    if (r && !kept.has(r)) sizes.set(r, (sizes.get(r) ?? 0) + 1);
  }
  const pocketPixels = POCKET_M2 / (metersPerPixel * metersPerPixel);
  const crossable = (p: number): boolean => {
    if (solid[p]) return false;
    const r = regions[p]!;
    return !r || (!kept.has(r) && (sizes.get(r) ?? 0) < pocketPixels);
  };
  const maxSteps = Math.max(2, Math.ceil(DOOR_ACROSS_M / metersPerPixel));
  const maxWall = Math.ceil(DOORWAY_WALL_M / metersPerPixel);
  const minSwing = door ? 0 : Math.ceil(MIN_SWING_M / metersPerPixel);
  const counts = new Map<number, number>();
  const add = (a: number, b: number): void => {
    const k = key(a, b);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const a = regions[i]!;
      if (!a || !kept.has(a)) continue;
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const b = regions[ny * width + nx]!;
        if (b === a) continue;
        if (b && kept.has(b)) {
          // Rooms that touch share an open passage (counted once, from the lower id).
          if (a < b) add(a, b);
          continue;
        }
        // Across a door: its lines, the pocket its swing leaves, and at most a wall's thickness of
        // threshold; a plain wall, with no door beside it, is never crossed.
        let wall = 0;
        let doorLine = 0;
        let swing = 0;
        for (let k = 1; k <= maxSteps; k++) {
          const px = x + dx * k;
          const py = y + dy * k;
          if (px < 0 || py < 0 || px >= width || py >= height) break;
          const p = py * width + px;
          const c = regions[p]!;
          if (c && kept.has(c)) {
            // Counted from both sides of the door. A sealed shaft or closet between two walls, or a
            // window in a wall, is no door: the walk must cross a door's own line.
            if (c !== a && doorLine > 0 && swing >= minSwing) add(a, c);
            break;
          }
          if (isDoor(p)) doorLine++;
          if (solid[p]) {
            if (++wall > maxWall) break;
            continue;
          }
          if (!crossable(p)) break;
          swing++;
        }
      }
    }
  }
  const minPixels = MIN_OPENING_M / metersPerPixel;
  const out = new Map<number, Map<number, number>>();
  for (const [k, n] of counts) {
    if (n < minPixels) continue;
    const a = Math.floor(k / 2_097_152);
    const b = k % 2_097_152;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const list = out.get(from) ?? new Map<number, number>();
      list.set(to, n);
      out.set(from, list);
    }
  }
  return out;
}

/** The room a point lies in, searching a little around it: a label can sit on a wall line. */
export function roomAt(found: FloorRooms, x: number, y: number): number {
  const { width, height, scale } = found.bounds;
  const kept = new Set(found.rooms.map((room) => room.id));
  const px = Math.floor(x * scale);
  const py = Math.floor(y * scale);
  const at = (cx: number, cy: number): number => {
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return 0;
    const r = found.regions[cy * width + cx]!;
    return kept.has(r) ? r : 0;
  };
  let region = at(px, py);
  for (let r = 2; !region && r < 24; r += 2) region = at(px, py + r) || at(px, py - r) || at(px + r, py) || at(px - r, py);
  return region;
}

const wordsOf = (room: Room): string[] => (room.label ? room.label.split(' ') : []);
const isCommon = (room: Room): boolean => wordsOf(room).some((word) => COMMON_WORDS.has(word));
const isOutside = (room: Room): boolean => wordsOf(room).some((word) => OUTSIDE_WORDS.has(word));
/** A room larger than its label allows: its walls leaked into open ground or a neighbour. */
const isOversized = (room: Room): boolean => {
  const words = wordsOf(room);
  if (words.some((word) => OPEN_WORDS.has(word) || OUTSIDE_WORDS.has(word))) return false;
  const limits = words.map((word) => ROOM_MAX_M2[word]).filter((limit): limit is number => limit !== undefined);
  return limits.length > 0 && room.areaM2 > Math.max(...limits);
};

interface Grown {
  owner: Map<number, number>;
  depth: Map<number, number>;
  /** Rooms where two units met this round: they are common space. */
  meetings: Set<number>;
}

/** Grows every unit from its seed one step at a time, together. */
function grow(seeds: ReadonlyMap<number, number>, openings: Map<number, Map<number, number>>, common: ReadonlySet<number>): Grown {
  const owner = new Map<number, number>();
  const depth = new Map<number, number>();
  const meetings = new Set<number>();
  let frontier: Array<[number, number]> = [];
  for (const [room, unit] of seeds) {
    owner.set(room, unit);
    depth.set(room, 0);
    frontier.push([room, unit]);
  }
  for (let step = 1; frontier.length; step++) {
    const reached = new Map<number, Set<number>>();
    for (const [room, unit] of frontier) {
      for (const next of openings.get(room)?.keys() ?? []) {
        if (common.has(next)) continue;
        const holder = owner.get(next);
        if (holder !== undefined) {
          if (holder !== unit) {
            // Two units meet: the room further from its own unit's number is the shared ground.
            const dNext = depth.get(next)!;
            const dRoom = depth.get(room)!;
            if (dNext >= dRoom && dNext > 0) meetings.add(next);
            if (dRoom >= dNext && dRoom > 0) meetings.add(room);
          }
          continue;
        }
        const set = reached.get(next) ?? new Set<number>();
        set.add(unit);
        reached.set(next, set);
      }
    }
    frontier = [];
    for (const [room, units] of reached) {
      if (units.size > 1) {
        meetings.add(room);
        continue;
      }
      const unit = [...units][0]!;
      owner.set(room, unit);
      depth.set(room, step);
      frontier.push([room, unit]);
    }
  }
  return { owner, depth, meetings };
}

/**
 * Gives each labelled unit the rooms reachable from the room its label sits in.
 * Units grow together; wherever two meet, the room between them becomes common
 * space and the growing starts again, until no two units touch.
 */
/** "UP", "DN", "صعود": the arrow note of a stair. */
export const STAIR_MARK = /^(?:UP|DN|DOWN|UPSTAIRS|DOWNSTAIRS|صعود|نزول|طلوع)$/;

/** `stairMarks`: where the sheet prints a stair's "UP" or "DN", in page points. */
export function splitPlate(found: FloorRooms, labels: ReadonlyArray<{ box: Box }>, metersPerPoint: number, stairMarks: readonly Box[] = []): PlateSplit {
  const byId = new Map(found.rooms.map((room) => [room.id, room]));
  const openings = roomOpenings(found, metersPerPoint);
  const common = new Set<number>();
  for (const room of found.rooms) if (isCommon(room)) common.add(room.id);
  /** Rooms made common because two units met there. */
  const met = new Set<number>();
  // Seeds: the room each label sits in. Two labels in one room (printed in a corridor) seed nothing.
  const seedOf = labels.map((label) => roomAt(found, (label.box.x0 + label.box.x1) / 2, (label.box.y0 + label.box.y1) / 2));
  const labelsIn = new Map<number, number[]>();
  seedOf.forEach((room, index) => {
    if (room) labelsIn.set(room, [...(labelsIn.get(room) ?? []), index]);
  });
  for (const [room, indexes] of labelsIn) if (indexes.length > 1) common.add(room);
  let grown: Grown = { owner: new Map(), depth: new Map(), meetings: new Set() };
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const seeds = new Map<number, number>();
    for (const [room, indexes] of labelsIn) if (!common.has(room) && indexes.length === 1) seeds.set(room, indexes[0]!);
    grown = grow(seeds, openings, common);
    if (!grown.meetings.size) break;
    for (const room of grown.meetings) {
      common.add(room);
      met.add(room);
    }
  }
  const units: UnitRooms[] = [];
  labels.forEach((_, index) => {
    const seed = seedOf[index];
    if (!seed || common.has(seed) || grown.owner.get(seed) !== index) return;
    const rooms = [...grown.owner].filter(([room, unit]) => unit === index && !common.has(room)).map(([room]) => byId.get(room)!);
    // A void over a lower floor ("OPEN TO BELOW") is neither the unit's floor nor its outside.
    const inside = rooms.filter((room) => !isOutside(room) && !isVoidLabel(room.label));
    // A home room that two units met in, opening off this unit: this unit may have lost it. A room
    // too big for its label: the unit took in open ground or a neighbour's rooms through it.
    const doubtful = rooms.some((room) => isOversized(room) || [...(openings.get(room.id)?.keys() ?? [])].some((next) => met.has(next) && wordsOf(byId.get(next)!).some((w) => HOME_WORDS.has(w))));
    const indoor = inside.reduce((sum, room) => sum + room.areaM2, 0);
    const own = new Set(rooms.map((room) => room.id));
    const continues = stairMarks.some((mark) => own.has(roomAt(found, (mark.x0 + mark.x1) / 2, (mark.y0 + mark.y1) / 2)));
    units.push({
      index,
      trusted: !doubtful && indoor >= MIN_UNIT_M2,
      rooms,
      areaM2: inside.reduce((sum, room) => sum + room.areaM2, 0),
      outsideM2: rooms.filter(isOutside).reduce((sum, room) => sum + room.areaM2, 0),
      bedrooms: rooms.filter((room) => wordsOf(room).some((w) => w === 'BEDROOM' || w === 'BED')).length,
      toilets: rooms.filter((room) => wordsOf(room).some((w) => TOILET_WORDS.has(w))).length,
      words: rooms.flatMap(wordsOf),
      continues,
    });
  });
  return { units, common: [...common].map((id) => byId.get(id)).filter((room): room is Room => !!room) };
}
