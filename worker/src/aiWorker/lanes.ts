/**
 * The combined AI worker's lanes (AI-20, plan section C1). Each lane is a capability that
 * already exists on its own: its switch is its own config file's activation, its database
 * credential and keys are checked by its own validator, and its network destinations are its
 * own allowlist. A lane adds no logic here: it points at the code its own entry runs.
 *
 * A lane runs only when its capability is on AND its AI feature is in the company's plan
 * (app_private.ai_feature_in_plan, read through public.ai_worker_features_in_plan), asked before
 * any lane is validated. A lane that cannot run for want of a provider key is skipped on its own;
 * a wrong project or credential stops the whole worker (chooseLanes). A later
 * lane plugs in by adding one entry: its config, validator, allowlist and runOne/sweep.
 */
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fileAiAllows, validateFileAiEnvironment } from '../fileAi/capability.js';
import { runFileAiOne, sweepFileAi } from '../fileAi/lane.js';
import { fileAiProfile } from '../fileAi/profile.js';
import { designerAllows, validateDesignerEnvironment } from '../studioDesigner/capability.js';
import { runOne as runDesignerOne, sweep as sweepDesigner } from '../studioDesigner/runner.js';
import { validateWriterEnvironment, writerAllows } from '../studioWriter/capability.js';
import { transcriptionAllows, validateTranscriptionEnvironment } from '../transcription/capability.js';
import { runTranscriptionOne, sweepTranscription } from '../transcription/lane.js';
import { brochuresAllows, validateBrochuresEnvironment } from '../brochures/capability.js';
import { runOne as runBrochureOne, sweep as sweepBrochures } from '../brochures/runner.js';
import { runOne as runWriterOne, sweep as sweepWriter } from '../studioWriter/runner.js';
import { projectOriginFor } from '../lib/isolationPolicy.js';

export type LaneKey = 'fileAi' | 'transcription' | 'studioDesigner' | 'brochures' | 'writerBackup';

/** What a started lane does: one job at a time, and its watchdog. */
export interface LaneRun {
  /** Claims and runs one job. True when there was one. */
  runOne(): Promise<boolean>;
  sweep(): Promise<void>;
}

export interface LaneDeps { sb: SupabaseClient; workerId: string }

interface LaneProfile { activation?: { enabled?: boolean } }

export interface AiLane {
  key: LaneKey;
  /** The lane's row in app_ai_features, which the plan decides. */
  feature: string;
  /** The lane's own capability file in config/, or null while the lane is not built. */
  config: string | null;
  /** The task that builds a lane that is not built yet. */
  pending?: string;
  /**
   * The provider keys the lane needs, each a list of accepted names. One missing skips this lane
   * with a loud log (AI-20 r1, BW-3); the lane's validator still decides everything else.
   */
  providerKeys: readonly (readonly string[])[];
  /** Throws unless this deployment's environment may run the lane (its own validator). */
  validate(env: NodeJS.ProcessEnv, profile: unknown, isolation: unknown): void;
  /** The lane's own egress allowlist. */
  allows(url: URL, projectOrigin: string): boolean;
  start(deps: LaneDeps): LaneRun;
}

const ANTHROPIC = ['APP_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY'] as const;

export const LANES: readonly AiLane[] = [
  {
    key: 'fileAi', feature: 'file_tagging', config: 'file-ai.json', providerKeys: [ANTHROPIC, ['FAL_KEY']],
    validate: (env, profile, isolation) => { validateFileAiEnvironment(env, profile as Record<string, any>, isolation as Record<string, any>); },
    allows: fileAiAllows,
    // The models, limits and pipeline of config/file-ai.json, checked before the first job (S5).
    start: ({ sb, workerId }) => { fileAiProfile(); return { runOne: () => runFileAiOne(sb, workerId), sweep: () => sweepFileAi(sb) }; },
  },
  {
    // Voice notes and recordings without a provider transcript (plan AI-22). The key is the default
    // provider's (ElevenLabs, Stage 6); config "provider": "fal" needs FAL_KEY here and in
    // scripts/fleet/lib/workers.mjs instead, and the validator refuses a missing key either way.
    key: 'transcription', feature: 'transcription', config: 'transcription.json', providerKeys: [['ELEVENLABS_API_KEY']],
    validate: (env, profile, isolation) => { validateTranscriptionEnvironment(env, profile as Parameters<typeof validateTranscriptionEnvironment>[1], isolation as { application: string }); },
    allows: transcriptionAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runTranscriptionOne({ sb, workerId }), sweep: () => sweepTranscription(sb) }),
  },
  {
    // FAL_KEY is only for picture edits: the designer draws without them when it is missing.
    key: 'studioDesigner', feature: 'image_design', config: 'studio-designer.json', providerKeys: [ANTHROPIC],
    validate: (env, profile, isolation) => { validateDesignerEnvironment(env, profile as Parameters<typeof validateDesignerEnvironment>[1], isolation as { application: string }); },
    allows: designerAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runDesignerOne({ sb, workerId }), sweep: async () => { await sweepDesigner(sb); } }),
  },
  {
    // The brochure designer, ported from Marketers (plan AI-24).
    key: 'brochures', feature: 'brochure_design', config: 'studio-brochures.json', providerKeys: [ANTHROPIC],
    validate: (env, profile, isolation) => { validateBrochuresEnvironment(env, profile as Parameters<typeof validateBrochuresEnvironment>[1], isolation as { application: string }); },
    allows: brochuresAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runBrochureOne({ sb, workerId }), sweep: async () => { await sweepBrochures(sb); } }),
  },
  {
    // The writer's backup: only jobs moved to lane 'worker' after two Vercel timeouts (AI-12).
    key: 'writerBackup', feature: 'studio_writer', config: 'studio-writer.json', providerKeys: [ANTHROPIC],
    validate: (env, profile, isolation) => { validateWriterEnvironment(env, profile as Parameters<typeof validateWriterEnvironment>[1], isolation as { application: string }); },
    allows: writerAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runWriterOne({ sb, workerId, lane: 'worker' }), sweep: async () => { await sweepWriter(sb); } }),
  },
];

const readJson = (root: URL, name: string): unknown => JSON.parse(readFileSync(new URL(`config/${name}`, root), 'utf8'));
type ConfigRead = (name: string) => unknown;
const shippedConfig: ConfigRead = (name) => readJson(new URL('../../../', import.meta.url), name);

/** The lanes whose own capability file is switched on. Nothing is validated yet. */
export function switchedOnLanes(lanes: readonly AiLane[] = LANES, read: ConfigRead = shippedConfig): AiLane[] {
  return lanes.filter((lane) => lane.config && (read(lane.config) as LaneProfile).activation?.enabled === true);
}

/**
 * This machine's database binding, before anything talks to the database: the ref, its exact
 * project URL and a service credential of that project. Wrong project or credential throws, and
 * the worker fails closed for every lane.
 */
export function assertWorkerBinding(env: NodeJS.ProcessEnv): { ref: string; origin: string } {
  const ref = env.APP_PROJECT_REF?.trim();
  if (!ref || !/^[a-z0-9]{20}$/.test(ref)) throw new Error('The AI worker has no valid APP_PROJECT_REF');
  const origin = projectOriginFor(env, ref);
  if (env.SUPABASE_URL !== origin) throw new Error('The AI worker\'s database URL must match this deployment\'s project exactly');
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error('The AI worker requires SUPABASE_SERVICE_ROLE_KEY');
  let claims: { ref?: unknown; role?: unknown } = {};
  try { claims = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()); } catch { /* refused below */ }
  if (claims.ref !== ref || claims.role !== 'service_role') throw new Error('Wrong AI worker database credential');
  return { ref, origin };
}

export interface RefusedLane { key: LaneKey; reason: string }

/** The provider key names a lane is missing, none when all are set. Names only, never values. */
export function missingProviderKeys(env: NodeJS.ProcessEnv, lane: AiLane): string[] {
  return lane.providerKeys.filter((names) => !names.some((n) => env[n]?.trim())).map((names) => names.join(' or '));
}

/**
 * Which switched-on lanes start (AI-20 r1, BW-3). A lane outside the plan is not validated or
 * started; a lane missing a provider key is skipped with a loud log; every other lane must pass
 * its own validator, and one that does not (wrong project, wrong credential, unapproved
 * endpoint) throws: the worker fails closed rather than run with a wrong binding.
 */
export function chooseLanes(env: NodeJS.ProcessEnv, on: readonly AiLane[], offered: readonly AiLane[],
  read: ConfigRead = shippedConfig, log: (m: string) => void = (m) => console.error(m)): { started: AiLane[]; refused: RefusedLane[] } {
  const isolation = read('isolation.json');
  const inPlan = new Set(offered.map((l) => l.key));
  const started: AiLane[] = [];
  const refused: RefusedLane[] = [];
  for (const lane of on) {
    if (!inPlan.has(lane.key)) { refused.push({ key: lane.key, reason: `not in the plan (${lane.feature})` }); continue; }
    const missing = missingProviderKeys(env, lane);
    if (missing.length) {
      const reason = `missing provider key: ${missing.join(', ')}`;
      log(`[ai-worker] LANE NOT STARTED: ${lane.key}: ${reason}. Set the secret on this company's AI worker; the other lanes go on.`);
      refused.push({ key: lane.key, reason });
      continue;
    }
    lane.validate(env, read(lane.config!), isolation);
    started.push(lane);
  }
  return { started, refused };
}

/** One egress allowlist: a destination passes when any started lane's own list allows it. */
export function aiWorkerFetch(base: typeof fetch, lanes: readonly AiLane[] | (() => readonly AiLane[]),
  projectOrigin = projectOriginFor(process.env, process.env.APP_PROJECT_REF?.trim())): typeof fetch {
  const current = typeof lanes === 'function' ? lanes : () => lanes;
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!current().some((lane) => lane.allows(url, projectOrigin))) throw new Error('The AI worker\'s network destination is not approved');
    return base(input, { ...init, redirect: 'error' });
  };
}

/**
 * Which lanes' features the company's plan offers. Before migration 20261112500006 reaches the
 * company the function is missing: every lane counts as in plan. Any other error is logged and
 * every lane counts as in plan too: each job's own budget hold (app_ai_reserve) still refuses a
 * feature the plan does not offer and closes the job as feature_not_offered, so a failing plan
 * read never leaves work queued for the database to keep waking the worker every 5 minutes.
 */
export async function lanesInPlan(sb: SupabaseClient, lanes: readonly AiLane[], log: (m: string) => void = (m) => console.error(m)): Promise<AiLane[]> {
  if (lanes.length === 0) return [];
  const { data, error } = await sb.rpc('ai_worker_features_in_plan', { p_features: lanes.map((l) => l.feature) });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return [...lanes];
    log(`[ai-worker] plan check failed (${error.code ?? 'no code'}): ${error.message}; each job's own budget hold decides`);
    return [...lanes];
  }
  const plan = (data ?? {}) as Record<string, boolean>;
  return lanes.filter((l) => plan[l.feature] === true);
}
