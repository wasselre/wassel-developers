import type { PublicCompanyProfile } from '../companyProfile/format';

export type Language = 'ar' | 'en';
export interface AgentPolicy {
    mode: 'off' | 'test' | 'on';
    test_phones: string[];
    schedule_mode: 'always' | 'inside_hours' | 'outside_hours';
    work_days: number[];
    start_hour: number;
    end_hour: number;
    max_turns: number;
    version: number;
    runtime_enabled?: boolean;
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
    reply: string | null;
    actions: AgentAction[];
    trace: Array<{
        tool: string;
        input: unknown;
        result: unknown;
    }>;
    guard_problems: string[];
    fallback: boolean;
    usage: {
        input_tokens: number;
        output_tokens: number;
    };
}
