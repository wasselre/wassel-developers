import { guardedFetch } from './network';
import { PROJECT_REF } from './policy';
import { loadBalancerOrigin, permitsLoadBalancerReads } from '../supabaseReadRouting';

if (typeof window !== 'undefined') {
  // Plain reads may also go to the read-replica load balancer — see supabaseReadRouting.ts.
  const readOrigin = loadBalancerOrigin(import.meta.env.VITE_SUPABASE_READ_URL as string | undefined, PROJECT_REF);
  globalThis.fetch = guardedFetch(globalThis.fetch.bind(globalThis), window.location.origin, permitsLoadBalancerReads(readOrigin));
}
