/**
 * What every designer job has to hand: the database, its job row, the heartbeat,
 * the company it designs for, its pictures, and one way to call the AI. Every
 * model call goes through `callRole`, which records each call in ai_usage, a
 * failed one included; a picture edit is recorded by ./fal.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { callRole, type AiContext, type JSONSchema, type RoleImage } from '../ai/index.js';
import { holdEstimateUsd, studioCall, type Effort } from '../ai/studioModels.js';
import { loadCompanyFacts } from '../studioWriter/context.js';
import { brandProblems, resolveBrand, type BrandCta, type BrandSettings } from '../studioWriter/core/index.js';
import { paletteFromBrand, type Palette } from './core/index.js';
import { getSharp } from './img.js';

export type JobKind = 'design_read' | 'design_build' | 'design_samples' | 'design_make';

export interface JobRow {
  id: string;
  kind: JobKind;
  design_id: string | null;
  input: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  requested_by_user_id: string | null;
}

/** A job stops at its next step when this is thrown: it was cancelled or swept. */
export class JobCancelled extends Error {
  constructor() { super('The job was cancelled.'); this.name = 'JobCancelled'; }
}

export interface Spend { usd: number; unknown: number }
export const newSpend = (): Spend => ({ usd: 0, unknown: 0 });
/** What the spend is worth saying: unknown stays unknown, never zero. */
export const spentUsd = (s: Spend): number | null => (s.usd === 0 && s.unknown > 0 ? null : Math.round(s.usd * 10_000) / 10_000);

export interface DesignerSettings { is_enabled: boolean; reader_model: string; builder_model: string; picture_edits_enabled: boolean }

export interface JobCtx {
  sb: SupabaseClient;
  job: JobRow;
  /** Injected in tests: the provider, never a different code path. */
  ai: AiContext;
  spend: Spend;
  /** Sets the job's stage and heartbeat; throws JobCancelled when the job no longer owns its row. */
  step(stage: string): Promise<void>;
  log(message: string): void;
}

export interface Ask {
  model: string;
  operation: string;
  system: string;
  user: string;
  images?: RoleImage[];
  schema: JSONSchema;
  maxTokens: number;
  /** Required on every call (ai-rethink RT-02): low for reading and checking, medium for writing. */
  effort: Effort;
}

/**
 * One structured model call, added to the job's spend. The designer's model switches
 * (config/studio-designer.json `modelSwitches`, all off) may move it to another model; its hold is
 * sized to the model it actually uses (RT-05).
 */
export async function ask<T>(ctx: Pick<JobCtx, 'ai' | 'spend'>, asked: Ask): Promise<T> {
  const pick = studioCall('designer', asked.operation, asked.model, asked.effort);
  const a: Ask = { ...asked, model: pick.model, effort: pick.effort };
  const res = await callRole<T>(
    { provider: 'anthropic', model: a.model, params: { max_tokens: a.maxTokens, effort: a.effort } },
    { system: a.system, user: a.user, schema: a.schema, ...(a.images?.length ? { images: a.images } : {}) },
    // Every call is the company's image design use: held, capped and billed under that feature (docs/ai-billing.md).
    { ...ctx.ai, trackAs: `designer_${a.operation}`, trackArea: 'marketing', trackFeature: 'image_design',
      estimateUsd: holdEstimateUsd(a.model, { ...a, images: a.images?.length ?? 0 }) },
  );
  if (typeof res.cost_usd === 'number') ctx.spend.usd += res.cost_usd;
  else ctx.spend.unknown += 1;
  return res.output;
}

export async function loadSettings(sb: SupabaseClient): Promise<DesignerSettings> {
  const { data, error } = await sb.from('mos_design_settings').select('is_enabled, reader_model, builder_model, picture_edits_enabled').eq('id', true).maybeSingle();
  if (error) throw new Error(`designer settings read failed: ${error.message}`);
  if (!data) throw new Error('designer settings row is missing');
  return data as DesignerSettings;
}

/* ── files ───────────────────────────────────────────────────────────────── */

/** Where the designer keeps what it draws: private, shown only through the endpoint's signed links. */
export const DESIGNER_BUCKET = 'studio-designer';

export interface FileBytes { bytes: Buffer; mime: string; width: number | null; height: number | null }

/** A `files` row's bytes, read with the service role. */
export async function downloadFile(sb: SupabaseClient, fileId: string): Promise<FileBytes> {
  const f = await sb.from('files').select('storage_bucket, storage_path, mime_type, width_px, height_px, archived_at').eq('id', fileId).maybeSingle();
  if (f.error) throw new Error(`file ${fileId} read failed: ${f.error.message}`);
  const row = f.data as { storage_bucket: string; storage_path: string; mime_type: string; width_px: number | null; height_px: number | null; archived_at: string | null } | null;
  if (!row) throw new Error(`file ${fileId} not found`);
  if (row.archived_at) throw new Error(`file ${fileId} is archived`);
  const d = await sb.storage.from(row.storage_bucket).download(row.storage_path);
  if (d.error || !d.data) throw new Error(`file ${fileId} download failed: ${d.error?.message ?? 'no data'}`);
  return { bytes: Buffer.from(await d.data.arrayBuffer()), mime: row.mime_type, width: row.width_px, height: row.height_px };
}

/** Stores a drawn picture in the designer's bucket; the path is what rows keep. */
export async function putPicture(sb: SupabaseClient, path: string, bytes: Buffer, mime: 'image/jpeg' | 'image/png' = 'image/jpeg'): Promise<string> {
  const u = await sb.storage.from(DESIGNER_BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
  if (u.error) throw new Error(`store ${path} failed: ${u.error.message}`);
  return path;
}

export async function getPicture(sb: SupabaseClient, path: string): Promise<Buffer> {
  const d = await sb.storage.from(DESIGNER_BUCKET).download(path);
  if (d.error || !d.data) throw new Error(`read ${path} failed: ${d.error?.message ?? 'no data'}`);
  return Buffer.from(await d.data.arrayBuffer());
}

/* ── the company ─────────────────────────────────────────────────────────── */

export interface DesignerBrand {
  nameAr: string;
  nameEn: string;
  website: string;
  ctas: BrandCta[];
  palette: Palette;
  /** The company's logo as the renderer draws it, with its own shape; null when Brand has none yet. */
  logo: { dataUri: string; aspect: number } | null;
}

/** The address as a footer shows it: no scheme, no trailing slash. */
export const shownDomain = (website: string): string => website.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');

/** Who the designer designs for. Throws when the company has no name yet; a missing logo is reported on each design. */
export async function loadDesignerBrand(sb: SupabaseClient): Promise<DesignerBrand> {
  const b = await sb.from('app_marketing_brand').select('*').eq('id', true).maybeSingle();
  if (b.error) throw new Error(`brand read failed: ${b.error.message}`);
  const settings = b.data as Partial<BrandSettings> | null;
  const brand = resolveBrand(settings, await loadCompanyFacts(sb));
  if (brandProblems(brand).length) throw new Error('set the company name in the Studio\'s Brand page first');
  let logo: DesignerBrand['logo'] = null;
  if (settings?.logo_file_id) {
    const f = await downloadFile(sb, settings.logo_file_id);
    const sharp = await getSharp();
    const m = await sharp(f.bytes).metadata();
    const aspect = m.width && m.height ? m.width / m.height : 2.5;
    // Drawn as the file is: an SVG stays sharp, a picture keeps its transparency.
    const mime = f.mime === 'image/svg+xml' || f.mime === 'image/png' || f.mime === 'image/webp' ? f.mime : 'image/png';
    const bytes = mime === f.mime ? f.bytes : await sharp(f.bytes).png().toBuffer();
    logo = { dataUri: `data:${mime};base64,${bytes.toString('base64')}`, aspect: Math.max(0.2, Math.min(12, aspect)) };
  }
  return { nameAr: brand.nameAr, nameEn: brand.nameEn, website: brand.website, ctas: brand.ctas, palette: paletteFromBrand(settings?.colors ?? []), logo };
}
