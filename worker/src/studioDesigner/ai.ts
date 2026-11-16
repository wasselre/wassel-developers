/**
 * Every model call the designer makes: reading a project picture, finding the
 * building in it, reading one of the company's designs, grouping the designs into
 * types, and drafting a profile's settings. Outputs are structured JSON checked by
 * schema; nothing a model writes is ever run or drawn as markup: it only fills
 * fields the composer reads, and cleanDesignSettings clamps every setting.
 */
import type { JSONSchema, RoleImage } from '../ai/index.js';
import { ask, type JobCtx } from './context.js';

const str = { type: 'string' } as const;
const num = { type: 'number' } as const;
const bool = { type: 'boolean' } as const;
const strArr = { type: 'array', items: str } as const;
export const obj = (properties: Record<string, unknown>): JSONSchema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

type Caller = Pick<JobCtx, 'ai' | 'spend'>;

/* ── a project picture ───────────────────────────────────────────────────── */

export const PICTURE_KINDS = ['exterior', 'facade', 'aerial', 'interior', 'courtyard', 'amenity', 'detail', 'plan', 'map', 'people', 'other'] as const;

export interface PictureRead {
  kind: (typeof PICTURE_KINDS)[number];
  subject: string;
  light: 'day' | 'golden' | 'dusk' | 'night' | 'indoor' | 'unknown';
  has_text: boolean;
  has_logo: boolean;
  is_finished_ad: boolean;
  quality: number;
  building_complete: boolean;
  bright: boolean;
  note: string;
}

const PICTURE_SCHEMA = obj({
  kind: { type: 'string', enum: [...PICTURE_KINDS] },
  subject: str,
  light: { type: 'string', enum: ['day', 'golden', 'dusk', 'night', 'indoor', 'unknown'] },
  has_text: bool, has_logo: bool, is_finished_ad: bool, quality: num, building_complete: bool, bright: bool, note: str,
});

export function readPicture(c: Caller, model: string, image: RoleImage): Promise<PictureRead> {
  return ask<PictureRead>(c, {
    model, operation: 'picture_read', maxTokens: 800, effort: 'low', images: [image], schema: PICTURE_SCHEMA,
    system: 'You classify real-estate project pictures for a designer. Be literal: describe only what is visible. quality is 1 (unusable) to 5 (excellent, sharp, well lit). is_finished_ad = the picture is already a designed post or ad with typography. bright = full daylight, no dark sky.',
    user: 'Classify this picture.',
  });
}

/* ── the building in a picture ───────────────────────────────────────────── */

export interface BuildingSpot { found: boolean; top: number; base: number; left: number; right: number; sky_above?: boolean; cut_top?: boolean }

export function locateBuilding(c: Caller, model: string, image: RoleImage): Promise<BuildingSpot> {
  return ask<BuildingSpot>(c, {
    model, operation: 'building_check', maxTokens: 400, effort: 'low', images: [image],
    schema: obj({ found: bool, top: num, base: num, left: num, right: num, sky_above: bool, cut_top: bool }),
    system: 'You measure a picture of a building. top and base are shares of the image height: 0 is the very top edge, 1 is the very bottom edge. top = the highest point of the main building or group of buildings. base = where the front of the main building meets the ground. left and right are shares of the image width: 0 is the left edge, 1 is the right edge; they are the left-most and right-most points of the same building or group. sky_above = true when open sky (clear or cloudy) fills most of the width between the top of the main building and the top edge of the picture; false when what is above it is more buildings, a city, ground, trees or a ceiling, or when the building reaches the top edge. cut_top = true when the main building runs off the top edge, so its top is not in the picture. Be as exact as you can. found = false when there is no building; then top and left are 0, base and right are 1.',
    user: 'Measure this picture.',
  });
}

/* ── one of the company's designs ────────────────────────────────────────── */

export const READ_KEYS = ['kind', 'text', 'picture', 'light_mood', 'colours', 'type_style', 'graphics', 'picture_origin', 'how_built'] as const;
export type ExampleRead = Record<(typeof READ_KEYS)[number], string>;

const READ_SYSTEM = (company: string) => `You look at one social-media design by ${company}, a real-estate company. An art director wants to understand how it was built, so that someone could build the same kind of design again.

Describe THIS design in your own words. There is no list of categories and no approved vocabulary: do not sort it into styles you know; say what you see, specifically enough that it could be told apart from the company's other designs. Plain English, one to three sentences per answer. What the words say matters less than where they sit and how they look.
- kind: 2 to 6 English words naming what kind of design this is.
- text: where the text sits on the canvas and how much there is: the blocks, which one leads, how much of the canvas they take, how they relate to the picture.
- picture: what the picture is and how it is used: what it shows, from where it is seen, how it is framed or cropped, how much of the canvas it fills, what happens to it behind the text. If there is no picture, say what fills the canvas instead.
- light_mood: the light and the mood.
- colours: the colours that carry the design and where each one is used.
- type_style: the look of the type: its character, weights, sizes and how they contrast.
- graphics: every graphic element that is not the picture or the words, and where it sits, including the logo.
- picture_origin: whether the picture looks like a photograph, a render, AI-made or heavily edited, and what in the image makes you say so.
- how_built: two or three sentences a designer could follow: the layers from back to front and the idea that holds the design together.
Describe only what is there.`;

export function readExample(c: Caller, model: string, company: string, image: RoleImage): Promise<ExampleRead> {
  return ask<ExampleRead>(c, {
    model, operation: 'design_read', maxTokens: 4000, effort: 'low', images: [image], schema: obj(Object.fromEntries(READ_KEYS.map((k) => [k, str]))),
    system: READ_SYSTEM(company), user: 'This design is the image above.',
  });
}

/* ── the types ───────────────────────────────────────────────────────────── */

export interface GroupedType { key: string; name_en: string; name_ar: string; definition_en: string; definition_ar: string; how_to_tell: string; typical_layout: string; use_tag: 'drawable' | 'needs_offer' | 'company_news' | 'other'; designs: string[] }

const GROUP_SYSTEM = (company: string) => `You get descriptions of the designs ${company}, a real-estate company, published, each written by a reader who looked at the design. Find the DESIGN TYPES this company uses.

- There is no list of types and no target number. Find the types these designs actually fall into.
- A design type is a set of designs a designer would build the same way. Split a group when its designs would need different building instructions; merge groups that would not.
- Give each type: key (snake_case), name_en and name_ar (short names, the Arabic one natural Arabic), definition_en and definition_ar (one or two plain sentences each, for a reader who is not a designer), how_to_tell (what marks a design as this type), typical_layout (how a designer builds it), use_tag, designs (every design id in it).
- use_tag: "drawable" when the type is a picture of one of the company's projects with words on it, which could be drawn again from the project's pictures and facts; "needs_offer" when it depends on a discount, deadline or event the facts would not hold; "company_news" when it is about the company itself; "other" for greetings, quotes, collages, plans, maps and anything else.
- Put EVERY design id in exactly one type. A design that fits no type goes in "other".`;

export function groupExamples(c: Caller, model: string, company: string, lines: string[]): Promise<{ types: GroupedType[]; other: string[] }> {
  return ask(c, {
    model, operation: 'design_group', maxTokens: 32000, effort: 'high',
    schema: obj({
      types: { type: 'array', items: obj({ key: str, name_en: str, name_ar: str, definition_en: str, definition_ar: str, how_to_tell: str, typical_layout: str,
        use_tag: { type: 'string', enum: ['drawable', 'needs_offer', 'company_news', 'other'] }, designs: strArr }) },
      other: strArr,
    }),
    system: GROUP_SYSTEM(company), user: `${lines.length} DESIGNS:\n\n${lines.join('\n\n')}`,
  });
}

/* ── drafting a profile ──────────────────────────────────────────────────── */

export const PART_KEYS = ['mood', 'color', 'imagery', 'typography', 'voice', 'composition', 'graphics', 'branding'] as const;

export interface BuildOut {
  drawable: boolean; not_drawable_reason: string; name_ar: string; name_en: string; summary_ar: string; summary_en: string;
  settings_json: string; directions: { part: string; ar: string; en: string }[];
}

// The settings come back as one JSON text, read and checked by cleanDesignSettings: a schema with every setting as
// its own field was refused by the provider ("the compiled grammar is too large", 2026-11-03).
const BUILD_SCHEMA = obj({
  drawable: bool, not_drawable_reason: str,
  name_ar: str, name_en: str, summary_ar: str, summary_en: str,
  settings_json: str,
  directions: { type: 'array', items: obj({ part: str, ar: str, en: str }) },
});

export const BUILD_SYSTEM = (company: string) => `You are the art director of ${company}, a real-estate company. You are shown one DESIGN TYPE the company itself uses: its definition, how it is built, and real examples. Your job: set up a design profile that builds this KIND of design again for the company's projects, from their own pictures and verified facts.

What you control is a set of settings our design builder draws. You learn the STRUCTURE of the type; the company's identity is applied by the builder:
- Fonts are only Amiri (a calligraphic Arabic serif, for an elegant headline) and Tajawal (a clean Arabic sans, bold or regular). Pick the one closest to the examples' headline.
- Colours are roles the company's own colours fill: light, soft (a lighter accent), dark, shade (near-black) and white for words; the shading over the picture is shade, night (blue-grey), dark (the company's dark) or light (a light veil).
- The logo is always the company's own file; you only choose where it sits and how wide it is.
- The words come from the writer and the verified facts; you choose where they sit and how they are drawn.

Settings, all required:
- words.anchor: "top" when the words sit above the building, "bottom" when they sit low on a band. words.at: where the block starts (top) or ends (bottom), as a share of the height of a 4:5 post (0.04 to 0.45 for top). words.at_tall: the same on a 9:16 story (0.15 to 0.3 for top: Meta covers the top 13%). words.align and words.width (share of the width the words may use, 0.4 to 0.9). words.color and words.secondary (smaller lines). words.panel: true only when the examples put the words on a box or panel; panel_color.
- headline.mode: "project_name" when the biggest words are the project's name (with a short selling line under it), "selling_line" when the biggest words are a sentence. headline.font, headline.size in px on a 1080-wide post (60 to 120), headline.max_words for the selling line (2 to 8).
- lines: which small lines appear: project name (when the headline is a selling line), status (ready / off-plan), location, sub (one supporting sentence), benefits (a short line at the bottom).
- price.place: "with_words" (a price line in the main block), "bottom" (at the bottom), "hidden" (the type shows no price). price.size in px (36 to 80).
- details.style: how property details (area, rooms, price, location, features) are drawn: "none" (as sentences or not at all), "row" (a row of icons with values), "grid", "card" (on a light card), "band" (a dark strip), "big" (big numbers with small labels), "pills" (rounded chips). details.pick: which details, in order, from area, bedrooms, bathrooms, price, location, handover, units, payment, feature, distance. details.max (1 to 8). details.features_slide: true when the type's carousels end on a slide listing features with icons.
- decoration: divider ("none", or "rule" a short accent line under the headline), frame (a fine line frame around the design).
- logo.place (top-right, top-center, top-left, bottom-left, bottom-right), logo.width (0.12 to 0.3 of the width).
- footer: cta (a call to action line at the bottom), domain (the company's website address), tall_edge (true when on a story the logo and contact sit at the very bottom, as organic posts do).
- shading: tone, top (0 to 0.95 darkness behind the top words), top_reach (how far down it fades, 0.2 to 0.9), bottom and bottom_reach the same from the bottom edge. Light designs with dark words use the light tone.
- picture: subjects (exterior, facade, aerial, interior, courtyard, amenity, night), light (day, golden, dusk, night), bright (true when the type needs a bright daylight picture), zone_feed and zone_tall: where the building's top and base sit as shares of the height, e.g. [0.45, 0.85] when the building fills the lower half under open sky; an empty list when the type does not place the building. reframe: false. reframe_note: an empty string.
- fixes: words_off_building "stop" when this type never puts words on the building, "warn" when it sometimes does; more_sky true unless the type relies on words over the building; min_building 0.6 unless the building must stay large.

Also write: name_ar and name_en (short names for the profile, the Arabic natural Arabic), summary_ar and summary_en (one sentence each), and directions: eight items, one per part (part is one of mood, color, imagery, typography, voice, composition, graphics, branding), each with one sentence in Arabic and one in English describing how this profile does it.

settings_json: ONE JSON object holding all the settings above, with exactly this shape (the values here are only an example):
{"words":{"anchor":"top","at":0.1,"at_tall":0.2,"align":"center","width":0.84,"color":"light","secondary":"soft","panel":false,"panel_color":"shade"},"headline":{"mode":"selling_line","font":"Amiri","size":84,"max_words":6},"lines":{"project":true,"status":false,"location":true,"sub":true,"benefits":false},"price":{"place":"with_words","size":54},"details":{"style":"row","pick":["area","bedrooms","location","feature"],"max":4,"features_slide":false},"decoration":{"divider":"none","frame":false},"logo":{"place":"top-center","width":0.2},"footer":{"cta":true,"domain":true,"tall_edge":false},"shading":{"tone":"shade","top":0.6,"top_reach":0.55,"bottom":0.85,"bottom_reach":0.35},"picture":{"subjects":["exterior","facade"],"light":["day","golden"],"bright":false,"zone_feed":[0.45,0.85],"zone_tall":[],"reframe":false,"reframe_note":""},"fixes":{"words_off_building":"warn","more_sky":true,"min_building":0.6}}
Write every value exactly as listed above, with the same spelling. Only JSON in settings_json, no other text.

drawable: false when this type cannot be built by these settings at all (for example a floor plan, a map, a collage of many pictures, a video cover, a design made only of text with no picture of a building that the project's pictures could replace); say why in not_drawable_reason. Otherwise true and an empty reason.`;

export function draftProfile(c: Caller, model: string, company: string, user: string, images: RoleImage[]): Promise<BuildOut> {
  return ask<BuildOut>(c, { model, operation: 'design_build', maxTokens: 8000, effort: 'high', images, schema: BUILD_SCHEMA, system: BUILD_SYSTEM(company), user });
}

/** The settings the AI wrote as JSON text, or null when they cannot be read. */
export function readSettingsJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  for (const candidate of [t, t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)]) {
    try {
      const v = JSON.parse(candidate) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch (e) {
      // Not JSON as written; the next candidate trims anything around the object.
      void e;
    }
  }
  return null;
}
