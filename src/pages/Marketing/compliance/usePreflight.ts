import { useCallback, useEffect, useRef, useState } from 'react';
import {
  complianceErrorText,
  loadComplianceContext,
  type MarketingComplianceContext,
} from '@/lib/marketingCompliance/client';
import { runMarketingPreflight, type PreflightResult } from '@/lib/marketingCompliance/preflight';

export interface UsePreflightOptions {
  kind: 'post' | 'campaign';
  ref?: string | null;
  platform: string;
  enabled?: boolean;
  ar?: boolean;
}

/** The copy and landing-page check the server runs again when scheduling or turning a campaign on. */
export function usePreflight({
  kind,
  ref,
  platform,
  enabled = true,
  ar = true,
}: UsePreflightOptions) {
  const [context, setContext] = useState<MarketingComplianceContext | null>(null);
  const [result, setResult] = useState<PreflightResult | null>(null);
  const [loading, setLoading] = useState(Boolean(enabled && ref));
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++generation.current;
    if (!enabled || !ref) {
      setContext(null);
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await loadComplianceContext({ kind, ref, platform });
      if (generation.current !== ticket) return;
      setContext(next);
      setResult(runMarketingPreflight(next));
    } catch (cause) {
      if (generation.current !== ticket) return;
      setContext(null);
      setResult(null);
      setError(complianceErrorText(cause, ar));
    } finally {
      if (generation.current === ticket) setLoading(false);
    }
  }, [kind, ref, platform, enabled, ar]);

  useEffect(() => { void reload(); }, [reload]);

  return {
    context,
    result,
    loading,
    error,
    reload,
    ok: Boolean(result && !loading && !error && !result.blocked.length),
  };
}
