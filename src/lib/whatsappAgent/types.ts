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
    readiness: string | null;
    handover: string | null;
    // Manager-reviewed customer material only, never arbitrary records.data.
    knowledge: Record<string, unknown>;
    revision: string;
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
    components: string[];
    component_counts?: Array<{component:string;quantity:number}>;
    revision: string;
}
export interface SearchCriteria {
    project_id?: string;
    city?: string;
    district?: string;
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
}
export type AgentAction = {
    kind: 'project';
    project_id: string;
    unit_ids: string[];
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
} | {
    kind: 'visit_request';
    project_id: string;
    at: string;
    customer_evidence: string;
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
    };
}
