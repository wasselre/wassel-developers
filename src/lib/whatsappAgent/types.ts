import type { PublicCompanyProfile } from '../companyProfile/format';
import type { AssistantSettings } from './settings';
import type { AssistantRules } from './rules';

export type Language = 'ar' | 'en';
export interface AgentPolicy extends AssistantSettings {
    mode: 'off' | 'test' | 'on';
    test_phones: string[];
    schedule_mode: 'always' | 'inside_hours' | 'outside_hours';
    work_days: number[];
    start_hour: number;
    end_hour: number;
    max_turns: number;
    version: number;
    runtime_enabled?: boolean;
    /** The emergency stop (migration 20261116900000): when it was last pressed, who wrote meanwhile, follow-ups that fell due. */
    stopped_at?: string | null;
    stop_handovers?: number;
    late_followups?: number;
}
export interface ApprovedProject {
    id: string;
    name: string;
    city: string | null;
    district: string | null;
    /** The city zones (north, south, east, west, center) the app's curated zone table puts this project's district in. */
    zones?: string[] | null;
    readiness: string | null;
    handover: string | null;
    // Manager-reviewed customer material only, never arbitrary records.data.
    knowledge: Record<string, unknown>;
    revision: string;
    /** v2: the project's own payment plans (Projects → Payment plans), as saved. */
    payment_plans?: Array<{ plan?: string; down?: number; before_handover?: number; on_handover?: number; after_handover?: number; schedule?: string }>;
    /** v2: buildings or phases (Projects → Buildings). */
    buildings?: Array<{ name: string; phase: string | null; floors: number | null; handover_date: string | null }>;
    /** v2: the project's approved customer message (Projects → Project message); file_count = attached files. */
    approved_message?: { body_ar: string; body_en: string; file_count: number } | null;
    /** v2: the project's map link, resolved like the reps' "send location" button; null when it has none. */
    location_link?: string | null;
    /** v2: photo count (sendable images) and http links for videos and the brochure. */
    media?: { photo_count: number; video_links: string[]; brochure_link: string | null; brochure_file?: boolean } | null;
}
export interface AvailableUnit {
    id: string;
    project_id: string;
    code: string | null;
    type: string | null;
    bedrooms: number | null;
    area: number | null;
    price: number | null;
    floor: string | null;
    /** v2: the unit's view and facing direction (record field facade), when recorded. */
    view?: string | null;
    facing?: string | null;
    /** v2: the unit has a floor plan file send_unit_plan can deliver. */
    has_plan?: boolean;
    components: string[];
    component_counts?: Array<{component:string;quantity:number}>;
    revision: string;
}
export interface SearchCriteria {
    project_id?: string;
    city?: string;
    district?: string;
    /** A region of the city: north, south, east, west or center; matches the districts in that zone (api/_lib/appAgent/regions.ts). */
    zone?: string;
    readiness?: string;
    unit_type?: string;
    bedrooms?: number;
    budget_max?: number;
    area_min?: number;
    area_max?: number;
    floor?: string;
    floor_min?: number;
    floor_max?: number;
    features?: string[];
    profile_id?: string;
    unit_code?:string;
    /** v2: words the unit's view must contain (e.g. "حديقة", "sea"). */
    view?: string;
    /** v2: a direction the unit must face: north, south, east, west, or a corner like "north east" (Arabic too). */
    facing?: string;
}
export interface AgentContext {
    /** Who the assistant speaks for; read at the start of a turn. */
    company?: PublicCompanyProfile;
    /** What the manager chose. Absent means the defaults. */
    settings?: AssistantSettings;
    /** The rules before the AI (rules.ts). Absent means today's defaults. */
    rules?: AssistantRules;
    /** Inside the team's hours now: this picks the greeting or the after-hours line. */
    inside_team_hours?: boolean;
    /** When a person last gave this chat back; a handover is held back for a while after it. */
    resumed_at?: string | null;
    /** The company also rents out homes (it has a Property Management workspace): the assistant may ask buy or rent. */
    renting?: boolean;
    session: string;
    chat_wid: string;
    client_id: string;
    now: string;
    language: Language;
    messages: Array<{
        id: string;
        role: 'customer' | 'human' | 'agent';
        text: string;
        at: string;
        /** A customer's image, file or video: its words are the caption, and the assistant cannot see it. */
        media?: 'image' | 'document' | 'video' | null;
        /** A customer's voice note: text is its machine transcript, so a number in it may be misheard. */
        voice?: boolean | null;
    }>;
    calls: Array<{
        at: string;
        summary: string | null;
        outcome: string | null;
        transcript: string | null;
    }>;
    profiles: Array<{
        id: string;
        name: string;
        preferences: Record<string, unknown>;
    }>;
    main_project: string | null;
    original_attribution: Record<string, unknown>;
    commitments: string[];
    asked: string[];
    sent_projects: string[];
    pending_questions: string[];
    colleague_answers: Array<{
        id?: string;
        question: string;
        answer: string;
        project_id: string | null;
    }>;
    projects: ApprovedProject[];
    units: AvailableUnit[];
    /** v2: the chat's rolling memory (conversation memory.summary), when the chat is longer than the window. */
    memory?: unknown;
    /** v2: the customer's open appointments (scheduled, confirmed, rescheduled), soonest first. */
    appointments?: Array<{ id: string; at: string; status: string; project_id: string | null; project: string | null }>;
    /** 11 Dec: the assistant's own open visit requests (not yet confirmed by the team), future ones only. */
    visit_requests?: Array<{ id: string; project_id: string | null; at: string }>;
    /** 12 Dec: visit requests the team closed in the last 14 days, newest first, with the appointment that came of one, if any. */
    closed_visit_requests?: Array<{ id: string; project_id: string | null; at: string | null; change: string | null; status: string; closed_at: string; appointment: { id: string; at: string; status: string } | null }>;
    /** v2: what a person (not the assistant) already sent in this chat: project cards, with the
     *  photos, PDFs and videos sent right after each, and all staff media and map links. */
    staff_sent?: {
        projects: Array<{ project_id: string; project: string | null; at: string; times: number; photos: number; documents: number; videos: number }>;
        media: { images: number; documents: number; videos: number; location_links: number; last_at: string | null };
    };
    /** v2: the client's project interest (client_project_interest), approved projects only, best score first. */
    client_interest?: Array<{ project_id: string; project: string | null; source: string; score: number | null; at: string }>;
    /** v2: units in approved projects that are not offered (sold, reserved, on hold): code and shape only, never who has them. */
    unavailable_units?: UnavailableUnit[];
    /** v2: THIS customer's own active, approved price offers (issued by Sales); never another customer's. */
    offers?: ClientOffer[];
    /**
     * v2 tools (10 Dec): the company's visit calendar (app_private.site_slots: website booking hours, slot length,
     * capacity, notice, closed days, less every booked visit), by local day; empty when it is not set up.
     */
    visit_slots?: Array<{ date: string; slots: Array<{ at: string; date: string; time: string; left?: number }> }>;
    /** v2 tools: the team's days and hours (assistant policy), visit_times' fallback without a visit calendar. */
    team_hours?: { work_days: number[]; start_hour: number; end_hour: number } | null;
    /** v2 tools: open appointments in approved projects for the next 14 days (time and project only, never who). */
    booked_visits?: Array<{ project_id: string; at: string }>;
}
export interface UnavailableUnit {
    project_id: string;
    code: string;
    status: 'sold' | 'reserved' | 'on_hold';
    type: string | null;
    bedrooms: number | null;
    area: number | null;
}
export interface ClientOffer {
    project_id: string;
    unit_id: string;
    unit_code: string | null;
    amount: number | null;
    list_price: number | null;
    discount_percent: number | null;
    valid_until: string | null;
    status: string;
}
export type AgentAction = {
    kind: 'project';
    project_id: string;
    unit_ids: string[];
    revisions: Record<string, string>;
} | {
    /** v2: send up to 4 of the project's own photos (the server picks them from the project record). */
    kind: 'project_photos';
    project_id: string;
    revisions: Record<string, string>;
} | {
    /** v2: send this unit's own floor plan file (the server reads the file from the unit record). */
    kind: 'unit_plan';
    project_id: string;
    unit_id: string;
    revisions: Record<string, string>;
} | {
    kind: 'question';
    question: string;
    project_id: string | null;
} | {
    kind: 'handoff';
    reason: string;
    note: string;
    /** False when nobody needs to act: a declined broker, or someone who is not buying. */
    task?: boolean;
    /** not_buying only: the customer looks for a home to rent, so the server opens a renting enquiry in Property Management. */
    intent?: 'rent';
    /** With intent rent: the customer's own words, for the enquiry's notes. */
    customer_words?: string;
} | {
    kind: 'visit_request';
    project_id: string | null;
    at: string;
    customer_evidence: string;
    /** v2: a request to move or cancel this booked appointment; staff change it in Sales. */
    appointment_id?: string;
    change?: 'reschedule' | 'cancel';
    /** 11 Dec: the customer's own open visit request for this project, which this new time updates. */
    replaces?: string;
} | {
    kind: 'visit_report';
    project_id: string;
    at: string;
    customer_evidence: string;
} | {
    kind: 'preferences';
    profile_id: string;
    changes: Record<string, unknown>;
    customer_evidence: string;
} | {
    /** v2 tools: send the project's brochure PDF (the server reads the file from the project's files). */
    kind: 'brochure';
    project_id: string;
    revisions: Record<string, string>;
} | {
    /** v2 tools: the customer wants this unit: a reservation request for Sales (app_reservation_requests), never a reservation. */
    kind: 'reserve_request';
    project_id: string;
    unit_id: string;
    revisions: Record<string, string>;
    customer_evidence: string;
} | {
    /** v2 tools: the customer asked to be called at this local time: a call task for the client's rep. */
    kind: 'callback_request';
    project_id: string | null;
    at: string;
    note: string;
    customer_evidence: string;
} | {
    /** v2 tools: the lead's temperature for the rep to review; not_now and lost quiet the assistant's follow-ups. */
    kind: 'lead_status';
    status: 'hot' | 'warm' | 'not_now' | 'lost';
    reason: string;
    customer_evidence: string;
    /** not_now: the local date the team should come back (YYYY-MM-DD); the server defaults to 30 days. */
    recontact_at?: string;
} | {
    /** A financing question (Sakani, a loan, eligibility) the estimate answered: the rep's financing follow-up. */
    kind: 'financing';
    customer_evidence: string;
} | {
    kind: 'stop';
    reason: string;
};
export interface AgentPlan {
    language?: Language;
    relayed_question_ids?: string[];
    /** A fixed line sent before the reply: the opening of a conversation, or a declined topic. */
    opening?: string | null;
    reply: string | null;
    actions: AgentAction[];
    trace: Array<{
        tool: string;
        input: unknown;
        result: unknown;
    }>;
    guard_problems: string[];
    fallback: boolean;
    /** False when code settled the turn and no model was called. */
    model_used?: boolean;
    /** Rounds Anthropic answered through its server-side refusal fallback: which model declined, which served. */
    model_fallbacks?: Array<{ round: number; from: string | null; to: string | null; category: string | null }>;
    usage: {
        input_tokens: number;
        output_tokens: number;
        /** 12 Dec: all input is counted; the exact dollars are in ai_usage rows whose entity_id is the job. */
        cache_read_tokens?: number;
        cache_write_tokens?: number;
        model_calls?: number;
    };
}
