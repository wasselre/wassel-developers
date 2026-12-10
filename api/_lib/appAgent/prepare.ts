import type { AgentContext, SearchCriteria } from '../../../src/lib/whatsappAgent/types.js';
import { cityOf, fold, placeKey, unitTypeOf } from './catalog.js';
import { spokenAmounts } from '../salesAgent/guard.js';
import { readRegion } from './regions.js';

/**
 * v2 prepare step (design §3 step 4): read the wishes the customer states in the NEW messages
 * (type, bedrooms, budget, city or district, a named project) with plain code, so the search runs
 * before the model starts and the model does not spend a round on it. A miss costs nothing: the model
 * can still search itself. Only clear wording counts; anything unsure is left out.
 */
const NUMBER_WORDS: Array<[RegExp, number]> = [
    [/غرفه (واحده|وحده)|one bed/, 1], [/غرفتين|two bed/, 2], [/(ثلاث|ثلاثه|تلات|تلاته) غرف|three bed/, 3],
    [/(اربع|اربعه) غرف|four bed/, 4], [/(خمس|خمسه) غرف|five bed/, 5], [/(ست|سته) غرف|six bed/, 6],
    // Real chats (stage 3, 9 Dec): «تلت غرف نوم», as it is said.
    [/(^|\s)(تلت|ثلث) غرف/, 3],
];
// Only words that introduce the customer's own limit. A price they were quoted, or an instalment, is not a budget
// (lab 9 Dec: "560 ألف برضو فوق ميزانيتي، أنا ثابت على 400 ألف" must read 400k).
// Stage 3 on real chats added the spellings and words customers use: «ميزاينه», «لايزيد سعره عن», «حدي», «حول ٣ مليون»,
// «الى ٥ مليون» (only at the start: «تصل إلى 416 ألف» in a forwarded news item is not a budget). Short words count
// only as whole words («حول» is not inside «تحول»).
const BUDGET_CUE = /(ميزانيتي|ميزانيته|ميزانيه|الميزانيه|ميزاينه|ميزاينتي|budget|بحدود|في حدود|حدود|(?:ما|لا) ?يتجاوز(?: \S+)?(?: عن)?|(?:ما|لا) ?يزيد(?: \S+)? عن|اقل من|اقصى شي|اقصى|ثابت على|max|under|up to|within|less than|عندي|معي|i have|(?:ما|لا) ?يتعد[يىا](?: عن)?|حد الشراء|حد السعر|معطيني|(?<![ء-يa-z])(?:حدي|حدنا|حول|حوالي)(?![ء-ي])|^الى(?![ء-ي]))/g;
// After these words a bare 3–4 digit number is in thousands, as customers write it: «معي ٧٠٠» is 700,000, «١٧٠٠» 1.7 million.
const OWN_LIMIT = /^(ميزاني|ميزاين|الميزاني|budget|عندي|معي|حدي|حدنا|حد الشراء|حد السعر|معطيني|i have|ما|لا)/;
// «مليون وثلاث مية» = 1,300,000; «3 مليون ونص» = 3,500,000; «مليون 400» = 1,400,000.
const HUNDRED_UNITS: Record<string, number> = { ثلاث: 3, ثلث: 3, تلات: 3, تلت: 3, اربع: 4, خمس: 5, ست: 6, سبع: 7, ثمان: 8, ثمن: 8, تمان: 8, تمن: 8, تسع: 9 };
const MILLIONS = /^\D{0,12}?(?:(\d+(?:[.,]\d+)?)\s*)?(مليونين|مليون|ملايين|million|m\b)(?:\s*و\s*(نص|نصف|ربع|ميتين|مئتين|(?:(ثلاث|ثلث|تلات|تلت|اربع|خمس|ست|سبع|ثمان|ثمن|تمان|تمن|تسع)\s*)?(?:ميه|مئه|مايه))(?![ء-ي])|\s+(\d{3})(?![\d.,]))?/;

function millionsIn(t: string): number | null {
    const m = t.match(MILLIONS);
    if (!m) return null;
    if (!m[1] && (m[2] === 'ملايين' || m[2] === 'm')) return null;
    const base = m[2] === 'مليونين' ? 2 : m[1] ? Number(m[1].replace(',', '.')) : 1;
    const rest = m[3] === 'نص' || m[3] === 'نصف' ? 500_000 : m[3] === 'ربع' ? 250_000 : m[3] === 'ميتين' || m[3] === 'مئتين' ? 200_000
        : m[3] ? (m[4] ? HUNDRED_UNITS[m[4]]! : 1) * 100_000 : m[5] ? Number(m[5]) * 1000 : 0;
    return Math.round(base * 1_000_000 + rest);
}

function amountIn(t: string): number | null {
    // «مليون و٨» is said for 1.8 million (one digit after «و» is hundreds of thousands), not 1,008,000.
    const tenth = t.match(/^\D{0,12}?(?:(\d+)\s*)?مليون\s*و\s*(\d)(?![\d.,])(?!\s*(?:الف|غرف|غرفه))/);
    if (tenth) return (tenth[1] ? Number(tenth[1]) : 1) * 1_000_000 + Number(tenth[2]) * 100_000;
    const spoken = spokenAmounts(t)[0];
    if (spoken && t.indexOf(spoken.text) < 12) return spoken.value;
    const millions = millionsIn(t);
    if (millions !== null) return millions;
    if (/^\D{0,12}?two million/.test(t)) return 2_000_000;
    let m = t.match(/^\D{0,12}?(\d+(?:[.,]\d+)?)\s*(الف|k\b|thousand)/);
    if (m) { const v = Math.round(Number(m[1]!.replace(",", ".")) * 1000); return v >= 100_000 ? v : null; }
    if (/^\D{0,12}?(مليون|a million|one million)(\s|$)/.test(t)) return 1_000_000;
    m = t.match(/^\D{0,12}?(\d{1,3}(?:,\d{3})+|\d{6,9})/);
    if (m) { const v = Number(m[1]!.replace(/,/g, "")); return v >= 100_000 ? v : null; }
    return null;
}

/** The customer's budget: an amount right after a word that introduces their limit, else null. */
export function readBudget(text: string): number | null {
    // «١،٨٠٠،٠٠٠»: the Arabic comma (and «٬») between thousands, as a plain comma.
    const t = fold(text).replace(/(\d)[،٬](?=\d{3}(?!\d))/g, '$1,');
    for (const cue of t.matchAll(BUDGET_CUE)) {
        const window = t.slice(cue.index! + cue[0].length, cue.index! + cue[0].length + 40).trim();
        // "a million or two?" is a question, not a limit.
        if (/(^|\s)(ولا|او)(\s|$)|\bor\b/.test(window)) continue;
        // "between a million and a million and a half": the limit is the upper end.
        const range = window.match(/^\D{0,12}?(بين|between)\s+(.+?)\s+(و|and)\s*(.+)$/);
        // «ميزانيتي من ٨٠٠ الف الى مليون»: the upper end too.
        const upto = window.match(/^(.+?)\s+(?:الى|to)\s+(.+)$/);
        const top = upto && (amountIn(upto[1]!) ?? thousands(upto[1]!)) !== null ? amountIn(upto[2]!) : null;
        if (top !== null) return top;
        const v = range ? amountIn(range[4]!) ?? amountIn(window) : amountIn(window);
        if (v !== null) return v;
        if (OWN_LIMIT.test(cue[0])) { const k = thousands(window); if (k !== null) return k; }
    }
    // «السعر ١٧٠٠ او اقل», «السعر ٨٠٠٠٠٠ ودون»: an amount followed by "or less".
    const below = t.match(/(\d[\d,.]*\s*(?:مليون|الف)?)\s*(?:او اقل|واقل|فاقل|ودون|فما دون|او تحت|وتحت|or less|and below)(?![ء-ي])/);
    if (below) { const v = amountIn(below[1]!) ?? thousands(below[1]!); if (v !== null) return v; }
    // «ابي فيلا في شمال الرياض بـ 500 ألف»: a wish with a price on it.
    if (/(^|\s)(ابي|ابغى|ابغا|ابا|نبي|نبغى|احتاج|ادور|ابحث|نبحث|looking for|i want|want)(\s|$)/.test(t)) {
        const at = t.match(/(?:^|\s)ب(?:سعر)?\s*(?=\d|مليون)(.{1,30})/);
        if (at) { const v = amountIn(at[1]!); if (v !== null) return v; }
    }
    // A message that is only an amount («٢ مليون», «شقة مليون ريال») answers "what is your budget?". The amount must
    // carry «مليون»/«الف»: a bare 6-digit number is a code the customer pasted, not a budget.
    const rest = t.replace(/[.,،!؟?]/g, ' ').split(/\s+/).filter(w => w && !unitTypeOf(w) && !/^(ريال|ر\.س|sar|تقريبا|حول|حوالي|كاش|بس|فقط|نقد|نقدا)$/.test(w)).join(' ');
    if (/^(?:\d+(?:\.\d+)?\s*)?(?:مليونين|مليون|million|الف)(?:\s*و?\s*\S+)?(?:\s*الف)?$/.test(rest)) return amountIn(rest);
    return null;
}

/** «٧٠٠» or «٥٠٠-٧٥٠» right after the customer's own limit word: thousands (the upper end of a range). Not an area. */
function thousands(window: string): number | null {
    const m = window.match(/^\D{0,12}?(\d{3,4})(?:\s*(?:-|الى|to)\s*(\d{3,4}))?(?![\d.,])(?!\s*(?:م|متر|m|sqm|غرف|غرفه))/);
    if (!m) return null;
    const n = Number(m[2] ?? m[1]);
    return n >= 100 && n <= 9999 ? n * 1000 : null;
}

export function readBedrooms(text: string): number | null {
    const t = fold(text);
    const m = t.match(/(\d{1,2})\s*(غرف|غرفه|نوم|bed|bedroom|bedrooms|br\b)/)
        // «عدد الغرف ٣»: the number after the word. Not a listing's range («غرف النوم: 2 - 3»).
        ?? t.match(/(?:عدد ?الغرف|عدد غرف النوم|غرف النوم|الغرف)\s*:?\s*(\d{1,2})(?![\d.,])(?!\s*(?:م|متر))(?!\s*[-–]\s*\d)/);
    if (m) { const n = Number(m[1]); return n >= 1 && n <= 10 ? n : null; }
    return NUMBER_WORDS.find(([re]) => re.test(t))?.[1] ?? null;
}

export interface PreparedSearch { criteria: SearchCriteria; read_from: string }

/** The criteria the latest customer messages state, or null when they state no unit wish. */
export function prepareSearch(ctx: AgentContext): PreparedSearch | null {
    const msgs = ctx.messages;
    let i = msgs.length;
    while (i > 0 && msgs[i - 1]!.role === 'customer') i--;
    const text = msgs.slice(i).map(m => m.text ?? '').join(' \n ').trim();
    if (!text || text.includes('[MEDIA_UNTRANSCRIBED]')) return null;
    const criteria = readWishes(text, ctx.projects);
    // A budget or size heard in a voice note may be misheard (Stage 6: 86% of long spoken prices right): the model
    // repeats it back and asks first, so code never searches with it.
    if (msgs.slice(i).some(m => m.voice)) { delete criteria.budget_max; delete criteria.area_min; delete criteria.area_max; }
    // A unit wish is needed; a place alone is a catalog question the model answers.
    if (criteria.unit_type === undefined && criteria.bedrooms === undefined && criteria.budget_max === undefined) return null;
    return { criteria, read_from: text.slice(0, 300) };
}

/**
 * Every wish one text states, each field read on its own (no "unit wish needed" gate). prepareSearch
 * builds on it; the stage-3 harness scores each field with it on real messages.
 */
export function readWishes(text: string, projects: AgentContext['projects']): SearchCriteria {
    const criteria: SearchCriteria = {};
    const words = fold(text).split(/[\s,،.!?؟:()]+/).filter(Boolean);
    for (let w = 0; w < words.length && !criteria.unit_type; w++) {
        const word = words[w]!, prev = words[w - 1] ?? '', next = words[w + 1] ?? '';
        // Stage 3 on real chats: «مو تاون», «بدنا ادوار وليس تاون هاوس» say what they do NOT want.
        if (NEGATION.test(prev)) continue;
        // «صور على ارض الواقع» is not land; «بإنتظاركم في مكتب ...» is the sales office, not an office to buy.
        if (/^(ارض|أرض)$/.test(word) && /^الواقع/.test(next)) continue;
        if (/^(مكتب|محل)$/.test(word) && /^(في|ف|من|عند|بمكتب)$/.test(prev)) continue;
        criteria.unit_type = floorUnit(word, prev, next) ?? unitTypeOf(next ? `${word} ${next}` : word) ?? unitTypeOf(word) ?? undefined;
    }
    if (!criteria.unit_type) delete criteria.unit_type;
    const bedrooms = readBedrooms(text);
    if (bedrooms !== null) criteria.bedrooms = bedrooms;
    const budget = readBudget(text);
    if (budget !== null) criteria.budget_max = budget;
    let folded = fold(text);
    const named = projects.filter(p => !!p.name && shortNames(p.name).some(n => n.length >= 3 && wordIn(folded, n)));
    if (named.length === 1) criteria.project_id = named[0]!.id;
    else {
        const city = words.map((w, i) => {
            const c = cityOf(w);
            // «خارج منطقه الرياض» is anywhere but Riyadh; «المدينة: الرياض» is "the city", not Madinah.
            if (!c || words.slice(Math.max(0, i - 2), i).some(x => /^(خارج|برا|بره|غير)$/.test(x))) return null;
            if (c === 'madinah' && /^(ال)?مدينه$/.test(fold(w).replace(/^(ب|في|ف)(?=ال)/, '')) && !/^(ال)?منوره$/.test(words[i + 1] ?? '')) return null;
            return c;
        }).find(Boolean);
        if (city) criteria.city = city;
        // A district is never read from inside a project's name («قمر الحمراء» is not «حي الحمراء»).
        for (const p of projects) if (p.name) folded = folded.split(fold(p.name)).join(' ');
        const district = [...new Set(projects.map(p => p.district).filter((d): d is string => !!d))]
            .find(d => placeKey(d).length >= 3 && districtNamed(folded, d));
        if (district) criteria.district = district;
        // «شمال الرياض», «بالشمال»: a region of the city, searched as its districts (replay C085, 9 Dec).
        const zone = district ? null : readRegion(text);
        if (zone) criteria.zone = zone;
    }
    return criteria;
}

/**
 * A project's name and the short names customers use for it. Catalogue names often carry a suffix: «سديم 52 - النرجس»
 * is written «سديم 52»; «بن غاطي فانتوم (Binghatti Phantom)» is written either way. A short name counts as whole words.
 */
function shortNames(name: string): string[] {
    const full = fold(name);
    const parts = [full, full.split(/\s+[-–|]\s+/)[0]!, full.split(/\s*\(/)[0]!, full.match(/\(([^)]+)\)/)?.[1] ?? ''];
    return [...new Set(parts.map(p => p.trim()).filter(p => p && (p === full || p.length >= 4)))];
}
function wordIn(folded: string, phrase: string): boolean {
    const p = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // «صفا إليت 86» is another project than «صفا إليت». A one-word name that is also a common word («جزيل» in
    // «شكرا جزيلا» is already ruled out above; «مكانة» in «على مكانه» is not) counts only after «مشروع».
    const single = !/\s/.test(phrase) && !/\d/.test(phrase);
    // «وصفا مسكن», «لنخيل فستا»: a one-letter prefix may stick to the name.
    const lead = single ? '(?:^|[^\\p{L}\\p{N}])(?:مشروع|بمشروع)\\s+' : '(?:^|[^\\p{L}\\p{N}])(?:و|ب|ل|ف|وب|لل)?';
    const tail = /\d$/.test(phrase) ? '(?![\\p{L}\\p{N}])' : '(?![\\p{L}\\p{N}])(?!\\s*\\d)';
    return new RegExp(`${lead}${p}${tail}`, 'u').test(folded) || (single && folded.trim() === phrase);
}

const NEGATION =/^(مو|مب|مش|ماابي|مابي|مابغى|ماابغى|ليس|وليس|غير|بدون|لا|not|no)$/;

/**
 * «دور» as the unit type (a whole floor of a house): bare «دور», «دور ارضي», «ابغى دور في حي النرجس». Not «الدور الثالث»
 * (a floor number, with «ال»), «كم دور» (how many floors), «٣ ادوار», or «دور لي» (the verb "look for me").
 */
function floorUnit(word: string, prev: string, next: string): string | null {
    if (!/^(دور|ادوار)$/.test(word)) return null;
    if (/^(كم|وكم|\d+|عدد|اي|من|ثلاث|ثلاثه|تلات|اربع|اربعه|خمس|خمسه)$/.test(prev) || /^(لي|لنا|لك|على|عليها|عليه)$/.test(next)) return null;
    return 'دور';
}

/**
 * A district named as a word. «الريان» is read from «الريان», «بالريان» or «حي ريان», never from a person's name
 * («اخوي ريان»); and a place word followed by a number is a project («صفا 85»), not the district «الصفا».
 */
function districtNamed(folded: string, district: string): boolean {
    const key = placeKey(district).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const article = /^(ال|حي\s)/.test(fold(district)) || /^ال/.test(fold(district).replace(/^حي\s+/, ''));
    const lead = article ? '(?:حي\\s+(?:ال)?|(?:و|ب|ف|ل)?(?:ال|لل))' : '(?:حي\\s+|(?:و|ب|ف|ل)?(?:ال|لل)?)';
    return new RegExp(`(?:^|[^\\u0621-\\u064A])${lead}${key}(?![\\u0621-\\u064A])(?!\\s*\\d)`).test(folded);
}
