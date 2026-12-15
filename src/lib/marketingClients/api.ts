/**
 * Marketing clients and identities (docs/marketing/clients.md): the database functions of
 * 20261217700000_marketing_clients.sql. Every check lives in the database; these calls only carry what a person chose.
 */
import { supabase } from '@/lib/supabase';

export interface MarketingIdentity {
  id: string;
  client_id: string;
  kind: 'company' | 'project';
  is_main: boolean;
  /** The company's own identity: its brand, edited in Brand. */
  uses_company_brand: boolean;
  name_ar: string | null;
  name_en: string | null;
  logo_file_id: string | null;
  colors: Record<string, string>;
  website: string | null;
  note: string | null;
  archived_at: string | null;
}

export interface MarketingClient {
  id: string;
  /** The company itself. */
  is_default: boolean;
  name_ar: string | null;
  name_en: string | null;
  status: 'active' | 'paused' | 'archived';
  sales_source: 'wassel' | 'entered';
  note: string | null;
  created_at: string;
  writing_profile_id: string | null;
  design_profile_id: string | null;
  brochure_profile_id: string | null;
  identities: MarketingIdentity[];
}

export type ClientScope = 'none' | 'own' | 'team' | 'all';

export interface MarketingClientsMe {
  default_client_id: string;
  /** More than one client in use that this person sees: the picker shows only then. */
  has_agency_clients: boolean;
  /** The company may add clients besides itself (fleet operations open it). */
  agency_clients_open: boolean;
  scope: ClientScope;
  can: { manage: boolean; staff: boolean; publishing: boolean; approvals: boolean; client_answer: boolean };
  clients: MarketingClient[];
}

export interface ClientAccount {
  kind: 'social_connection' | 'ad_account' | 'platform_account';
  id: string;
  platform: string;
  account_kind: string;
  name: string | null;
  health: string | null;
  identity_id: string;
}

export type PublishAs = 'developer' | 'agency' | 'both';

export interface ClientProject {
  project_id: string;
  name: string;
  publish_as: PublishAs;
  developer_identity_id: string;
  agency_identity_id: string | null;
  /** A choice was saved; otherwise the project follows the defaults. */
  chosen: boolean;
  posts: number;
  campaigns: number;
}

export interface ClientStaff {
  user_id: string;
  name_ar: string | null;
  name_en: string | null;
  duty: string | null;
  assigned_at: string;
}

export type ApprovalSubject = 'plan' | 'content' | 'publishing' | 'spend' | 'report';
export type ApprovalStep =
  | { who: 'role'; role_id: string }
  | { who: 'person'; user_id: string }
  | { who: 'client'; label?: string | null };

export interface ClientFile extends MarketingClient {
  archived_identities: MarketingIdentity[];
  accounts: ClientAccount[];
  styles: { writing: number; design: number; brochure: number };
  projects: ClientProject[];
  staff: ClientStaff[];
  approval_paths: Partial<Record<ApprovalSubject, ApprovalStep[]>>;
  work: { plans: number; campaigns: number; posts: number };
}

export interface PersonOption { user_id: string; name_ar: string | null; name_en: string | null }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const marketingClientsApi = {
  me: () => call<MarketingClientsMe>('app_mkt_clients_me'),
  file: (clientId: string) => call<ClientFile>('app_mkt_client_file', { p_client: clientId }),
  staffCandidates: () => call<PersonOption[]>('app_mkt_staff_candidates'),
  saveClient: (p: Record<string, unknown>) => call<MarketingClient>('app_mkt_client_save', { p }),
  saveIdentity: (p: Record<string, unknown>) => call<MarketingIdentity>('app_mkt_identity_save', { p }),
  saveStaff: (p: { client_id: string; user_id: string; duty?: string | null; remove?: boolean }) => call('app_mkt_client_staff_save', { p }),
  saveProject: (p: { project_id: string; client_id?: string; publish_as: PublishAs; developer_identity_id?: string | null; agency_identity_id?: string | null }) =>
    call('app_mkt_project_save', { p }),
  move: (p: { kind: ClientAccount['kind'] | 'writing_profile' | 'design_profile' | 'brochure_profile'; id: string; client_id: string; identity_id?: string | null }) =>
    call('app_mkt_owner_move', { p }),
  saveApprovalPath: (clientId: string, subject: ApprovalSubject, steps: ApprovalStep[]) =>
    call<ApprovalStep[]>('app_mkt_approval_path_save', { p_client: clientId, p_subject: subject, p_steps: steps }),
  roles: async (): Promise<{ id: string; name_ar: string | null; name_en: string | null }[]> => {
    if (!supabase) throw new Error('backend_unavailable');
    // Roles and workspaces are linked twice (a role's workspace, a workspace's default role): name the link, or the read fails.
    const { data, error } = await supabase.from('app_workspace_roles').select('id, name_ar, name_en, sort, workspace:app_workspaces!app_workspace_roles_workspace_id_fkey!inner(kind)')
      .eq('workspace.kind', 'marketing').order('sort');
    if (error) throw error;
    return (data ?? []).map((r) => ({ id: r.id as string, name_ar: r.name_ar as string | null, name_en: r.name_en as string | null }));
  },
};

/** A refused save in the person's language. Codes are the database's (WS4xx «code: …»). */
const REFUSALS: Record<string, [string, string]> = {
  mkt_clients_closed: ['إضافة عملاء غير الشركة لم تُفتح لهذه الشركة بعد.', 'Adding clients besides the company is not open for this company yet.'],
  mkt_client_name: ['اكتب اسم العميل.', 'Enter the client’s name.'],
  mkt_client_invalid: ['اكتب اسم العميل واختر حالته.', 'Enter the client’s name and choose its status.'],
  mkt_client_default: ['الشركة نفسها تبقى باسمها وتبقى نشطة.', 'The company itself keeps its name and stays active.'],
  mkt_client_denied: ['لست مسندًا إلى هذا العميل.', 'You are not assigned to this client.'],
  mkt_client_missing: ['لم يعد هذا العميل موجودًا.', 'This client no longer exists.'],
  mkt_client_mixed: ['هذا يخص عميلًا آخر، ولا يُستخدم لعميل غيره.', 'This belongs to another client and cannot be used for this one.'],
  mkt_client_fixed: ['السجل يبقى لعميله. انقله من ملف العميل.', 'A record keeps its client. Move it from the client file.'],
  mkt_identity_name: ['اكتب اسم الهوية.', 'Enter the identity’s name.'],
  mkt_identity_brand: ['هوية الشركة نفسها تُعدَّل من «الهوية» في المحتوى.', 'The company’s own identity is edited in Brand.'],
  mkt_identity_main: ['اجعل هوية أخرى رئيسية أولًا.', 'Make another identity the main one first.'],
  mkt_identity_archived: ['اختر هوية مستخدمة، لا مؤرشفة.', 'Choose an identity in use, not an archived one.'],
  mkt_identity_other_client: ['هوية المطوّر من هويات العميل، وهوية الوكالة من هويات الشركة نفسها.', 'The developer identity is the client’s; the agency identity is the company’s own.'],
  mkt_project_has_work: ['لهذا المشروع أعمال تسويقية لعميله الحالي، فلا يُنقل.', 'This project has marketing work for its current client, so it stays.'],
  mkt_project_publish: ['اختر كيف ينشر المشروع.', 'Choose how the project publishes.'],
  mkt_move_in_use: ['مستخدم في أعمال هذا العميل، فلا يُنقل.', 'It is already used in this client’s work, so it stays.'],
  mkt_staff_person: ['اختر شخصًا نشطًا.', 'Choose an active person.'],
  mkt_approval_steps: ['كل خطوة دور في التسويق أو شخص نشط أو العميل، وثماني خطوات على الأكثر.', 'Each step is a Marketing role, an active person or the client, up to eight steps.'],
  mkt_approval_unreachable: ['صاحب هذه الخطوة لا يرى هذا العميل، أو لا أحد مسند إليه يسجّل رد العميل. أسنده أولًا.', 'This approver cannot see the client, or nobody assigned may record the client’s answer. Assign them first.'],
  mkt_approval_subject: ['لا اعتماد لهذا النوع من العمل بعد.', 'This kind of work has no approvals yet.'],
  access_denied: ['ليست لديك صلاحية لهذا.', 'You do not have permission for this.'],
};

export function refusalCode(reason: unknown): string | null {
  const message = reason && typeof reason === 'object' && 'message' in reason ? String((reason as { message: unknown }).message) : String(reason ?? '');
  const match = /^([a-z_]+):/.exec(message.trim());
  return match?.[1] ?? null;
}

export function refusalText(reason: unknown, ar: boolean, fallback: [string, string]): string {
  const words = REFUSALS[refusalCode(reason) ?? ''] ?? fallback;
  return ar ? words[0] : words[1];
}

export function clientName(client: Pick<MarketingClient, 'is_default' | 'name_ar' | 'name_en'> | null | undefined, ar: boolean): string {
  if (!client) return '';
  const name = (ar ? client.name_ar || client.name_en : client.name_en || client.name_ar) ?? '';
  if (name) return name;
  return client.is_default ? (ar ? 'الشركة نفسها' : 'The company itself') : '';
}

export function identityName(identity: Pick<MarketingIdentity, 'name_ar' | 'name_en' | 'uses_company_brand'> | null | undefined, ar: boolean): string {
  if (!identity) return '';
  const name = (ar ? identity.name_ar || identity.name_en : identity.name_en || identity.name_ar) ?? '';
  return name || (identity.uses_company_brand ? (ar ? 'هوية الشركة' : 'Company brand') : '');
}

export function personLabel(p: { name_ar: string | null; name_en: string | null }, ar: boolean): string {
  return (ar ? p.name_ar || p.name_en : p.name_en || p.name_ar) ?? '';
}
