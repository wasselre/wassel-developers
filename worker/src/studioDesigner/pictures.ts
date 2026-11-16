/**
 * A project's own pictures: every image file attached to its record, read once
 * by the AI (what it shows, its light, whether it already carries words) and
 * kept per file in mos_design_picture_reads. A design only ever draws these.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readPicture, type PictureRead } from './ai.js';
import { downloadFile, type JobCtx } from './context.js';
import { smallJpeg } from './img.js';
import { studioModel } from '../ai/studioModels.js';

export interface ProjectPicture { fileId: string; role: string; width: number | null; height: number | null; read: PictureRead | null }

/** Main pictures first: a role that names the cover or the main picture, then galleries, then the rest. */
const roleRank = (role: string): number => (/hero|main|cover/i.test(role) ? 0 : /gallery|image|photo|render/i.test(role) ? 1 : 2);

export async function listProjectPictures(sb: SupabaseClient, projectId: string, limit = 40): Promise<ProjectPicture[]> {
  const links = await sb.from('file_links').select('file_id, role').eq('record_id', projectId).limit(400);
  if (links.error) throw new Error(`project pictures read failed: ${links.error.message}`);
  const roleOf = new Map<string, string>();
  for (const l of (links.data ?? []) as { file_id: string; role: string }[]) {
    const prev = roleOf.get(l.file_id);
    if (prev === undefined || roleRank(l.role) < roleRank(prev)) roleOf.set(l.file_id, l.role);
  }
  const ids = [...roleOf.keys()].slice(0, 300);
  if (!ids.length) return [];
  const files = await sb.from('files').select('id, mime_type, width_px, height_px, archived_at').in('id', ids);
  if (files.error) throw new Error(`project picture files read failed: ${files.error.message}`);
  const rows = ((files.data ?? []) as { id: string; mime_type: string; width_px: number | null; height_px: number | null; archived_at: string | null }[])
    .filter((f) => f.mime_type?.startsWith('image/') && f.mime_type !== 'image/svg+xml' && !f.archived_at);
  const reads = rows.length ? await sb.from('mos_design_picture_reads').select('file_id, read').in('file_id', rows.map((r) => r.id)) : { data: [], error: null };
  if (reads.error) throw new Error(`picture reads read failed: ${reads.error.message}`);
  const readOf = new Map(((reads.data ?? []) as { file_id: string; read: PictureRead }[]).map((r) => [r.file_id, r.read]));
  return rows
    .map((r) => ({ fileId: r.id, role: roleOf.get(r.id) ?? '', width: r.width_px, height: r.height_px, read: readOf.get(r.id) ?? null }))
    .sort((a, b) => roleRank(a.role) - roleRank(b.role))
    .slice(0, limit);
}

/** Reads up to `max` pictures not read yet and keeps each read. One unreadable picture never stops the rest. */
export async function ensureReads(ctx: Pick<JobCtx, 'sb' | 'ai' | 'spend'>, model: string, projectId: string, pics: ProjectPicture[], max = 16): Promise<ProjectPicture[]> {
  let n = 0;
  for (const p of pics) {
    if (p.read || n >= max) continue;
    n += 1;
    try {
      const f = await downloadFile(ctx.sb, p.fileId);
      p.read = await readPicture(ctx, model, await smallJpeg(f.bytes, 1024));
      const up = await ctx.sb.from('mos_design_picture_reads').upsert({ file_id: p.fileId, project_id: projectId, read: p.read, model: studioModel('designer', 'picture_read', model), updated_at: new Date().toISOString() });
      if (up.error) console.error(`[studio-designer] picture read cache write failed for ${p.fileId}: ${up.error.message}`);
    } catch (e) {
      // The picture is simply not offered; the job says how many it could use.
      console.error(`[studio-designer] picture ${p.fileId} could not be read:`, e instanceof Error ? e.message : e);
    }
  }
  return pics;
}

/**
 * The pictures that suit a profile, best first: of a subject it asks for, sharp, without words of their own, bright
 * when it needs bright, the whole building in view. A picture of another subject is never offered.
 */
export function picturesFor(pics: ProjectPicture[], subjects: readonly string[], bright: boolean): ProjectPicture[] {
  const wanted = subjects.length ? subjects : ['exterior', 'facade'];
  // 'night' is a picture's light, not what it shows.
  const rank = (r: PictureRead) => { const k = wanted.indexOf(r.kind); return k >= 0 ? k : r.light === 'night' ? wanted.indexOf('night') : -1; };
  const score = (p: ProjectPicture) => {
    const r = p.read!;
    let v = r.quality * 10 + (30 - rank(r) * 5);
    if (r.has_text || r.is_finished_ad) v -= 25;
    if (bright && !r.bright) v -= 20;
    if (r.building_complete) v += 5;
    return v;
  };
  return pics.filter((p) => p.read && rank(p.read) >= 0 && p.read.quality >= 2).sort((a, b) => score(b) - score(a));
}
