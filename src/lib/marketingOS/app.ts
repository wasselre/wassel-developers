import { supabase } from "@/lib/supabase";
import { instagramRequest } from './instagram';

export interface Step {
  key: string;
  label_ar: string;
  label_en: string;
  role_key: string;
  is_approval?: boolean;
  required_fields?: string[];
  required_files?: string[];
}
export interface Content {
  id: string;
  ref: string;
  title: string;
  rega_ad_licence?: string | null;
  content_type_id: string;
  project_id: string | null;
  campaign_id: string | null;
  purpose: "paid" | "organic" | "both";
  workflow_version_id: string;
  row_id: string | null;
  due_at: string | null;
  target_publish_at: string | null;
  organic_platforms: string[];
  /** app_placements keys; their sizes are the final files this item needs. */
  placements?: string[];
  /** How the post is made (image, carousel, video); null on content made before formats. */
  format?: "image" | "carousel" | "video" | null;
  /** A carousel's slides. */
  slides?: number | null;
  data: Record<string, unknown>;
  updated_at: string;
  created_at: string;
}
export interface Campaign {
  id: string;
  ref: string;
  name: string;
  project_id: string | null;
  objective: string;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  audience: string | null;
  requirements: { execution_settings?: CampaignSettings };
  created_at: string;
}
export interface CampaignSettings {
  objective: string;
  audience: string;
  daily_budget: number;
  lifetime_budget?: number;
  placements: string[];
  destination: string;
  destination_url?: string;
  creation_status?: string;
}
export interface Preset {
  id: string;
  key: string;
  name_ar: string;
  name_en: string;
  settings: CampaignSettings;
}
export interface Task {
  id: string;
  subject_table: string;
  subject_id: string;
  step_key: string;
  workflow_version_id: string;
  role_key: string;
  assignee_user_id: string | null;
  due_at: string | null;
  blocked: boolean;
  blocked_reason: string | null;
  status: string;
  round: number;
  note: string | null;
  opened_at: string;
}
export interface Execution {
  id: string;
  kind: "meta_structure" | "meta_ad" | "organic";
  subject_id: string;
  campaign_id: string | null;
  content_id: string | null;
  publication_id: string | null;
  revision: number;
  destination: string;
  status: string;
  reason: string | null;
  snapshot: {
    scheduled_at?: string;
    caption?: string;
    files?: { file_id: string }[];
  };
  external_id: string | null;
  external_url: string | null;
  published_at: string | null;
  attempts: number;
}
export interface Publication {
  id: string;
  content_id: string;
  platform: string;
  account_id: string | null;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
  external_url: string | null;
  hold_reason: string | null;
  hold_detail: string | null;
  bundle_status: string | null;
  bundle_error: string | null;
  /** The placement (app_placements key) this publication is for. */
  placement?: string | null;
  /** Post settings checked when it was scheduled (TikTok's posting choices), sent again on release. */
  post_settings?: Record<string, unknown> | null;
}
export interface Person {
  id: string;
  name_ar: string;
  name_en: string;
  email: string;
}
export interface Project {
  id: string;
  project_name: string;
}
export interface ContentType {
  id: string;
  key: string;
  label_ar: string;
  label_en: string;
  workflow_id: string | null;
}
export interface Version {
  id: string;
  workflow_id: string;
  version_no: number;
  definition: { metadata?: { steps?: Step[] } };
}
export interface Asset {
  id: string;
  title: string;
  kind: string;
  file_id: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  duration_seconds: number | null;
  aspect_ratio: string | null;
}
export interface AssetLink {
  asset_id: string;
  content_id: string;
  role: string;
  superseded_at: string | null;
}
export interface Comment {
  id: string;
  content_id: string | null;
  campaign_id: string | null;
  body: string;
  author_user_id: string | null;
  created_at: string;
}
export interface Account {
  id: string;
  platform: string;
  handle: string;
  is_connected: boolean;
  can_publish: boolean;
}
export interface StandaloneTask {
  id: string;
  title: string;
  details: string | null;
  assignee_user_id: string;
  due_at: string | null;
  status: string;
  project_id: string | null;
}
export interface PaidExecution {
  id: string;
  campaign_id: string;
  platform_campaign_id: string | null;
  status: string;
  spend: number | null;
  leads: number | null;
  qualified: number | null;
}
// One Meta ad as the app knows it (mos_execution_ads); several ads can be made from one content.
export interface PaidAd {
  id: string;
  execution_id: string;
  content_id: string | null;
  platform_ad_id: string | null;
}
export interface Attribution {
  id: string;
  campaign_id: string | null;
  client_record_id: string;
  touch_type: string;
  occurred_at: string;
}
export interface WorkspaceData {
  content: Content[];
  campaigns: Campaign[];
  tasks: Task[];
  publications: Publication[];
  execution: Execution[];
  presets: Preset[];
  people: Person[];
  projects: Project[];
  types: ContentType[];
  versions: Version[];
  assets: Asset[];
  links: AssetLink[];
  comments: Comment[];
  accounts: Account[];
  standalone: StandaloneTask[];
  paid: PaidExecution[];
  attributions: Attribution[];
  paidAds: PaidAd[];
}

// The established account RLS remains the boundary. Fetch all pages, not a project cap.
async function rows<T>(table: string, columns = "*"): Promise<T[]> {
  if (!supabase) throw new Error("Supabase is not configured");
  const out: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query = supabase
      .from(table)
      .select(columns)
      .order("id")
      .range(offset, offset + 999);
    if (
      [
        "mos_content",
        "mos_campaigns",
        "mos_assets",
        "mos_content_types",
        "mos_platform_accounts",
        "mos_campaign_executions",
        "mos_execution_ads",
      ].includes(table)
    )
      query = query.is("archived_at", null);
    if (table === "users") query = query.eq("is_active", true);
    const result = await query;
    if (result.error) throw new Error(`${table}: ${result.error.message}`);
    out.push(...((result.data ?? []) as unknown as T[]));
    if ((result.data?.length ?? 0) < 1000) return out;
  }
}
export async function loadMarketing(): Promise<WorkspaceData> {
  // Asset links have a composite key rather than id; they are fetched separately.
  if (!supabase) throw new Error("Supabase is not configured");
  const names = [
    "content",
    "campaigns",
    "tasks",
    "publications",
    "execution",
    "presets",
    "people",
    "projects",
    "types",
    "versions",
    "assets",
    "comments",
    "accounts",
    "standalone",
    "paid",
    "attributions",
    "paidAds",
  ] as const;
  const tables = [
    "mos_content",
    "mos_campaigns",
    "workflow_role_tasks",
    "mos_publications",
    "app_marketing_execution",
    "app_marketing_presets",
    "users",
    "v_all_projects",
    "mos_content_types",
    "workflow_versions",
    "mos_assets",
    "mos_comments",
    "mos_platform_accounts",
    "mos_manual_tasks",
    "mos_campaign_executions",
    "client_attributions",
    "mos_execution_ads",
  ];
  const result = await Promise.all(
    tables.map((table, i) =>
      rows(
        table,
        i === 6
          ? "id,name_ar,name_en,email"
          : i === 7
            ? "id,project_name"
            : "*",
      ),
    ),
  );
  const links: AssetLink[] = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await supabase
      .from("mos_asset_links")
      .select("*")
      .order("content_id")
      .order("asset_id")
      .range(offset, offset + 999);
    if (res.error) throw res.error;
    links.push(...(res.data ?? []));
    if ((res.data?.length ?? 0) < 1000) break;
  }
  return {
    ...Object.fromEntries(names.map((name, i) => [name, result[i]])),
    links,
  } as unknown as WorkspaceData;
}
export async function marketingAction<T = { id?: string }>(
  action: string,
  payload: Record<string, unknown>,
): Promise<T> {
  if (!supabase) throw new Error("Supabase is not configured");
  const instagramAction = ({publication_schedule:'schedule',publication_release:'publish',instagram_cancel:'cancel',instagram_recheck:'recheck',publication_resolve:'resolve'} as Record<string,string>)[action];
  if (instagramAction) {
    return instagramRequest<T>({...payload,action:instagramAction});
  }
  const result = await supabase.rpc("app_marketing", {
    p_action: action,
    p_payload: payload,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
export function openTask(content: Content, tasks: Task[]): Task | undefined {
  return tasks.find(
    (t) =>
      t.status === "open" &&
      ((t.subject_table === "mos_content" && t.subject_id === content.id) ||
        (t.subject_table === "mos_content_rows" &&
          t.subject_id === content.row_id)),
  );
}
export function stepsFor(content: Content, versions: Version[]): Step[] {
  // Content created on the workspace workflow carries its own step snapshot;
  // older content keeps the path version it started with.
  const own = content.data.app_steps;
  if (Array.isArray(own) && own.length) return own as Step[];
  return (
    versions.find((v) => v.id === content.workflow_version_id)?.definition
      .metadata?.steps ?? []
  );
}
export function approved(content: Content, tasks: Task[]): boolean {
  return Boolean(content.data.app_approval) && !openTask(content, tasks);
}
export function overdue(
  content: Content,
  tasks: Task[],
  now = Date.now(),
): boolean {
  const task = openTask(content, tasks);
  const date = task?.due_at ?? content.due_at;
  return Boolean(task && date && Date.parse(date) < now);
}
export function publicationState(
  pub: Publication,
  execution?: Execution,
  now = Date.now(),
): string {
  if (pub.status === "published") return "published";
  if (pub.status === "cancelled") return "cancelled";
  if (
    execution?.status === "succeeded" &&
    execution.external_url &&
    execution.published_at
  )
    return "published";
  // A platform still processing the post leaves a note in bundle_error but no hold: the queue sets hold_reason on every real
  // failure (app_instagram_service, finish), and the server checks the post again by itself.
  const processing = execution?.status === "submitted" && !pub.hold_reason;
  if (pub.hold_reason || (pub.bundle_error && !processing) || ["blocked", "failed"].includes(execution?.status ?? "")) return "attention";
  // Handed over and waiting for its time: SCHEDULED at the partner service, WAITING on Wassel's own connection (runner.ts).
  if (execution?.status === 'submitted' && ['SCHEDULED', 'WAITING'].includes(pub.bundle_status ?? '') && pub.scheduled_at && Date.parse(pub.scheduled_at)>now) return 'scheduled';
  if (execution?.status === "processing" || execution?.status === "submitted")
    return "publishing";
  if (
    pub.hold_reason ||
    pub.bundle_error ||
    ["blocked", "failed"].includes(execution?.status ?? "") ||
    (pub.scheduled_at && Date.parse(pub.scheduled_at) < now)
  )
    return "attention";
  return pub.status === "scheduled" ? "scheduled" : "draft";
}
export interface ContentFilters {
  project: string;
  purpose: string;
  type: string;
  stage: string;
  owner: string;
  overdue: boolean;
  query: string;
}
export function filterContent(
  data: WorkspaceData,
  filters: ContentFilters,
  mine: boolean,
  user: string | null,
): Content[] {
  return data.content
    .filter((c) => {
      const t = openTask(c, data.tasks);
      const key =
        t?.step_key ?? (approved(c, data.tasks) ? "approved" : "unassigned");
      return (
        (!filters.project || c.project_id === filters.project) &&
        (!filters.purpose || c.purpose === filters.purpose) &&
        (!filters.type || c.content_type_id === filters.type) &&
        (!filters.stage || key === filters.stage) &&
        (!filters.owner ||
          (filters.owner === "unassigned"
            ? Boolean(t && !t.assignee_user_id)
            : t?.assignee_user_id === filters.owner)) &&
        (!filters.overdue || overdue(c, data.tasks)) &&
        (!mine || Boolean(t && t.assignee_user_id === user)) &&
        (!filters.query ||
          `${c.title} ${c.ref}`
            .toLocaleLowerCase()
            .includes(filters.query.toLocaleLowerCase()))
      );
    })
    .sort(
      (a, b) =>
        Number(overdue(b, data.tasks)) - Number(overdue(a, data.tasks)) ||
        b.created_at.localeCompare(a.created_at),
    );
}
