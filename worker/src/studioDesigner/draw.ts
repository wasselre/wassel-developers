/**
 * Drawing one design: a profile's settings become a layout, the words and the
 * verified facts fill it, the company's colours and logo dress it, and every size
 * is drawn, checked and fixed. Review, then fix (the owner's rule, 2026-11-03):
 * nobody can know before drawing whether the words land on the building, so a
 * design is drawn, checked, and the one thing wrong is fixed (shorter lines, a
 * soft band behind faint words, more sky above the building), never thrown away.
 */
import { createHash } from 'node:crypto';
import {
  blankStyleParts, compileDesignProfile, composeFormat, factItemsFrom, FORMATS, reflow,
  type Composition, type CompositionMeta, type CreativeCopy, type DesignSettings, type FormatKey, type Issue, type StyleCardDefinition, type StyleParts,
} from './core/index.js';
import type { CardDraft } from '../studioWriter/core/index.js';
import type { ProjectFacts } from '../studioWriter/facts.js';
import { locateBuilding } from './ai.js';
import { BuildingFinder, cardKeepsWordsOff, cardSkyRules } from './buildingCheck.js';
import { checkRendered, repairStep, worstSeverity, type RenderedCheck } from './checks.js';
import { putPicture, shownDomain, type DesignerBrand, type DesignerSettings, type JobCtx } from './context.js';
import { toJpeg } from './img.js';
import { ImageCache, imageIdsOf, Renderer, workerAssets } from './render.js';
import { skyNeed, SkyFixer } from './skyRoom.js';

/** Most a design's picture edits may cost; past it the words stay flagged for a person. */
export const SKY_CAP_USD = 0.2;

export interface ProfileVersionRow {
  profile_id: string; version: number; settings: DesignSettings; directions: Record<string, { ar?: string; en?: string }>;
  summary_ar: string; summary_en: string;
}

/** A profile version as the composer reads it: one layout (and a features slide when asked). */
export function profileCard(v: ProfileVersionRow, names: { ar: string; en: string }): StyleCardDefinition {
  const parts: StyleParts = blankStyleParts();
  for (const [k, d] of Object.entries(v.directions ?? {})) {
    if (k in parts) parts[k as keyof StyleParts] = { ...parts[k as keyof StyleParts], direction_ar: d?.ar ?? '', direction_en: d?.en ?? '' };
  }
  const c = compileDesignProfile(v.settings, parts, names);
  return { key: `profile-${v.profile_id}`, version: v.version, status: 'draft', name_ar: names.ar, name_en: names.en, summary_ar: v.summary_ar, summary_en: v.summary_en, examples: [], ...c };
}

const STATUS_AR: Record<ProjectFacts['readiness'], string> = { off_plan: 'على الخارطة', ready: 'جاهز للسكن', unknown: '', conflict: '' };
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });

/** The words a design draws: the writer's approved words when there are some, the project's facts otherwise. */
export function copyFor(brand: DesignerBrand, facts: ProjectFacts, words: Pick<CardDraft, 'headline' | 'sub' | 'benefits' | 'caption'> | null): CreativeCopy {
  const by = new Map(facts.facts.filter((f) => f.claimable !== false).map((f) => [f.key, f]));
  const price = by.get('price_from')?.value;
  const location = by.get('location')?.rendered ?? '';
  return {
    project: facts.projectName,
    status: STATUS_AR[facts.readiness] || undefined,
    location: location || undefined,
    headline: words?.headline?.trim() || facts.projectName,
    sub: words?.sub?.trim() || undefined,
    benefits: (words?.benefits ?? []).filter(Boolean),
    benefitsAsLines: true,
    ...(typeof price === 'number' && price > 0 ? { priceLabel: 'تبدأ الأسعار من', price: fmt(price), currency: 'ر.س' } : {}),
    cta: brand.ctas[0]?.ar ?? '',
    domain: shownDomain(brand.website) || undefined,
    caption: words?.caption ?? '',
    facts: factItemsFrom(facts.facts),
  };
}

export interface DrawnFormat {
  format: FormatKey;
  /** Where the drawn picture is, in the designer's bucket. */
  path: string;
  width: number;
  height: number;
  picture_file_id: string;
  verdict: 'pass' | 'warn' | 'fail';
  issues: Issue[];
  repairs: string[];
  composition: Composition;
}

/** What one job draws with: one browser, the job's pictures, and the building finder and sky fixer when they apply. */
export class DrawKit {
  readonly images: ImageCache;
  readonly renderer = new Renderer();
  private finder: BuildingFinder;

  constructor(private ctx: Pick<JobCtx, 'sb' | 'ai' | 'spend'>, private settings: DesignerSettings, readonly brand: DesignerBrand, private entity: { kind: string; id: string }) {
    this.images = new ImageCache(ctx.sb);
    this.finder = new BuildingFinder((image) => locateBuilding(ctx, settings.reader_model, image), this.images);
  }

  /** The sky fixer for a profile's picture rules, or none when picture edits are off or the profile forbids them. */
  private skyFor(imagery: unknown): SkyFixer | undefined {
    const rules = cardSkyRules(imagery);
    if (!rules.allowed || !this.settings.picture_edits_enabled || !process.env.FAL_KEY?.trim()) return undefined;
    return SkyFixer.forDesign(this.ctx.sb, this.ctx.spend, SKY_CAP_USD, this.images, imagery, this.entity, rules.minScale);
  }

  async close(): Promise<void> { await this.renderer.close(); }

  /** Composes, draws, checks and fixes one size, then stores it at `path`. */
  async draw(card: StyleCardDefinition, f: FormatKey, copy: CreativeCopy, pictureFileId: string, purpose: 'paid' | 'organic', path: string): Promise<DrawnFormat> {
    const layout = card.layouts[0]!;
    const { composition, meta } = composeFormat(card, layout.key, f, {
      copy, images: [{ fileId: pictureFileId, provenance: 'photo' }], purpose, palette: this.brand.palette, logoAspect: this.brand.logo?.aspect,
    });
    await this.images.ensure(imageIdsOf(composition));
    const imagery = card.parts.imagery?.settings;
    const out = await this.renderFormat(composition, meta, 2, { strict: cardKeepsWordsOff(imagery), sky: this.skyFor(imagery) });
    const issues = [...out.check.issues];
    if (!this.brand.logo) {
      issues.push({ code: 'logo_not_set', severity: 'warning', format: f,
        message_ar: 'لم يُرفع شعار الشركة في صفحة الهوية، فمكانه فارغ.', message_en: 'The company has no logo in Brand yet, so its place is empty.' });
    }
    const jpeg = await toJpeg(out.png, 90, 2400);
    await putPicture(this.ctx.sb, path, jpeg);
    return {
      format: f, path, width: FORMATS[f].width, height: FORMATS[f].height,
      picture_file_id: imageIdsOf(out.composition)[0] ?? pictureFileId,
      verdict: worstSeverity(issues), issues, repairs: out.repairs, composition: out.composition,
    };
  }

  private async heights(comp: Composition): Promise<Record<string, number>> {
    const m = await this.renderer.measure(comp, workerAssets(this.images, this.brand.logo?.dataUri ?? null));
    const heights: Record<string, number> = {};
    for (const e of m.measure.elements) if ((e.kind === 'text' || e.kind === 'facts') && e.blockH) heights[e.id] = e.blockH;
    return heights;
  }

  /** Draw, check, repair up to `repairs` times; then, when main words sit on the building, give the picture more sky once and draw again. */
  async renderFormat(comp: Composition, meta: CompositionMeta | undefined, repairs: number, words: { strict: boolean; sky?: SkyFixer }):
    Promise<{ composition: Composition; png: Buffer; check: RenderedCheck; repairs: string[] }> {
    const assets = workerAssets(this.images, this.brand.logo?.dataUri ?? null);
    let current = comp;
    const did: string[] = [];
    // The pictures never move in re-flow or repair, so the building is placed once.
    const placed = await this.finder.place(comp);
    const building = { placed: placed.buildings, strict: words.strict };
    if (meta) current = reflow(current, meta, await this.heights(current));
    let out = await this.renderer.render(current, assets);
    let check = await checkRendered(current, out.measure, out.png, building);
    for (let i = 0; i < repairs && (check.overflow.length || check.collisions.length || check.lowContrast.length); i++) {
      const r = repairStep(current, check);
      if (!r) break;
      did.push(...r.did);
      current = r.comp;
      if (meta) current = reflow(current, meta, await this.heights(current));
      out = await this.renderer.render(current, assets);
      check = await checkRendered(current, out.measure, out.png, building);
    }
    if (placed.issues.length) check = { ...check, issues: [...check.issues, ...placed.issues] };
    const need = words.sky ? skyNeed(current, out.measure, placed.buildings, check.issues) : null;
    if (need && words.sky) {
      const rect = placed.buildings.find((b) => b.elementId === need.elementId)!.rect;
      let reason: string;
      try {
        const fixed = await words.sky.give(comp, need, rect);
        if (!('reason' in fixed)) {
          this.finder.know(fixed.fileId, fixed.spot, fixed.natural);
          const again = await this.renderFormat(fixed.comp, meta, repairs, { strict: words.strict });
          const down = Math.round(fixed.plan.shift * 100), size = Math.round(fixed.plan.scale * 100);
          const note: Issue = {
            code: 'sky_added', severity: 'warning', format: comp.format, elementId: need.elementId,
            message_ar: 'أُضيفت سماء أعلى الصورة ليبقى الكلام خارج المبنى — راجع السماء الجديدة.',
            message_en: `The picture got more sky so the words stay off the building (moved down ${down}%, ${size}% of its size); check the new sky.`,
          };
          return { ...again, check: { ...again.check, issues: [...again.check.issues, note] }, repairs: [...did, `more sky: down ${down}%, ${size}% size, drift ${fixed.drift}`, ...again.repairs] };
        }
        reason = fixed.reason;
      } catch (e) {
        // The design is kept with the words still flagged; the person sees why no sky was added.
        console.error(`[studio-designer] more sky failed for ${comp.format}`, e);
        reason = `the picture edit failed: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`;
      }
      did.push(`no more sky: ${reason}`);
      check = { ...check, issues: [...check.issues, { code: 'sky_not_added', severity: 'warning', format: comp.format, elementId: need.elementId,
        message_ar: 'تعذّر إبعاد الكلام عن المبنى بإضافة سماء — يحتاج قرارك.', message_en: `More sky could not move the words off the building: ${reason}.` }] };
    }
    return { composition: current, png: out.png, check, repairs: did };
  }
}

/** A stable short name for a stored picture. */
export const shortHash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12);
