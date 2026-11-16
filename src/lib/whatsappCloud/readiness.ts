// Official WhatsApp sign-up readiness: the answer of GET /api/whatsapp/cloud-line?view=readiness
// (api/_lib/whatsappCloud/readiness.ts). Names and states only; a secret's value never appears.
export type ReadinessState = 'ready' | 'missing' | 'waiting' | 'failed';
export type ReadinessKey = 'secrets' | 'settings' | 'exchange' | 'webhook' | 'migrations' | 'switches';
export interface ReadinessItem { key: ReadinessKey; state: ReadinessState; missing?: string[]; detail?: Record<string, unknown> }
export interface Readiness { checked_at: string; ready_to_switch_on: boolean; signup_on: boolean; items: ReadinessItem[] }

