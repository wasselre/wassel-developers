/**
 * Reading other companies' brochures from the company's brochure library (plan AI-24, ported from the source
 * system through scripts/product/neutralize.mjs). Learn a good way to write and structure brochures and how to
 * design them, as two separate reads, with two warnings:
 *
 *   1. "there might be text in brochure which is not a text": a PDF's text layer cannot be trusted. Many pages
 *      have no text layer at all while their designs carry words (outlined or baked into pictures), Arabic is often
 *      stored as presentation forms, and lam-alef words come out with their letters swapped ("مالبس" for "ملابس", "الخرب" for "الخبر"). So the words are read off
 *      the page PICTURE; the layer is given only as a hint for numbers and English spelling, never as the truth.
 *   2. "a big important part of the brochure is pictures": every picture on a page is described: what it shows,
 *      whether it is a photograph, a render or AI-made, how it is framed, how much of the page it takes, and what
 *      sits on it.
 *
 * Nothing here gives the reader a vocabulary of styles: it describes in its own words and the grouping finds the
 * kinds itself.
 */

const str = { type: 'string' } as const;
const num = { type: 'number' } as const;
const bool = { type: 'boolean' } as const;
const strArr = { type: 'array', items: str } as const;
type Schema = Record<string, unknown>;
const obj = (properties: Record<string, unknown>): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

/* ── one page ───────────────────────────────────────────────────────────── */

export const PAGE_SYSTEM = `You read one page of a Saudi real-estate project brochure (a PDF page shown as a picture). Two people will use what you write: a copywriter who wants to learn how brochures are WRITTEN and structured, and an art director who wants to learn how they are DESIGNED, including how their pictures are chosen and used.

THE WORDS. Read every word that is visible on the page picture, exactly as printed, in reading order, Arabic and English alike. Words drawn into a picture, a logo lock-up or a graphic count too. Under the picture you are given the text the PDF file itself stores for this page: it is often WRONG (Arabic letters out of order, letters missing, stretched words, whole lines absent). Use it only to confirm digits and English spelling you can see; never copy a word from it that you cannot see on the page.
- blocks: every block of words, in reading order. kind is one of headline, subheadline, body, list, label, number, caption, table, contact, legal, logo_text. text is the exact words (keep the line's own language; join wrapped lines with a space; a list or a table as one line per item, items separated by " | "). size: large, medium or small relative to the page. where: two to five English words for where it sits (e.g. "top right over sky").
- layer_check: compare what you read with the stored text: "matches" (the stored text has the same words), "garbled" (the same words but letters or order broken), "partial" (some visible words are missing from it), "missing" (it has almost none of the visible words), or "no_words" when the page shows no words.

THE PAGE'S JOB. role: two to five English words in your own words for what this page does in the brochure (no list is given; describe it, e.g. "unit type floor plan", "developer introduction"). message: one sentence on what the page tells the buyer.

THE DESIGN, in plain English, one to three sentences each:
- layout: how the page is divided: where the pictures sit, where the words sit, columns or grid, margins, how much of the page is picture and how much is empty space.
- type_style: the look of the type: serif or sans, weights, sizes, contrast between headline and body, any letter-spacing or stretched letters.
- colours: the colours that carry the page and where each is used.
- graphics: every element that is neither a picture nor words (lines, shapes, frames, icons, patterns, page numbers) and where it sits, including logos.
- how_built: two or three sentences a designer could follow to build this page again: the layers from back to front.

THE PICTURES. pictures: every picture on the page (photographs, renders, maps, plans, illustrations; not icons or logos, which go in graphics). For each:
- shows: what it shows, specifically (e.g. "front facade of a three-storey villa row at dusk", "living room with a double-height window").
- subject: one of exterior, facade, aerial, interior, amenity, lifestyle, people, landmark, map, masterplan, floor_plan, detail, material, texture, other.
- origin: photo, render, ai_made, illustration, diagram, or unclear; why: what in the picture makes you say so.
- framing: how it is placed (full page bleed, half page, inset with margin, strip, circle, cut-out, collage tile...) and cropped.
- share: the share of the page it covers, 0 to 1.
- words_on_it: true when words or graphics sit on top of the picture.
- treatment: what was done to it (dark gradient for the words, colour tint, blur, duotone, shadow, frame, none).
If the page has no picture, an empty list.

Describe only what is there.`;

export const PAGE_SCHEMA = obj({
  role: str,
  message: str,
  blocks: { type: 'array', items: obj({ kind: str, text: str, size: str, where: str }) },
  layer_check: str,
  layout: str,
  type_style: str,
  colours: str,
  graphics: str,
  how_built: str,
  pictures: { type: 'array', items: obj({ shows: str, subject: str, origin: str, why: str, framing: str, share: num, words_on_it: bool, treatment: str }) },
});

export interface PageBlock { kind: string; text: string; size: string; where: string }
export interface PagePicture { shows: string; subject: string; origin: string; why: string; framing: string; share: number; words_on_it: boolean; treatment: string }
export interface PageRead {
  role: string; message: string; blocks: PageBlock[]; layer_check: string;
  layout: string; type_style: string; colours: string; graphics: string; how_built: string; pictures: PagePicture[];
}

/** The stored text, cleaned only of the noise that is never meaningful: stretch strokes and runs of blank lines. */
export function cleanLayer(raw: string): string {
  return raw.normalize('NFKC').replace(/ـ+/g, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim().slice(0, 5000);
}

export function pageUser(no: number, of: number, layer: string): string {
  const stored = layer ? cleanLayer(layer) : '';
  return [
    `This is page ${no} of ${of} of the brochure (the picture above).`,
    stored ? `The text the PDF stores for this page (often wrong, a hint only):\n<<<\n${stored}\n>>>` : 'The PDF stores no text for this page.',
  ].join('\n\n');
}

/** Words read off the page, in order, as one text (what the writing digest and the comparison use). */
export function pageWords(r: Pick<PageRead, 'blocks'>): string {
  return r.blocks.map((b) => b.text.trim()).filter(Boolean).join('\n');
}

/* ── one brochure, from its pages ─────────────────────────────────────── */

export const DIGEST_SYSTEM = `You get the page-by-page reading of ONE Saudi real-estate project brochure: for each page, its job, every block of words in order, and how it is designed and pictured. Write what a copywriter and an art director need to learn from it. Plain English unless asked for Arabic; specific to THIS brochure, no generic advice.

WRITING:
- sections: the brochure's parts in order, as a copywriter would plan them. A part may span several pages. For each: name (two to five English words, your own), pages (the page numbers), purpose (one sentence), what_it_says (what kind of content it carries, e.g. "developer's story and track record in numbers"), how_written (how the words are written: headline style, sentence length, lists, numbers, tone), words (roughly how many words it uses: few, some, many).
- voice: the brochure's voice in two or three sentences (formal or warm, Saudi dialect or classical, first person, how it addresses the buyer).
- headlines: how its headlines work, with up to four real headlines quoted exactly as printed.
- facts: how facts are written: areas, prices, rooms, distances, finishes, payment, warranties; numbers as digits or words, units, tables or icons.
- languages: Arabic only, English only, both side by side, or both on alternate pages; how the two relate.
- kind: two to six English words naming what kind of brochure this is, in your own words.

DESIGN:
- system: the visual system that repeats across pages (grid, margins, type, colours, page numbers, recurring graphics) in three or four sentences.
- page_flow: how the page types follow one another, as one line (e.g. "full-bleed cover → developer page → location map → ...").
- pictures: how the brochure uses pictures overall: how many per page, photographs or renders or AI-made, which subjects lead, how they are framed, how words meet them.
- strengths: up to four things this brochure does well that are worth copying.
- weaknesses: up to three things it does badly.`;

export const DIGEST_SCHEMA = obj({
  kind: str,
  sections: { type: 'array', items: obj({ name: str, pages: { type: 'array', items: { type: 'integer' } }, purpose: str, what_it_says: str, how_written: str, words: str }) },
  voice: str,
  headlines: str,
  facts: str,
  languages: str,
  system: str,
  page_flow: str,
  pictures: str,
  strengths: strArr,
  weaknesses: strArr,
});

export interface BrochureDigest {
  kind: string;
  sections: { name: string; pages: number[]; purpose: string; what_it_says: string; how_written: string; words: string }[];
  voice: string; headlines: string; facts: string; languages: string;
  system: string; page_flow: string; pictures: string; strengths: string[]; weaknesses: string[];
}

/** A page reading as compact lines for the digest. */
export function pageLines(no: number, r: PageRead): string {
  const pics = r.pictures.map((p) => `${p.subject}/${p.origin} ${Math.round(p.share * 100)}% ${p.framing}: ${p.shows}${p.words_on_it ? ' (words on it)' : ''}`);
  return [
    `PAGE ${no}: ${r.role}. ${r.message}`,
    ...r.blocks.map((b) => `  [${b.kind}, ${b.size}, ${b.where}] ${b.text}`),
    `  layout: ${r.layout}`,
    `  type: ${r.type_style} | colours: ${r.colours}`,
    pics.length ? `  pictures: ${pics.join(' ; ')}` : '  pictures: none',
  ].join('\n');
}

/* ── the kinds, across brochures ────────────────────────────────────────── */

export const WRITING_TYPES_SYSTEM = `You get how several Saudi real-estate project brochures are WRITTEN: for each, its parts in order, its voice, its headlines and how it writes facts. Find the WRITING TYPES among them: brochures a copywriter would plan and write the same way.

- There is no list of types and no target number; find the ones these brochures fall into. One type may hold one brochure if it truly stands alone.
- For each type: key (snake_case), name_en and name_ar (short; the Arabic natural Arabic), definition_en and definition_ar (one or two plain sentences for a reader who is not a writer), brochures (the brochure ids in it), and the plan a writer would follow:
  - sections: the parts in order. For each: key (snake_case), name_en, name_ar, purpose (one sentence), content (what it must carry, naming the project facts it needs), style (how it is written), words (a typical number of words for the part, as an integer), required (true when every brochure of the type has it).
  - voice: two or three sentences.
  - headline_rule: how headlines are written, one or two sentences.
  - facts_rule: how numbers and facts are written, one or two sentences.
  - languages: "ar", "en" or "ar_en" (both).
  - examples: up to six real headlines or lines quoted exactly from these brochures, the best ones.
- Put every brochure id in exactly one type.`;

export const WRITING_TYPES_SCHEMA = obj({
  types: {
    type: 'array',
    items: obj({
      key: str, name_en: str, name_ar: str, definition_en: str, definition_ar: str, brochures: strArr,
      sections: { type: 'array', items: obj({ key: str, name_en: str, name_ar: str, purpose: str, content: str, style: str, words: { type: 'integer' }, required: bool }) },
      voice: str, headline_rule: str, facts_rule: str, languages: str, examples: strArr,
    }),
  },
});

export interface WritingSection { key: string; name_en: string; name_ar: string; purpose: string; content: string; style: string; words: number; required: boolean }
export interface WritingType {
  key: string; name_en: string; name_ar: string; definition_en: string; definition_ar: string; brochures: string[];
  sections: WritingSection[]; voice: string; headline_rule: string; facts_rule: string; languages: string; examples: string[];
}

export const PAGE_TYPES_SYSTEM = `You get descriptions of pages from Saudi real-estate project brochures, each written by a reader who looked at the page: its job, its layout, its type, its colours, its graphics and every picture on it. Find the PAGE DESIGN TYPES: pages a designer would build the same way.

- There is no list of types and no target number; find the ones these pages fall into. A type is defined by how the page is BUILT (where pictures and words sit, what kind of picture it needs), not by its topic alone: two pages on the same topic built differently are two types, and a type may serve several topics.
- For each type: key (snake_case), name_en and name_ar (short; Arabic natural), definition_en and definition_ar (one or two plain sentences for a reader who is not a designer), pages (every page ref in it), and how to build it:
  - build: two to four sentences a designer follows, layers from back to front.
  - picture_needs: what picture or pictures it needs (subject, light, framing) or "none".
  - words: what words it carries and where (headline, body, list, numbers, table).
  - uses: the brochure parts it usually serves (e.g. cover, location, unit types).
- Put every page ref in exactly one type; a page that fits none goes in "other".`;

export const PAGE_TYPES_SCHEMA = obj({
  types: {
    type: 'array',
    items: obj({ key: str, name_en: str, name_ar: str, definition_en: str, definition_ar: str, pages: strArr, build: str, picture_needs: str, words: str, uses: strArr }),
  },
  other: strArr,
});

export interface PageType {
  key: string; name_en: string; name_ar: string; definition_en: string; definition_ar: string; pages: string[];
  build: string; picture_needs: string; words: string; uses: string[];
}

/** A page reading as the few lines the page-type grouping needs (no transcription: it is about how pages are built). */
export function pageTypeLine(ref: string, r: PageRead, orientation: string | null): string {
  const pics = r.pictures.map((p) => `${p.subject}/${p.origin}/${Math.round(p.share * 100)}%/${p.framing}${p.words_on_it ? '/words on it' : ''}`).join('; ');
  const words = r.blocks.map((b) => `${b.kind}:${b.size}`).join(',');
  return `${ref} | ${orientation ?? '?'} | ${r.role}\n layout: ${r.layout}\n words: ${words || 'none'}\n pictures: ${pics || 'none'}\n graphics: ${r.graphics}`;
}
