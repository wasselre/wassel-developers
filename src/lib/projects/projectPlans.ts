/** Payment plans set once on the project (Projects & Inventory V1, migration 20261116700000). */
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { PlanRow } from './paymentPlans';

const CHANGED = 'project-payment-plans-changed';

export async function readProjectPlans(projectId: string): Promise<PlanRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('app_project_payment_plans_get', { p_project: projectId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as PlanRow[]) : [];
}

export async function saveProjectPlans(projectId: string, plans: PlanRow[]): Promise<PlanRow[]> {
  if (!supabase) throw new Error('The database is not connected.');
  const { data, error } = await supabase.rpc('app_project_payment_plans_save', { p_project: projectId, p_plans: plans });
  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: projectId }));
  return Array.isArray(data) ? (data as PlanRow[]) : [];
}

/** The project's own plans, refreshed when they are saved anywhere on the page. Empty while loading or on failure. */
export function useProjectPlans(projectId: string | null): PlanRow[] {
  const [plans, setPlans] = useState<PlanRow[]>([]);
  useEffect(() => {
    if (!projectId) { setPlans([]); return; }
    let live = true;
    const load = (): void => {
      readProjectPlans(projectId).then((p) => { if (live) setPlans(p); })
        // The project's plans are an addition to the units' own; without them the pane shows the units' plans.
        .catch((err) => console.error('[projectPlans] not loaded', err));
    };
    load();
    const onChange = (e: Event): void => { if ((e as CustomEvent).detail === projectId) load(); };
    window.addEventListener(CHANGED, onChange);
    return () => { live = false; window.removeEventListener(CHANGED, onChange); };
  }, [projectId]);
  return plans;
}
