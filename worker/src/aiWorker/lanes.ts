/**
 * The combined AI worker's lanes (AI-20, plan section C1). Each lane is a capability that
 * already exists on its own: its switch is its own config file's activation, its database
 * credential and keys are checked by its own validator, and its network destinations are its
 * own allowlist. A lane adds no logic here: it points at the code its own entry runs.
 *
 * A lane runs only when its capability is on AND its AI feature is in the company's plan
 * (app_private.ai_feature_in_plan, read through public.ai_worker_features_in_plan). A later
 * lane plugs in by adding one entry: its config, validator, allowlist and runOne/sweep.
 */
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fileAiAllows, validateFileAiEnvironment } from '../fileAi/capability.js';
import { runFileAiOne, sweepFileAi } from '../fileAi/lane.js';
import { designerAllows, validateDesignerEnvironment } from '../studioDesigner/capability.js';
import { runOne as runDesignerOne, sweep as sweepDesigner } from '../studioDesigner/runner.js';
import { validateWriterEnvironment, writerAllows } from '../studioWriter/capability.js';
import { runOne as runWriterOne, sweep as sweepWriter } from '../studioWriter/runner.js';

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
  /** Throws unless this deployment's environment may run the lane (its own validator). */
  validate(env: NodeJS.ProcessEnv, profile: unknown, isolation: unknown): void;
  /** The lane's own egress allowlist. */
  allows(url: URL, projectOrigin: string): boolean;
  start(deps: LaneDeps): LaneRun;
}

const never = () => false;
const notBuilt = (key: string) => () => { throw new Error(`The ${key} lane is not built yet`); };

export const LANES: readonly AiLane[] = [
  {
    key: 'fileAi', feature: 'file_tagging', config: 'file-ai.json',
    validate: (env, profile, isolation) => { validateFileAiEnvironment(env, profile as Record<string, any>, isolation as Record<string, any>); },
    allows: fileAiAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runFileAiOne(sb, workerId), sweep: () => sweepFileAi(sb) }),
  },
  {
    // Voice notes and recordings without a provider transcript (plan AI-22).
    key: 'transcription', feature: 'transcription', config: null, pending: 'AI-22',
    validate: notBuilt('transcription'), allows: never, start: notBuilt('transcription'),
  },
  {
    key: 'studioDesigner', feature: 'image_design', config: 'studio-designer.json',
    validate: (env, profile, isolation) => { validateDesignerEnvironment(env, profile as Parameters<typeof validateDesignerEnvironment>[1], isolation as { application: string }); },
    allows: designerAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runDesignerOne({ sb, workerId }), sweep: async () => { await sweepDesigner(sb); } }),
  },
  {
    // The brochure designer, ported from Marketers (plan AI-24).
    key: 'brochures', feature: 'brochure_design', config: null, pending: 'AI-24',
    validate: notBuilt('brochures'), allows: never, start: notBuilt('brochures'),
  },
  {
    // The writer's backup: only jobs moved to lane 'worker' after two Vercel timeouts (AI-12).
    key: 'writerBackup', feature: 'studio_writer', config: 'studio-writer.json',
    validate: (env, profile, isolation) => { validateWriterEnvironment(env, profile as Parameters<typeof validateWriterEnvironment>[1], isolation as { application: string }); },
    allows: writerAllows,
    start: ({ sb, workerId }) => ({ runOne: () => runWriterOne({ sb, workerId, lane: 'worker' }), sweep: async () => { await sweepWriter(sb); } }),
  },
];

const readJson = (root: URL, name: string): unknown => JSON.parse(readFileSync(new URL(`config/${name}`, root), 'utf8'));

/**
 * The lanes whose own capability is switched on. A lane that is on but cannot run here
 * (wrong project, missing key) throws: the worker fails closed rather than drop a lane.
 */
export function enabledLanes(env: NodeJS.ProcessEnv, lanes: readonly AiLane[] = LANES,
  read: (name: string) => unknown = (name) => readJson(new URL('../../../', import.meta.url), name)): AiLane[] {
  const isolation = read('isolation.json');
  return lanes.filter((lane) => {
    if (!lane.config) return false;
    const profile = read(lane.config) as LaneProfile;
    if (profile.activation?.enabled !== true) return false;
    lane.validate(env, profile, isolation);
    return true;
  });
}

/** One egress allowlist: a destination passes when any started lane's own list allows it. */
export function aiWorkerFetch(base: typeof fetch, lanes: readonly AiLane[],
  projectOrigin = `https://${process.env.APP_PROJECT_REF?.trim()}.supabase.co`): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!lanes.some((lane) => lane.allows(url, projectOrigin))) throw new Error('The AI worker\'s network destination is not approved');
    return base(input, { ...init, redirect: 'error' });
  };
}

/**
 * Which lanes' features the company's plan offers. Before migration 20261112500006 reaches the
 * company the function is missing: every lane counts as in plan, and each job's own budget hold
 * still refuses a feature the plan does not offer (feature_not_offered). Any other error counts
 * as not in plan for this drain, and the next wake asks again.
 */
export async function lanesInPlan(sb: SupabaseClient, lanes: readonly AiLane[]): Promise<AiLane[]> {
  if (lanes.length === 0) return [];
  const { data, error } = await sb.rpc('ai_worker_features_in_plan', { p_features: lanes.map((l) => l.feature) });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return [...lanes];
    console.error(`[ai-worker] plan check failed: ${error.message}`);
    return [];
  }
  const plan = (data ?? {}) as Record<string, boolean>;
  return lanes.filter((l) => plan[l.feature] === true);
}
