/**
 * The Content section's reads and writes in the browser (docs/marketing/content.md). Reads are the database's own
 * readers, each behind its permission and filtered by marketing client (the chosen one, or every client the person
 * sees). Writes that start AI work go through /api/marketing-studio, which checks the action's permission and that
 * every record it names is of a client the person sees.
 */
import { supabase } from '@/lib/supabase';
import { writerApi } from '@/lib/studioWriter/client';

export type PackagePart = 'text' | 'design' | 'brochure';
export interface PackageAttention { part: PackagePart; code: string; ar: string; en: string }
export interface PackageRow {
  id: string; client_id: string; project_id: string; project_name: string | null; campaign_id: string | null;
  title: string; idea: string | null; goals: string[]; cta: string | null; purpose: 'paid' | 'organic'; parts: PackagePart[];
  formats: string[]; brochure_orientation: 'portrait' | 'landscape'; brochure_language: 'ar' | 'ar_en';
  writing_profile_id: string | null; design_profile_id: string | null; brochure_profile_id: string | null;
  replaces: { kind: MaterialKind; id: string; flag_id?: string; note?: string } | null;
  attention: PackageAttention[] | null; content_id: string | null; created_by: string | null; created_at: string; updated_at: string;
  card: { id: string; step: 'brief' | 'writing' | 'words' | 'approved'; attention: string | null; content_id: string | null; archived: boolean } | null;
  design: { id: string; step: 'brief' | 'drawing' | 'review' | 'approved'; attention: string | null; content_id: string | null; drawn: number; archived: boolean } | null;
  brochure: { id: string; status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled'; no: number; released: boolean; error: string | null } | null;
  flags: number;
}

export type MaterialKind = 'post' | 'words' | 'design' | 'brochure' | 'campaign';
export type FlagReason = 'price_changed' | 'rent_price_changed' | 'type_sold_out';
export type FlagState = 'open' | 'preparing' | 'ready' | 'updated' | 'still_true' | 'dismissed';
export interface FlagChange { at?: string; unit_id?: string; before?: Record<string, unknown> | null; after?: Record<string, unknown> | null }
export interface MaterialFlag {
  id: string; client_id: string; project_id: string; project_name: string | null; material_kind: MaterialKind; material_id: string;
  title: string | null; reason: FlagReason; unit_type: string | null; changes: FlagChange[]; change_count: number;
  first_at: string; last_at: string; state: FlagState; update_package_id: string | null; note: string | null;
  decided_by: string | null; decided_at: string | null;
}
export interface MaterialFlags { open: number; flags: MaterialFlag[] }

export type StyleKind = 'writing' | 'design' | 'brochure';
export interface StyleRow { id: string; client_id: string; name_ar: string; name_en: string; status: string; approved_version?: number | null; updated_at: string }
export interface ClientStyles { id: string; is_default: boolean; writing: string | null; design: string | null; brochure: string | null }
export interface StylesOverview { clients: ClientStyles[]; writing: StyleRow[]; design: StyleRow[]; brochure: StyleRow[] }

export interface AssetVersion {
  id: string; title: string | null; parent_id: string | null; edit: Record<string, unknown> | null; kind: string; url: string | null;
  thumb_url: string | null; file_id: string | null; width: number | null; height: number | null; created_by: string | null; created_at: string; archived: boolean;
}
export interface AssetUse {
  kind: 'post' | 'publication' | 'approval'; id: string; title: string | null; asset_id: string; role?: string; platform?: string;
  status?: string; current: boolean; at: string;
}
export interface AssetUsage { asset_id: string; root_id: string; versions: AssetVersion[]; used_in: AssetUse[] }
export interface FileAsset { id: string; kind: string; project_id: string | null; parent_id: string | null; edit: Record<string, unknown> | null; client_id: string; archived: boolean; children: number }

/** The edits the picture editor makes: classical adjustments of the original's own pixels, nothing painted in. */
export interface PictureEdit { light: number; contrast: number; warmth: number; saturation: number; angle: number; auto?: boolean }

export interface NewPackage {
  project_id: string; title: string; idea?: string; parts: PackagePart[]; goals: string[]; cta?: string; purpose?: 'paid' | 'organic';
  formats?: string[]; brochure_orientation?: 'portrait' | 'landscape'; brochure_language?: 'ar' | 'ar_en';
}

const db = () => {
  if (!supabase) throw new Error('Backend is not configured.');
  return supabase;
};
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await db().rpc(fn, args);
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data as T;
}

/** A project filter from the address: only a project id narrows the list; anything else (a hand-typed «all») means every project. */
export const projectOf = (id: string | null | undefined): string | null => (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null);

export const contentApi = {
  packages: (clientId: string | null, projectId: string | null) => rpc<PackageRow[]>('app_mkt_packages', { p_client: clientId, p_project: projectOf(projectId), p_id: null }),
  flags: (clientId: string | null, projectId: string | null, openOnly = true) =>
    rpc<MaterialFlags>('app_mkt_material_flags', { p_client: clientId, p_project: projectOf(projectId), p_open_only: openOnly }),
  styles: (clientId: string | null) => rpc<StylesOverview>('app_mkt_styles', { p_client: clientId }),
  setDefaultStyle: (clientId: string, kind: StyleKind, profileId: string | null) =>
    rpc<{ profile_id: string | null }>('app_mkt_style_default_set', { p_client: clientId, p_kind: kind, p_profile: profileId }),
  assetOfFile: (fileId: string) => rpc<FileAsset | null>('app_mkt_asset_of_file', { p_file: fileId }),
  usage: (assetId: string) => rpc<AssetUsage>('app_mkt_asset_usage', { p_asset: assetId }),
  addVersion: (sourceId: string, fileId: string, edit: PictureEdit) =>
    rpc<{ id: string; parent_id: string }>('app_mkt_asset_version_add', { p_source: sourceId, p_file: fileId, p_edit: edit }),

  createPackage: (p: NewPackage) => writerApi.act<{ id: string; attention: PackageAttention[] }>('package_create', { ...p }),
  advancePackage: (packageId: string, styles: Partial<Record<'writing_profile_id' | 'design_profile_id' | 'brochure_profile_id', string>> = {}) =>
    writerApi.act<{ id: string; attention: PackageAttention[] }>('package_advance', { package_id: packageId, ...styles }),
  archivePackage: (packageId: string) => writerApi.act('package_archive', { package_id: packageId }),
  prepareUpdate: (flagId: string, goals?: string[]) => writerApi.act<{ package_id: string; attention: PackageAttention[] }>('flag_prepare', goals?.length ? { flag_id: flagId, goals } : { flag_id: flagId }),
  decideFlag: (flagId: string, decision: 'still_true' | 'dismissed', note?: string) =>
    writerApi.act('flag_decide', { flag_id: flagId, decision, note: note ?? null }),
  /** Calls back when a package's parts change (the packages themselves are read only through their reader). */
  subscribe: (onChange: () => void) => writerApi.subscribe(['mos_writing_cards', 'mos_designs', 'mos_brochures'], onChange),
};
