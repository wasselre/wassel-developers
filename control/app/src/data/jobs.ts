import { call, type HqSource } from './hq';
export type JobField = {
    id: string;
    type: 'text' | 'textarea' | 'file';
    label_ar: string;
    label_en: string;
    required: boolean;
    extensions?: string[];
    max_bytes?: number;
};
export type Job = {
    id?: string;
    slug: string;
    title_ar: string;
    title_en: string;
    body_ar: string;
    body_en: string;
    fields: JobField[];
    status: 'draft' | 'published' | 'closed';
    version?: number;
    published_at?: string | null;
};
export type Application = {
    id: string;
    number: number;
    name: string;
    email: string;
    phone: string;
    lang: string;
    received_at: string;
    answers: Record<string, string>;
    files: {
        field_id: string;
        name: string;
        path: string;
        size: number;
    }[];
    job_snapshot: Job;
    status: string;
    note: string;
    version: number;
};
export const loadJobs = (source: HqSource) => call<Job[]>(source, 'hq_jobs_list');
export const saveJob = (source: HqSource, job: Job) => call<Job>(source, 'hq_job_save', { p_job: job, p_version: job.version ?? null });
export const loadApplications = (source: HqSource, id: string) => call<Application[]>(source, 'hq_job_applications', { p_job_id: id });
export const saveApplication = (source: HqSource, a: Application) => call<Application>(source, 'hq_application_update', { p_id: a.id, p_status: a.status, p_note: a.note, p_version: a.version });
export const defaultFields: JobField[] = [
    { id: 'experience', type: 'textarea', label_ar: 'خبرتك في المبيعات وتطوير الأعمال', label_en: 'Your sales and business development experience', required: true },
    { id: 'relationships', type: 'textarea', label_ar: 'علاقاتك مع شركات التطوير العقاري في السعودية (دون بيانات شخصية لأطراف أخرى)', label_en: 'Your relationships with Saudi real estate developers (without other people’s personal details)', required: true },
    { id: 'technical', type: 'textarea', label_ar: 'خبرتك في استخدام الأنظمة الرقمية وتقديم عروض البرمجيات', label_en: 'Your experience using digital systems and demonstrating software', required: true },
    { id: 'profile', type: 'text', label_ar: 'رابط ملفك المهني أو أعمالك (اختياري)', label_en: 'Professional profile or portfolio link (optional)', required: false },
    { id: 'cv', type: 'file', label_ar: 'السيرة الذاتية', label_en: 'CV', required: true, extensions: ['pdf', 'docx'], max_bytes: 3145728 },
    { id: 'supporting', type: 'file', label_ar: 'مرفق داعم أو تعريف صوتي (اختياري)', label_en: 'Supporting document or audio introduction (optional)', required: false, extensions: ['pdf', 'mp3', 'm4a', 'wav', 'ogg', 'webm'], max_bytes: 3145728 },
];
