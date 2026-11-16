/**
 * The Studio's model settings for the writer, the designer and the brochures (Marketing V1 P5,
 * ai-rethink.md RT-02, RT-04 and RT-05).
 *
 * - Effort (RT-02): every call names its effort. Reading and checking run at `low`, writing at
 *   `medium`; the calls that already chose `high` keep it until an evaluation says otherwise.
 * - Model switches (RT-04): each lane's capability file (config/studio-*.json `modelSwitches`) lists
 *   the moves ai-rethink.md proposes, every one `enabled: false`. While a switch is off the call uses
 *   the model the company's settings name, exactly as before. A switch is turned on only after the
 *   owner approves a small paid test on real examples (ai-rethink.md R8).
 * - Holds (RT-05): the AI budget hold for a call is its prompt and `max_tokens` at the price of the
 *   model actually used, so a Haiku call does not hold what an Opus call would.
 *
 * Nothing here calls a model.
 */
import { readFileSync } from 'node:fs';
import { priceFor, round6 } from './pricing.js';

export type Effort = 'low' | 'medium' | 'high';
export type StudioLane = 'writer' | 'designer' | 'brochures';

export interface ModelSwitch {
  enabled: boolean;
  /** The lane's operations this switch moves (the `operation` each call passes). */
  operations: string[];
  model: string;
  effort: Effort;
  /** For people: what has to happen before it is switched on. */
  approval?: string;
}
export type ModelSwitches = Record<string, ModelSwitch>;

/** Each lane's capability file, beside the other config files. */
export const LANE_CONFIG: Readonly<Record<StudioLane, string>> = Object.freeze({
  writer: 'studio-writer.json',
  designer: 'studio-designer.json',
  brochures: 'studio-brochures.json',
});

/**
 * The effort each operation sends while no switch applies. Reading and checking: low. Writing:
 * medium. `high` stays where the lane chose it before (profile learning and the brochure write).
 */
export const STUDIO_EFFORT: Readonly<Record<StudioLane, Readonly<Record<string, Effort>>>> = Object.freeze({
  writer: Object.freeze({
    profile_describe: 'low', profile_group: 'high', profile_build: 'high', profile_arabic: 'medium',
    write: 'medium', fact_check: 'low',
  }),
  designer: Object.freeze({
    picture_read: 'low', building_check: 'low', design_read: 'low', design_group: 'high', design_build: 'high',
  }),
  brochures: Object.freeze({
    page_read: 'low', digest: 'low', writing_types: 'high', page_types: 'high', profile_build: 'high',
    picture_read: 'low', write: 'high', fix_numbers: 'medium',
  }),
});

/* ── the switches ────────────────────────────────────────────────────────── */

const overrides = new Map<StudioLane, ModelSwitches>();
const loaded = new Map<StudioLane, ModelSwitches>();

const EFFORTS: readonly string[] = ['low', 'medium', 'high'];

/** Only well-formed entries count; anything else is treated as off. */
export function cleanSwitches(raw: unknown): ModelSwitches {
  const out: ModelSwitches = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    const s = v as Partial<ModelSwitch> | null;
    if (!s || typeof s !== 'object') continue;
    if (typeof s.model !== 'string' || !s.model.trim() || !EFFORTS.includes(String(s.effort))) continue;
    if (!Array.isArray(s.operations) || !s.operations.every((o) => typeof o === 'string')) continue;
    out[name] = {
      enabled: s.enabled === true, operations: [...s.operations], model: s.model.trim(), effort: s.effort as Effort,
      ...(typeof s.approval === 'string' ? { approval: s.approval } : {}),
    };
  }
  return out;
}

/**
 * Use these switches for a lane instead of its config file: the Vercel writer passes the generated
 * bindings (its bundle carries no config files), and tests pass their own. `null` goes back to the file.
 */
export function setStudioModelSwitches(lane: StudioLane, switches: unknown): void {
  if (switches === null) overrides.delete(lane);
  else overrides.set(lane, cleanSwitches(switches));
}

/** The lane's switches: an override, else its config file, read once. An unreadable file means all off. */
export function studioModelSwitches(lane: StudioLane): ModelSwitches {
  const o = overrides.get(lane);
  if (o) return o;
  const cached = loaded.get(lane);
  if (cached) return cached;
  let found: ModelSwitches = {};
  try {
    const file = new URL(`../../../config/${LANE_CONFIG[lane]}`, import.meta.url);
    found = cleanSwitches((JSON.parse(readFileSync(file, 'utf8')) as { modelSwitches?: unknown }).modelSwitches);
  } catch {
    found = {};
  }
  loaded.set(lane, found);
  return found;
}

/** Test hook: forget every override and every file read. */
export function resetStudioModelSwitches(): void {
  overrides.clear();
  loaded.clear();
}

export interface StudioCall { model: string; effort: Effort; switchName: string | null }

/**
 * The model and effort one call uses. An enabled switch that names the operation wins; otherwise the
 * settings model and the given effort (or the operation's listed effort), unchanged.
 */
/**
 * Operations whose switch lives in another lane's file. The designer and the brochures share one store of
 * picture reads (mos_design_picture_reads) and reuse each other's stored reads, so one switch,
 * studio-designer.json `pictureReadOnHaiku`, moves both lanes' picture reads together.
 */
export const SHARED_SWITCH_LANE: Readonly<Partial<Record<StudioLane, Readonly<Record<string, StudioLane>>>>> = Object.freeze({
  brochures: Object.freeze({ picture_read: 'designer' }),
});

/** The lane whose switches decide this operation. */
export const switchLaneFor = (lane: StudioLane, operation: string): StudioLane => SHARED_SWITCH_LANE[lane]?.[operation] ?? lane;

export function studioCall(lane: StudioLane, operation: string, settingsModel: string, effort?: Effort, switches = studioModelSwitches(switchLaneFor(lane, operation))): StudioCall {
  for (const [name, s] of Object.entries(switches)) {
    if (s.enabled && s.operations.includes(operation)) return { model: s.model, effort: s.effort, switchName: name };
  }
  const e = effort ?? STUDIO_EFFORT[lane][operation];
  if (!e) throw new Error(`studio ${lane}: operation '${operation}' has no effort set`);
  return { model: settingsModel, effort: e, switchName: null };
}

/** The model the call for this operation will use: what a cached read records as its model. */
export const studioModel = (lane: StudioLane, operation: string, settingsModel: string): string =>
  studioCall(lane, operation, settingsModel, 'low').model;

/* ── the hold ────────────────────────────────────────────────────────────── */

/** Conservative: Arabic text runs about 2 to 3 characters per token. */
export const CHARS_PER_TOKEN = 2;
/** An image is scaled to about 1.15 megapixels, about 1,600 tokens (Anthropic vision docs). */
export const IMAGE_TOKENS = 1_600;

export interface HoldInput { system: string; user: string; images?: number; maxTokens: number }

/**
 * Holds use each model's base price band: Haiku 5.5 prompts above 100K tokens cost five times more and
 * would be under-held, but no Studio call comes near that.
 *
 * The upper cost of one call at its model's price: the prompt (priced as a cache write, the dearer
 * input rate) plus every token `max_tokens` allows. Null for a model without a price row, so the
 * database holds the feature's fixed amount rather than a guess.
 */
export function holdEstimateUsd(model: string, a: HoldInput): number | null {
  const p = priceFor(model);
  if (!p) return null;
  const promptTokens = Math.ceil((a.system.length + a.user.length) / CHARS_PER_TOKEN) + Math.max(0, a.images ?? 0) * IMAGE_TOKENS;
  const inputRate = Math.max(p.input_per_m, p.cache_write_5m_per_m);
  return round6((promptTokens * inputRate + Math.max(0, a.maxTokens) * p.output_per_m) / 1_000_000);
}
