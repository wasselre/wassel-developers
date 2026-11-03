/**
 * The Website workspace's calls (docs/website.md). Every read and write is
 * app_site_admin, which checks the person's website permissions; the site's files go
 * to the public company-site bucket under site/, which only the site's builders may
 * write. Photos are resized in the browser, each with a small copy for cards and phones.
 */
import { v4 as uuid } from 'uuid';
import { supabase } from '@/lib/supabase';
import { COMPANY_PUBLIC_BUCKET } from '@/lib/companyProfile/format';
import { SITE_BUCKET } from '@/lib/site/host';
import type { Block, LeadKind, LinkRef, PageKind, PageSettings } from '@/lib/site/blocks';
import type { SiteLang, SiteTags } from '@/lib/site/settings';
import type { Scope } from '@/lib/access/types';
import type { PageDetail, ProjectDetail, SiteData } from '../../../api/_lib/site/types';

export interface BookingSettings {
  enabled: boolean;
  days: Record<string, Array<[string, string]>>;
  slot_minutes: number;
  capacity: number;
  notice_hours: number;
  horizon_days: number;
  closed: string[];
  place: { ar: string; en: string };
}
export interface OwnersSettings { enabled: boolean; payments?: boolean; documents?: boolean; progress?: boolean; requests?: boolean; welcome?: { ar: string; en: string } }

export interface SiteSettings {
  published: boolean;
  published_at: string | null;
  domains: string[];
  primary_domain: string;
  tags: SiteTags;
  booking: BookingSettings;
  reservations: 'off' | 'request';
  owners: OwnersSettings;
  analytics: boolean;
  version: number;
  updated_at: string;
}

export interface DraftState { data: Record<string, unknown>; version: number; updated_at: string }

export interface PageRow {
  id: string;
  kind: PageKind;
  slug: string;
  title_ar: string;
  title_en: string;
  enabled: boolean;
  sort: number;
  version: number;
  updated_at: string;
  settings: PageSettings;
  /** In the list: how many blocks; from page_get: the blocks. */
  blocks: number | Block[];
  seo?: Record<string, string>;
}

export interface ProjectPage {
  project_id: string;
  slug: string;
  enabled: boolean;
  sort: number;
  name_ar: string;
  name_en: string;
  summary_ar: string;
  summary_en: string;
  seo_title_ar: string;
  seo_title_en: string;
  seo_description_ar: string;
  seo_description_en: string;
  cover_image: string | null;
  gallery: string[];
  price_display: 'default' | 'unit' | 'range' | 'hidden';
  blocks?: Block[] | null;
  arranged?: boolean;
  version: number;
  updated_at?: string;
}

export interface WebsiteProject { project_id: string; project_name: string; units: number; available: number; has_location: boolean; site: ProjectPage | null }

export interface Change { item: 'site' | 'page' | 'project'; id?: string; kind?: PageKind; title?: { ar: string; en: string }; slug?: string; change: 'added' | 'changed' | 'removed' }

export interface WebsiteState {
  settings: SiteSettings;
  draft: DraftState;
  company: { name_ar: string; name_en: string; logo_path: string | null; primary_color: string; phone: string; email: string; registration: string; address_ar: string; address_en: string } | null;
  pages: PageRow[];
  projects: WebsiteProject[];
  live: { id: number; publish_at: string; note: string | null; by: string | null } | null;
  scheduled: Array<{ id: number; publish_at: string; note: string | null }>;
  changes: Change[];
  redirects: number;
  review: number | null;
  can: {
    content: boolean; design: boolean; news: boolean; campaigns: boolean; publish: boolean; settings: boolean; booking: boolean;
    leads: Scope; leads_manage: boolean; analytics: boolean; owners: boolean; owner_requests: Scope; upload: boolean;
  };
}

export interface Release { id: number; publish_at: string; created_at: string; note: string | null; changes: Change[]; cancelled_at: string | null; restored_from: number | null; by: string | null }

export interface MediaItem { path: string; kind: 'image' | 'doc' | 'video'; name: string; alt_ar: string; alt_en: string; bytes: number | null; width: number | null; height: number | null; created_at: string }

export interface SiteLink { code: string; label: string; target: LinkRef; utm: Record<string, string>; active: boolean; hits: number; last_hit_at: string | null; created_at: string }

export type LeadStatus = 'received' | 'in_sales' | 'needs_review' | 'spam';
export interface SiteLead {
  id: string; created_at: string; kind: LeadKind; name: string; phone: string; email?: string; message?: string; preferred_time?: string;
  visit_at?: string; fields?: Record<string, string>; lang: SiteLang; page_path?: string; landing_path?: string; referrer?: string;
  attribution?: Record<string, string>; source?: string; campaign?: string; document?: string; consent_marketing?: boolean; status: LeadStatus;
  error?: string; client_id?: string; client_name?: string; task_id?: string; project_id?: string; project_name?: string; unit_id?: string; unit_code?: string; handled_at?: string;
}

export interface OwnerRequest {
  id: string; created_at: string; updated_at: string; category: 'maintenance' | 'snag' | 'question' | 'documents' | 'other'; message: string;
  status: 'open' | 'in_progress' | 'done' | 'cancelled'; reply?: string; client_id: string; client_name?: string; client_phone?: string; project_name?: string; unit_code?: string; task_id?: string;
}

export interface Analytics {
  days: number;
  since: string;
  totals: { views: number; visits: number; whatsapp: number; calls: number; downloads: number; shares: number; favorites: number; tours: number };
  requests: { total: number; visit: number; reservation: number; brochure: number; clients: number };
  funnel: { appointments: number; reservations: number };
  daily: Array<{ date: string; views: number; visits: number; requests: number }>;
  sources: Array<{ source: string; visits: number; requests: number }>;
  campaigns: Array<{ campaign: string; visits: number; requests: number }>;
  pages: Array<{ path: string; views: number }>;
  projects: Array<{ project_id: string; name: string; views: number; requests: number }>;
  units: Array<{ unit_id: string; code: string; views: number }>;
  devices: Record<string, number>;
  countries: Array<{ country: string; visits: number }>;
  languages: Record<string, number>;
}

export interface PreviewData { site: SiteData; page: PageDetail | null; project: ProjectDetail | null }

async function call<T>(action: string, p: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('app_site_admin', { p_action: action, p });
  if (error) throw new Error(error.message);
  return data as T;
}

// ---------------------------------------------------------------- files
/** Photos are resized in the browser before upload: the site stays fast and phones load the small copy. */
const MAX_BYTES = 2 * 1024 * 1024;

async function toWebp(file: Blob, edges: readonly (readonly [number, number])[]): Promise<{ blob: Blob; width: number; height: number }> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('unsupported_type');
  const bitmap = await createImageBitmap(file);
  try {
    for (const [edge, quality] of edges) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const g = canvas.getContext('2d');
      if (!g) throw new Error('This browser cannot prepare images.');
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (blob && blob.size <= MAX_BYTES) return { blob, width: canvas.width, height: canvas.height };
    }
  } finally {
    bitmap.close();
  }
  throw new Error('too_large');
}

async function put(path: string, blob: Blob, contentType: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { error } = await supabase.storage.from(SITE_BUCKET).upload(path, blob, { contentType, upsert: false, cacheControl: '31536000' });
  if (error) throw new Error(error.message);
}

async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const websiteApi = {
  get: () => call<WebsiteState>('get'),

  pageGet: (key: { id: string } | { kind: PageKind }) => call<{ page: (PageRow & { blocks: Block[]; seo: Record<string, string> }) | null }>('page_get', key),
  pageSave: (page: Partial<Omit<PageRow, 'blocks'>> & { blocks?: Block[]; seo?: Record<string, string> }, version?: number) =>
    call<{ page: PageRow & { blocks: Block[] } }>('page_save', { page, version }),
  pageDelete: (id: string, version: number) => call<{ deleted: string }>('page_delete', { id, version }),
  siteSave: (draft: Record<string, unknown>, version: number) => call<{ draft: DraftState }>('site_save', { draft, version }),
  projectGet: (projectId: string) => call<{ site: ProjectPage | null }>('project_get', { project_id: projectId }),
  projectSave: (projectId: string, version: number | null, site: Partial<ProjectPage>) => call<{ site: ProjectPage }>('project_save', { project_id: projectId, version, site }),

  publish: (note: string, publishAt?: string) => call<{ release: Release }>('publish', { note, publish_at: publishAt }),
  rollback: (releaseId: number, note = '') => call<{ release: Release }>('rollback', { release_id: releaseId, note }),
  cancelRelease: (releaseId: number) => call<{ release: Release }>('cancel_release', { release_id: releaseId }),
  restore: (item: { item: Change['item']; id?: string }) => call<{ restored: unknown }>('restore', { item }),
  setOnline: (version: number, published: boolean) => call<{ published: boolean; version: number }>('set_online', { version, published }),
  releases: (before?: number) => call<{ releases: Release[]; live: number | null }>('releases', { before, limit: 30 }),

  settingsSave: (version: number, settings: Partial<Pick<SiteSettings, 'domains' | 'primary_domain' | 'tags' | 'analytics'>>) => call<{ settings: SiteSettings }>('settings_save', { version, settings }),
  bookingSave: (version: number, settings: Partial<Pick<SiteSettings, 'booking' | 'reservations'>>) => call<{ settings: SiteSettings }>('booking_save', { version, settings }),
  ownersSave: (version: number, owners: OwnersSettings) => call<{ settings: SiteSettings }>('owners_save', { version, settings: { owners } }),

  previewData: (o: { page?: unknown; projectId?: string } = {}) => call<PreviewData>('preview_data', { page: o.page, project_id: o.projectId }),
  analytics: (days: number) => call<Analytics>('analytics', { days }),

  mediaList: (kind?: MediaItem['kind'], before?: MediaItem) => call<{ media: MediaItem[] }>('media_list', { kind, limit: 60, ...(before ? { before_at: before.created_at, before_path: before.path } : {}) }),
  mediaUpdate: (path: string, patch: Partial<Pick<MediaItem, 'name' | 'alt_ar' | 'alt_en'>>) => call<{ media: MediaItem }>('media_update', { path, ...patch }),
  async mediaDelete(item: MediaItem): Promise<void> {
    if (!supabase) throw new Error('Supabase is not configured');
    const paths = [item.path, ...(item.kind === 'image' && item.path.endsWith('.webp') ? [item.path.replace(/\.webp$/, '-sm.webp')] : [])];
    const { error } = await supabase.storage.from(SITE_BUCKET).remove(paths);
    if (error) throw new Error(error.message);
    await call('media_delete', { path: item.path });
  },

  /** A photo: the full copy (up to 2000 px) and a small one (800 px) beside it. */
  async uploadImage(file: File): Promise<MediaItem> {
    const id = uuid();
    const full = await toWebp(file, [[2000, 0.82], [1600, 0.75], [1280, 0.7]]);
    const small = await toWebp(file, [[800, 0.78], [640, 0.7]]);
    const path = `site/${id}.webp`;
    // The small copy first: a photo whose full copy exists always has its small one.
    await put(`site/${id}-sm.webp`, small.blob, 'image/webp');
    await put(path, full.blob, 'image/webp');
    return (await call<{ media: MediaItem }>('media_add', { path, kind: 'image', name: file.name.slice(0, 200), bytes: full.blob.size, width: full.width, height: full.height })).media;
  },

  /** A PDF (brochures, plans) or an MP4 video, as it is. */
  async uploadFile(file: File): Promise<MediaItem> {
    const kind = file.type === 'application/pdf' ? 'doc' : file.type === 'video/mp4' ? 'video' : null;
    if (!kind) throw new Error('unsupported_type');
    if (file.size > 50 * 1024 * 1024) throw new Error('too_large');
    const path = `site/${kind === 'doc' ? 'doc' : 'vid'}/${uuid()}.${kind === 'doc' ? 'pdf' : 'mp4'}`;
    await put(path, file, file.type);
    return (await call<{ media: MediaItem }>('media_add', { path, kind, name: file.name.slice(0, 200), bytes: file.size })).media;
  },

  mediaUrl(path: string | null | undefined): string | null {
    if (!path || !supabase) return null;
    return supabase.storage.from(SITE_BUCKET).getPublicUrl(path).data.publicUrl;
  },
  mediaBase(): string {
    if (!supabase) return '';
    return supabase.storage.from(SITE_BUCKET).getPublicUrl('x').data.publicUrl.replace(/x$/, '');
  },
  storageBase(): string {
    if (!supabase) return '';
    return supabase.storage.from(COMPANY_PUBLIC_BUCKET).getPublicUrl('x').data.publicUrl.replace(/x$/, '');
  },

  redirects: (after = '') => call<{ redirects: Array<{ from_path: string; to_path: string; hits: number; last_hit_at: string | null; created_at: string }> }>('redirects', { after, limit: 1000 }),
  saveRedirects: (upsert: Array<{ from: string; to: string }>, remove: string[] = []) => call<{ saved: number; total: number }>('redirects_save', { upsert, delete: remove }),

  links: () => call<{ links: SiteLink[] }>('links'),
  linkSave: (link: Pick<SiteLink, 'code' | 'label' | 'target' | 'utm' | 'active'>, oldCode?: string) => call<{ link: SiteLink }>('link_save', { link, old_code: oldCode }),
  linkDelete: (code: string) => call<{ deleted: string }>('link_delete', { code }),

  leads: (o: { status?: LeadStatus | ''; kind?: LeadKind | ''; before?: SiteLead | null; limit?: number } = {}) => call<{ leads: SiteLead[] }>('leads', {
    status: o.status || '', kind: o.kind || '', limit: o.limit ?? 50, ...(o.before ? { before_at: o.before.created_at, before_id: o.before.id } : {}),
  }),
  retryLead: (id: string) => call<{ status: LeadStatus }>('lead_retry', { id }),
  markSpam: (id: string, spam: boolean) => call<{ status: LeadStatus }>('lead_spam', { id, spam }),

  ownerRequests: (o: { status?: OwnerRequest['status'] | ''; before?: OwnerRequest | null } = {}) => call<{ requests: OwnerRequest[] }>('owner_requests', {
    status: o.status || '', limit: 50, ...(o.before ? { before_at: o.before.created_at, before_id: o.before.id } : {}),
  }),
  ownerRequestUpdate: (id: string, patch: { status?: OwnerRequest['status']; reply?: string }) => call<{ request: OwnerRequest }>('owner_request_update', { id, ...patch }),
  ownerPreview: () => call<{ owner: unknown; owners: number; signed_in: number }>('owner_preview', {}),

  /** A signed preview address on this app (/site/…), valid for 30 minutes. */
  async previewLink(lang: SiteLang, path?: string): Promise<string> {
    const res = await fetch('/api/site', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ action: 'preview_link', lang, path }),
    });
    const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !body.url) throw new Error(body.error ?? `Preview failed (${res.status})`);
    return body.url;
  },
};

export type WebsiteApi = typeof websiteApi;
