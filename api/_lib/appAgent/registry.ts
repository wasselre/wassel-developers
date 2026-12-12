import type { AgentContext, ApprovedProject } from '../../../src/lib/whatsappAgent/types.js';
import { monthYear } from './dates.js';
import { visitTimezone, offsetText } from '../../../src/lib/whatsappAgent/rules.js';
import { DEFAULT_VISIT_TIME } from '../../../src/lib/appointments/defaultVisitTime.js';
import { calcFinancing } from '../../../src/lib/financing/calc.js';
import { DEFAULT_BANKS, DEFAULT_TERM_YEARS, FIRST_HOME_MIN_DOWN_PCT, MAX_DOWN_PCT, MAX_TERM_YEARS, MIN_TERM_YEARS, STANDARD_MIN_DOWN_PCT, rateFor } from '../../../src/lib/financing/bankRates.js';
import { groundedNumbers } from '../salesAgent/guard.js';

/**
 * The assistant's TOOL REGISTRY (v2, 9 Dec 2026). A workspace feature that the assistant should use
 * adds ONE entry here: its name, a one-line description the model reads, its input, and a pure reader
 * over the turn's approved snapshot. No prompt change is needed: the description travels with the tool.
 * Readers never query the database and never act; actions stay in TurnTools, where the server checks them.
 * The future agent factory lists these entries as its building blocks.
 */
export interface RegistryTool {
    name: string;
    /** The workspace that owns the data, for the factory and the settings screen. */
    workspace: 'projects' | 'inventory' | 'sales';
    description: string;
    /**
     * Optional: one prompt sentence on when and how to use the tool, joined into the prompt's tool-guidance
     * part (prompt.ts toolGuidance). Never sent to the model as part of the tool itself.
     */
    guidance?: string;
    input_schema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
    run: (ctx: AgentContext, input: Record<string, unknown>) => unknown;
}

export class RegistryHint extends Error {}

function approvedProject(ctx: AgentContext, input: Record<string, unknown>): ApprovedProject {
    const id = typeof input.project_id === 'string' ? input.project_id.trim() : '';
    const p = ctx.projects.find(x => x.id === id);
    if (!p)
        throw new RegistryHint('project_id must be an approved project id from known_projects or a search result');
    return p;
}

const WEEKDAYS: Record<'ar' | 'en', string[]> = {
    ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
    en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};
/** The team's hours when the policy has none saved: every day, 9 am to 10 pm. */
const FALLBACK_HOURS = { work_days: [1, 2, 3, 4, 5, 6, 7], start_hour: 9, end_hour: 22 };
/** A visit is offered at least this long from now, so the team can confirm it. */
const VISIT_LEAD_MINUTES = 180;

/**
 * Free visit times for a project (board: tools, 10 Dec). Where the company set up its visit calendar (Website →
 * visit hours; app_private.site_slots already takes off every booked visit and keeps capacity, notice and closed
 * days), its slots are used as they are, nearest to the default visit time first. Otherwise candidate hours are the team's working days and hours
 * (assistant policy: work_days ISO 1 = Monday, start_hour, end_hour) in the company's visit time zone, nearest to
 * the app's default visit time (19:00, src/lib/appointments/defaultVisitTime.ts) first. An hour is taken when the
 * project already has an open appointment within the hour. One time per day over the next days, or up to three on
 * one asked day. Pure: the bookings come in the turn context (booked_visits).
 */
export function freeVisitTimes(ctx: AgentContext, projectId: string, day: string | null, count = 3) {
    const zone = visitTimezone(ctx.rules);
    const offset = zone.offset_minutes * 60_000;
    const hours = ctx.team_hours && Array.isArray(ctx.team_hours.work_days) && ctx.team_hours.end_hour > ctx.team_hours.start_hour ? ctx.team_hours : FALLBACK_HOURS;
    const preferred = Number(DEFAULT_VISIT_TIME.slice(0, 2));
    const open: number[] = [];
    for (let h = hours.start_hour; h < hours.end_hour; h++) open.push(h);
    open.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || b - a);
    const now = Date.parse(ctx.now);
    const booked = (ctx.booked_visits ?? []).filter(b => b.project_id === projectId).map(b => Date.parse(b.at)).filter(Number.isFinite);
    const localToday = new Date(now + offset).toISOString().slice(0, 10);
    const lang = ctx.language === 'en' ? 'en' : 'ar';
    const out: Array<{ at: string; day: string; time: string }> = [];
    const local = (ms: number) => new Date(ms + offset).toISOString();
    const calendar = (ctx.visit_slots ?? []).filter(d => Array.isArray(d.slots) && d.slots.length);
    if (calendar.length) {
        const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
        for (const d of calendar) {
            const free = d.slots.map(x => Date.parse(x.at)).filter(ms => Number.isFinite(ms) && ms - now >= VISIT_LEAD_MINUTES * 60_000)
                .map(ms => ({ ms, date: local(ms).slice(0, 10), time: local(ms).slice(11, 16) }))
                .filter(x => !day || x.date === day)
                .sort((a, b) => Math.abs(minutes(a.time) - preferred * 60) - Math.abs(minutes(b.time) - preferred * 60) || b.ms - a.ms);
            for (const x of free.slice(0, day ? count : 1))
                out.push({ at: `${x.date}T${x.time}:00${offsetText(zone.offset_minutes)}`, day: WEEKDAYS[lang][new Date(`${x.date}T00:00:00Z`).getUTCDay()]!, time: x.time });
            if (out.length >= count)
                break;
        }
        return { slots: out.slice(0, count), time_zone: zone.key, source: 'visit_calendar' as const };
    }
    const days = day ? [day] : Array.from({ length: 14 }, (_, i) => new Date(Date.parse(`${localToday}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    for (const d of days) {
        const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
        if (!hours.work_days.includes(dow === 0 ? 7 : dow))
            continue;
        const free = open.filter(h => {
            const at = Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00Z`) - offset;
            return at - now >= VISIT_LEAD_MINUTES * 60_000 && !booked.some(b => Math.abs(b - at) < 3_600_000);
        });
        for (const h of free.slice(0, day ? count : 1)) {
            const hh = String(h).padStart(2, '0');
            out.push({ at: `${d}T${hh}:00:00${offsetText(zone.offset_minutes)}`, day: WEEKDAYS[lang][dow]!, time: `${hh}:00` });
        }
        if (out.length >= count)
            break;
    }
    return { slots: out.slice(0, count), time_zone: zone.key, source: 'team_hours' as const };
}

/** A price the assistant may use for an estimate: a catalogue unit's, this customer's offer, or one the customer wrote. */
function knownPrice(ctx: AgentContext, price: number): boolean {
    if (ctx.units.some(u => u.price === price) || (ctx.offers ?? []).some(o => o.amount === price))
        return true;
    return groundedNumbers(ctx.messages.filter(m => m.role === 'customer' && !m.voice).map(m => m.text)).has(price);
}

const projectInput = { type: 'object' as const, properties: { project_id: { type: 'string' } }, required: ['project_id'], additionalProperties: false as const };

export const REGISTRY: RegistryTool[] = [
    {
        name: 'payment_plans',
        workspace: 'projects',
        description: 'The project\'s approved payment plans (percent split, schedule). Use for installment, down payment and payment questions. Amounts may be computed from a listed unit price.',
        input_schema: projectInput,
        run: (ctx, input) => {
            const p = approvedProject(ctx, input);
            const plans = p.payment_plans ?? [];
            const text = typeof p.knowledge.payment_plan === 'string' ? p.knowledge.payment_plan : null;
            return plans.length || text
                ? { project_id: p.id, plans, approved_text: text }
                : { project_id: p.id, plans: [], status: 'unknown', next: 'No approved payment plan: ask_rep once.' };
        },
    },
    {
        name: 'project_buildings',
        workspace: 'projects',
        description: 'The project\'s buildings or phases with floors and handover dates. Use for handover, phase and "when is it ready" questions.',
        input_schema: projectInput,
        run: (ctx, input) => {
            const p = approvedProject(ctx, input);
            // Dates as month and year, the way the customer is told them (replay C015, 9 Dec).
            const buildings = (p.buildings ?? []).map(b => ({ ...b, handover_date: monthYear(b.handover_date, ctx.language) }));
            const handover = monthYear(p.handover, ctx.language);
            return buildings.length
                ? { project_id: p.id, project_handover: handover, buildings }
                : { project_id: p.id, project_handover: handover, buildings: [], status: p.handover ? 'project_level_only' : 'unknown' };
        },
    },
    {
        name: 'project_material',
        workspace: 'projects',
        description: 'Whether the project has an approved customer message and files (brochure, images) that send_project delivers. Use before promising a brochure, photos or details.',
        input_schema: projectInput,
        run: (ctx, input) => {
            const p = approvedProject(ctx, input);
            const m = p.approved_message;
            if (!m || (!m.body_ar && !m.body_en && !m.file_count))
                return { project_id: p.id, has_material: false, next: 'No approved brochure or files: do not promise any; offer the facts you have or ask_rep.' };
            return { project_id: p.id, has_material: true, languages: [m.body_ar ? 'ar' : null, m.body_en ? 'en' : null].filter(Boolean), file_count: m.file_count, approved_text: (m.body_ar || m.body_en || '').slice(0, 600), how_to_send: 'send_project stages this approved message and its files; say you are sending it, never that it arrived.' };
        },
    },
    {
        // Real customers asked to visit in 39 of 775 old-CRM chats (Stage 2, 9 Dec).
        name: 'my_appointments',
        workspace: 'sales',
        guidance: 'Their booked visit: my_appointments; to move or cancel it, change_visit (a request to the team, never confirmed by you).',
        description: 'The customer\'s booked appointments (open ones, soonest first) with project and local time, and what became of their visit requests. Use when they ask about their visit or a request, want to move or cancel it, or before offering a new visit.',
        input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
        run: (ctx) => {
            const list = (ctx.appointments ?? []).map(a => ({ appointment_id: a.id, project: a.project, status: a.status, at: a.at }));
            // Visit requests the assistant already sent and the team has not confirmed yet (live test 11 Dec: a second one was made).
            const requested = (ctx.visit_requests ?? []).map(r => ({ project_id: r.project_id, project: ctx.projects.find(x => x.id === r.project_id)?.name ?? null, at: r.at, status: 'waiting_for_team' }));
            const pending = requested.length ? { requested_visits: requested, about_requests: 'Already asked the team: do not request these again; a new time for the same project updates the request (book_visit).' } : {};
            // Requests the team already closed (live test 12 Dec: the reply still said "with the team" after staff marked it handled).
            const closed = (ctx.closed_visit_requests ?? []).map(r => ({
                project: ctx.projects.find(x => x.id === r.project_id)?.name ?? null, asked_at: r.at, ...(r.change ? { change: r.change } : {}), status: 'team_dealt_with_it',
                appointment: r.appointment ? { appointment_id: r.appointment.id, at: r.appointment.at, status: r.appointment.status } : null,
            }));
            const done = closed.length ? { closed_requests: closed, about_closed: 'The team dealt with these: never say they are still with the team, whatever earlier messages said. Point to the appointment if there is one; otherwise say the team will be in touch.' } : {};
            return list.length
                ? { appointments: list, ...pending, ...done, how_to_change: 'change_visit asks the team; never say it is moved or cancelled.' }
                : { appointments: [], ...pending, ...done, next: requested.length ? 'No confirmed appointment yet; the requested visit is waiting for the team.' : closed.length ? 'No booked appointment now; the team dealt with the earlier request and will be in touch.' : 'No booked appointment: offer a visit with book_visit when the customer wants one.' };
        },
    },
    {
        // Real customers asked for a brochure in 66 of 775 old-CRM chats (Stage 2, 9 Dec).
        name: 'project_media',
        workspace: 'projects',
        guidance: 'Pictures, a video or a brochure: project_media, then send_project_photos for photos, or the video or brochure link on its own line exactly as project_media gave it.',
        description: 'The project photos, video links and brochure link. Use when the customer asks for pictures, a video or a brochure. Photos go with send_project_photos; a video or brochure link may be written in the reply on its own line, exactly as given here.',
        input_schema: projectInput,
        run: (ctx, input) => {
            const p = approvedProject(ctx, input);
            const m = p.media ?? { photo_count: 0, video_links: [], brochure_link: null };
            const links = (v: unknown) => (Array.isArray(v) ? v : [v]).filter((l): l is string => typeof l === 'string' && /^https?:\/\//i.test(l));
            const out = { project_id: p.id, name: p.name, photo_count: Number(m.photo_count) || 0, video_links: links(m.video_links).slice(0, 3), brochure_link: links(m.brochure_link)[0] ?? null };
            return out.photo_count || out.video_links.length || out.brochure_link
                ? out
                : { ...out, next: 'No photos, video or brochure saved: do not promise any; check project_material for the approved files, or ask_rep.' };
        },
    },
    {
        // Real customers asked where a project is in 129 of 775 old-CRM chats (Stage 2, 9 Dec).
        name: 'project_location',
        workspace: 'projects',
        guidance: 'Where is the project: project_location gives its map link; send one short line naming the project with the link on its own line, and never write any other link.',
        description: 'The project\'s map link (Google Maps). Use when the customer asks where the project is or wants the location. Put the link on its own line after one short line naming the project; it is the only link a reply may carry.',
        input_schema: projectInput,
        run: (ctx, input) => {
            const p = approvedProject(ctx, input);
            const link = typeof p.location_link === 'string' && /^https?:\/\//i.test(p.location_link) ? p.location_link : null;
            return link
                ? { project_id: p.id, name: p.name, city: p.city, district: p.district, location_link: link }
                : { project_id: p.id, name: p.name, city: p.city, district: p.district, location_link: null, next: 'No saved location: give the city and district only, and ask_rep for the pin if the customer needs it.' };
        },
    },
    {
        // Real customers asked about a discount or offer in about 9 of 609 one-to-one old-CRM chats (board step 4-6,
        // 9 Dec). The app has no project-wide promotion; Sales issues price offers to one customer at a time.
        name: 'project_offers',
        workspace: 'inventory',
        description: 'This customer\'s own approved price offers (unit, amount, discount, end date) issued by Sales. Use when the customer asks about a discount, an offer or the best price. Never invent, change or negotiate a discount.',
        input_schema: { type: 'object', properties: { project_id: { type: 'string' } }, required: [], additionalProperties: false },
        run: (ctx, input) => {
            const p = input.project_id === undefined ? null : approvedProject(ctx, input);
            const now = Date.parse(ctx.now);
            const offers = (ctx.offers ?? [])
                .filter(o => (!p || o.project_id === p.id) && ctx.projects.some(x => x.id === o.project_id) && typeof o.amount === 'number' && o.amount > 0
                    && typeof o.valid_until === 'string' && Date.parse(`${o.valid_until}T23:59:59+03:00`) >= now)
                .map(o => ({ project_id: o.project_id, project: ctx.projects.find(x => x.id === o.project_id)?.name ?? null, unit_code: o.unit_code, amount: o.amount, list_price: o.list_price, discount_percent: o.discount_percent, valid_until: o.valid_until }));
            return offers.length
                ? { ...(p ? { project_id: p.id } : {}), offers, scope: 'this_customer_only', how_to_use: 'Quote the amount and end date exactly as given. Never offer a lower amount, another unit\'s price or a new discount; if the customer bargains, handoff_to_rep with reason negotiation.' }
                : { ...(p ? { project_id: p.id } : {}), offers: [], status: 'unknown', next: 'No approved offer or discount on record for this customer: do not invent or hint at one. Say the team will check, and ask_rep once.' };
        },
    },
];

/**
 * v2 tools (10 Dec): offered only when the company switched them on (settings.financing_estimates); the reply
 * checker grounds the estimate's numbers like any tool result.
 */
REGISTRY.push(
    {
        // Real customers asked to visit in 39 of 775 old-CRM chats; times were agreed one question at a time.
        name: 'visit_times',
        workspace: 'sales',
        guidance: 'A customer who wants to visit but names no time: visit_times, offer two or three of its times in one short line, and book_visit with the one they pick (its at exactly). A bare yes or ok to several times picks none: ask which day suits them without suggesting one (never «تقصد الثلاثاء؟»).',
        description: 'Two or three free visit times for a project, from the team\'s working days and hours and the project\'s booked visits, in the company time zone. Give day (YYYY-MM-DD, local) for times on that day only. The at values go to book_visit as they are.',
        input_schema: { type: 'object', properties: { project_id: { type: 'string' }, day: { type: 'string' } }, required: ['project_id'], additionalProperties: false },
        run: (ctx, input) => {
            const p = approvedProject(ctx, input);
            const day = typeof input.day === 'string' && input.day.trim() ? input.day.trim() : null;
            if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(`${day}T00:00:00Z`))))
                throw new RegistryHint('day must be a local date written YYYY-MM-DD');
            const { slots, time_zone, source } = freeVisitTimes(ctx, p.id, day);
            return slots.length
                ? { project_id: p.id, slots, time_zone, source, how_to_use: 'Offer these times; when the customer picks one, book_visit with its at. It is still a request the team confirms.' }
                : { project_id: p.id, slots: [], time_zone, source, next: day ? 'No free time that day: offer visit_times without a day.' : 'No free time in the next two weeks: ask the customer for a time that suits them, or ask_rep.' };
        },
    },
    {
        // Real customers asked about financing or instalments in many old-CRM chats (refused topic until now).
        name: 'financing_estimate',
        workspace: 'sales',
        guidance: 'A monthly instalment question: financing_estimate with a unit_id or a price you have (it refuses where the company has estimates off); say it is an estimate and that the bank sets the final terms (in Arabic, naturally: «أهلية سكني ومبلغ التمويل يحددها البنك»). A Sakani, loan or eligibility question also reaches the team for the financing steps: say a colleague will follow up on it. Never say they qualify, are eligible or will be approved.',
        description: 'A monthly instalment ESTIMATE from the app\'s financing calculator (flat bank rates): give unit_id or price, and down_payment_percent or down_payment, and years (5 to 25, default 15). salary is accepted but never used to judge eligibility. Always an estimate: final terms and approval are the bank\'s.',
        input_schema: { type: 'object', properties: { unit_id: { type: 'string' }, price: { type: 'number' }, down_payment: { type: 'number' }, down_payment_percent: { type: 'number' }, years: { type: 'number' }, salary: { type: 'number' } }, required: [], additionalProperties: false },
        run: (ctx, input) => {
            if (ctx.settings?.financing_estimates !== true)
                throw new RegistryHint('Financing estimates are off for this company: do not give any instalment figure; offer the payment plans or ask_rep.');
            const unit = typeof input.unit_id === 'string' ? ctx.units.find(u => u.id === input.unit_id) : undefined;
            if (typeof input.unit_id === 'string' && !unit)
                throw new RegistryHint('unit_id must be an available unit from a search this turn');
            const price = unit?.price ?? (typeof input.price === 'number' ? input.price : NaN);
            if (!Number.isFinite(price) || price < 50_000 || price > 100_000_000)
                throw new RegistryHint('Give unit_id of a unit with a price, or price as a number');
            if (!unit && !knownPrice(ctx, price))
                throw new RegistryHint('price must be a catalogue unit price, this customer\'s offer, or a number the customer wrote; otherwise search for the unit first');
            const years = input.years === undefined ? DEFAULT_TERM_YEARS : Number(input.years);
            if (!Number.isInteger(years) || years < MIN_TERM_YEARS || years > MAX_TERM_YEARS)
                throw new RegistryHint(`years must be a whole number from ${MIN_TERM_YEARS} to ${MAX_TERM_YEARS}`);
            const pct = typeof input.down_payment === 'number' ? (input.down_payment / price) * 100 : typeof input.down_payment_percent === 'number' ? input.down_payment_percent : FIRST_HOME_MIN_DOWN_PCT;
            if (!Number.isFinite(pct) || pct < 0 || pct > MAX_DOWN_PCT)
                throw new RegistryHint(`down payment must be 0 to ${MAX_DOWN_PCT}% of the price`);
            const down = Math.round(typeof input.down_payment === 'number' ? input.down_payment : (price * pct) / 100);
            const rates = DEFAULT_BANKS.map(b => rateFor(b, years));
            const [low, high] = [Math.min(...rates), Math.max(...rates)];
            const at = (rate: number) => calcFinancing(price, down, years, rate);
            const percent = (r: number) => Math.round(r * 10_000) / 100;
            return {
                estimate: true,
                ...(unit ? { unit_id: unit.id, unit_code: unit.code } : {}),
                price, down_payment: down, down_payment_percent: Math.round(pct * 10) / 10, loan: Math.round(at(low).totalLoanAmount), years,
                monthly_from: Math.round(at(low).monthlyInstalment), monthly_to: Math.round(at(high).monthlyInstalment),
                flat_rate_from_percent: percent(low), flat_rate_to_percent: percent(high),
                ...(pct < FIRST_HOME_MIN_DOWN_PCT ? { down_payment_note: `Banks usually ask at least ${FIRST_HOME_MIN_DOWN_PCT}% for a citizen's first home and ${STANDARD_MIN_DOWN_PCT}% otherwise.` } : {}),
                ...(typeof input.salary === 'number' ? { salary_note: 'Salary is not used: only the bank decides how much it finances.' } : {}),
                must_say: 'An estimate only, from typical flat bank rates; the final instalment and approval are the bank\'s decision.',
            };
        },
    },
);

export const REGISTRY_TOOLS = REGISTRY.map(({ name, description, input_schema }) => ({ name, description, input_schema }));
/** Guidance lines of registry tools that have one, by tool name (prompt.ts toolGuidance). */
export const REGISTRY_GUIDANCE: Record<string, string> = Object.fromEntries(REGISTRY.flatMap(t => (t.guidance ? [[t.name, t.guidance]] : [])));
export const registryTool = (name: string) => REGISTRY.find(t => t.name === name);
