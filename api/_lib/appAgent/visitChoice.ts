/**
 * Did the customer choose this visit time? (11 Dec 2026, live test on the Wassel line.)
 *
 * After visit_times offered Sunday, Monday and Tuesday at 5 pm, the customer answered «نعم» and the
 * model booked Tuesday on its own. book_visit already required the customer's own words; it did
 * not require those words to pick the time. Now a visit request needs one of:
 *   1. the customer's words name the day of `at`: its weekday, today / tomorrow / the day after,
 *      or its day of the month with the month or «يوم»;
 *   2. a plain yes to the assistant's last message, when that message proposed exactly one day
 *      and it is the day of `at`.
 * An hour the customer names must be the hour of `at`. Pure: no clock, no database.
 */

const WEEKDAYS: ReadonlyArray<{ ar: string; en: string }> = [
    { ar: 'احد', en: 'sunday|sun' },
    { ar: 'اثنين|اتنين', en: 'monday|mon' },
    { ar: 'ثلاثاء|ثلاثا|ثلوث', en: 'tuesday|tues|tue' },
    { ar: 'اربعاء|اربعا', en: 'wednesday|wed' },
    { ar: 'خميس', en: 'thursday|thurs|thu' },
    { ar: 'جمعه', en: 'friday|fri' },
    { ar: 'سبت', en: 'saturday|sat' },
];
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر|دسمبر'];
const MONTHS_EN = ['january|jan', 'february|feb', 'march|mar', 'april|apr', 'may', 'june|jun', 'july|jul', 'august|aug', 'september|sept|sep', 'october|oct', 'november|nov', 'december|dec'];
const YES = /(?:^|[^\p{L}])(نعم|ايوه|ايوا|ايه|اي|اوكي|اوك|تمام|طيب|مناسب|يناسبني|ماشي|اكيد|يس|ok|okay|yes|yeah|yep|sure|fine)(?:[^\p{L}]|$)/u;
const B = '(?:^|[^\\p{L}])';
const E = '(?:[^\\p{L}]|$)';

/** Arabic folded for matching: no diacritics or tatweel, one alef, ta marbuta as ha, Latin lower case, Western digits. */
export function foldVisitText(s: string): string {
    return s
        .replace(/[ً-ْٰـ]/g, '')
        .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
        .toLowerCase();
}

const weekdayRe = (i: number) => { const w = WEEKDAYS[i % 7]!; return new RegExp(`${B}(?:ال|يوم ?(?:ال)?)?(?:${w.ar})${E}|\\b(?:${w.en})\\b`, 'u'); };

interface Local { y: number; m: number; d: number; dow: number; hour: number }
function local(iso: string, offsetMinutes: number): Local {
    const t = new Date(Date.parse(iso) + offsetMinutes * 60_000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay(), hour: t.getUTCHours() };
}
const dayNumber = (l: Local) => Date.UTC(l.y, l.m - 1, l.d) / 86_400_000;

/** The weekdays a text names (0 = Sunday). */
function weekdaysNamed(text: string): number[] {
    return WEEKDAYS.map((_, i) => i).filter(i => weekdayRe(i).test(text));
}

/** Does the (folded) text name the local day of `at`? */
function namesDay(text: string, at: Local, now: Local, byWeekday = true): boolean {
    if (byWeekday && weekdayRe(at.dow).test(text)) return true;
    const ahead = dayNumber(at) - dayNumber(now);
    if (ahead === 2 && /بعد (?:بكره|بكرا|غد|غدا|الغد)|day after tomorrow/u.test(text)) return true;
    if (ahead === 1 && new RegExp(`${B}(?:بكره|بكرا|غدا|الغد|باكر)${E}|\\btomorrow\\b`, 'u').test(text) && !/بعد (?:بكره|بكرا|غد|غدا|الغد)|day after tomorrow/u.test(text)) return true;
    if (ahead === 0 && new RegExp(`${B}(?:اليوم|الحين)${E}|\\btoday\\b`, 'u').test(text)) return true;
    const month = `(?:${MONTHS_AR[at.m - 1]}|${MONTHS_EN[at.m - 1]})`;
    const dd = `0?${at.d}`;
    return new RegExp(`(?:^|[^\\d])${dd} ?(?:${month}|/ ?0?${at.m}(?:[^\\d]|$))`, 'u').test(text)
        || new RegExp(`${month} ?${dd}(?:[^\\d]|$)`, 'u').test(text)
        || new RegExp(`يوم ?${dd}(?:[^\\d]|$)`, 'u').test(text)
        || text.includes(`${at.y}-${String(at.m).padStart(2, '0')}-${String(at.d).padStart(2, '0')}`);
}

/** Hours the customer names: «الساعة 5», «5 العصر», «5:30 pm», «17:00». */
function hoursNamed(text: string): number[] {
    const out: number[] = [];
    for (const m of text.matchAll(/(?:الساعه|ساعه)\s*(\d{1,2})(?::\d{2})?|(\d{1,2})(?::\d{2})?\s*(?:العصر|عصرا|عصر|المغرب|مساء|مساءا|بالليل|الليل|الصبح|صباحا|صباح|الظهر|ظهرا|pm|am|p\.m|a\.m)|(?:^|[^\d])(\d{1,2}):(\d{2})(?:[^\d]|$)/gu)) {
        const h = Number(m[1] ?? m[2] ?? m[3]);
        if (Number.isInteger(h) && h >= 0 && h <= 23) out.push(h);
    }
    return out;
}

export type VisitChoice = { ok: true; by: 'customer_named_day' | 'yes_to_one_proposal' } | { ok: false; reason: 'no_day_chosen' | 'other_hour' };

export function customerChoseVisit(input: { at: string; offsetMinutes: number; now: string; customerWords: string; lastAgentText: string | null }): VisitChoice {
    const at = local(input.at, input.offsetMinutes);
    const now = local(input.now, input.offsetMinutes);
    const words = foldVisitText(input.customerWords);
    const hours = hoursNamed(words);
    if (hours.length && !hours.some(h => h % 12 === at.hour % 12))
        return { ok: false, reason: 'other_hour' };
    if (namesDay(words, at, now))
        return { ok: true, by: 'customer_named_day' };
    const agent = foldVisitText(input.lastAgentText ?? '');
    // A plain yes picks nothing when the proposal offered a choice: «أو», «ولا», "or", or two hours.
    const offeredChoice = new RegExp(`${B}(?:او|ولا|or)${E}`, 'u').test(agent) || new Set(hoursNamed(agent).map(h => h % 12)).size > 1;
    if (agent && !offeredChoice && YES.test(words)) {
        const days = weekdaysNamed(agent);
        if (days.length === 1 && days[0] === at.dow && namesDay(agent, at, now)) return { ok: true, by: 'yes_to_one_proposal' };
        if (days.length === 0) {
            // No weekday: the proposal named dates or «tomorrow». Exactly one of the next 14 days, and it is `at`'s.
            const base = Date.parse(input.now);
            const named = Array.from({ length: 15 }, (_, k) => local(new Date(base + k * 86_400_000).toISOString(), input.offsetMinutes))
                .filter(d => namesDay(agent, d, now, false));
            if (named.length === 1 && dayNumber(named[0]!) === dayNumber(at)) return { ok: true, by: 'yes_to_one_proposal' };
        }
    }
    return { ok: false, reason: 'no_day_chosen' };
}
