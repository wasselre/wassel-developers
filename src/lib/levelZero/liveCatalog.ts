/**
 * The live sales catalog for completion screens (Level Zero phase 5 gap fix):
 * outcome buttons, required fields and validation follow alk_sales_policy.catalog
 * as edited in Settings, falling back to the shipped seed (DEFAULT_SALES_PROCESS)
 * when the catalog is unavailable or a type is missing from it. The database
 * still validates every completion; this only keeps the screen in step.
 */
import { useEffect, useState } from 'react';
import { DEFAULT_SALES_PROCESS } from '@/lib/salesProcess/config';
import type { SalesProcessConfig } from '@/lib/salesProcess/types';
import { loadSalesCatalog } from './nextAction';

/** A catalog the browser helpers can use: stages and follow-up types with outcome lists. */
export function usableCatalog(c: unknown): c is SalesProcessConfig {
  if (!c || typeof c !== 'object') return false;
  const x = c as Partial<SalesProcessConfig>;
  return Array.isArray(x.stages) && Array.isArray(x.followup_types)
    && x.followup_types.every((t) => !!t && typeof t.type === 'string' && Array.isArray(t.allowed_outcomes)
      && t.allowed_outcomes.every((o) => !!o && typeof o.value === 'string'));
}

/** The live catalog, with seed types it does not (yet) contain appended; the seed when unusable. */
export function liveOrSeed(live: unknown, seed: SalesProcessConfig = DEFAULT_SALES_PROCESS): SalesProcessConfig {
  if (!usableCatalog(live)) return seed;
  const liveTypes = new Set(live.followup_types.map((t) => t.type));
  return { ...seed, ...live, followup_types: [...live.followup_types, ...seed.followup_types.filter((t) => !liveTypes.has(t.type))] };
}

let snapshot: SalesProcessConfig | null = null;
/** The live catalog (loaded once per session, cached by loadSalesCatalog); the seed until it arrives. */
export function useLiveSalesProcess(): SalesProcessConfig {
  const [cfg, setCfg] = useState<SalesProcessConfig>(snapshot ?? DEFAULT_SALES_PROCESS);
  useEffect(() => {
    let alive = true;
    loadSalesCatalog().then((s) => { snapshot = liveOrSeed(s.catalog); if (alive) setCfg(snapshot); }).catch(() => { /* seed stays */ });
    return () => { alive = false; };
  }, []);
  return cfg;
}
