import { useCallback, useEffect, useRef, useState } from 'react';
import {
  complianceErrorText,
  loadComplianceContext,
  requestReview,
  type MarketingComplianceContext,
} from '@/lib/marketingCompliance/client';
import { runMarketingPreflight, type PreflightResult } from '@/lib/marketingCompliance/preflight';

export interface UsePreflightOptions {
  kind: 'post' | 'campaign';
  ref?: string | null;
  platform: string;
  enabled?: boolean;
  canRequestReview?: boolean;
  ar?: boolean;
}

export function usePreflight({
  kind,
  ref,
  platform,
  enabled = true,
  canRequestReview = false,
  ar = true,
}: UsePreflightOptions) {
  const [context, setContext] = useState<MarketingComplianceContext | null>(null);
  const [result, setResult] = useState<PreflightResult | null>(null);
  const [loading, setLoading] = useState(Boolean(enabled && ref));
  const [error, setError] = useState<string | null>(null);
  const [reviewPending, setReviewPending] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++generation.current;
    if (!enabled || !ref) {
      setContext(null);
      setResult(null);
      setReviewPending(false);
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
      setReviewPending(next.reviewStatus === 'pending');
    } catch (cause) {
      if (generation.current !== ticket) return;
      setContext(null);
      setResult(null);
      setReviewPending(false);
      setError(complianceErrorText(cause, ar));
    } finally {
      if (generation.current === ticket) setLoading(false);
    }
  }, [kind, ref, platform, enabled, ar]);

  useEffect(() => { void reload(); }, [reload]);

  const sendForReview = useCallback(async () => {
    if (!ref || !context || !result || result.blocked.length || !result.needsWasselReview || reviewPending || reviewBusy) return false;
    setReviewBusy(true);
    setError(null);
    try {
      await requestReview({ kind, ref, platform, amountSar: context.amountSar });
      setReviewPending(true);
      await reload();
      return true;
    } catch (cause) {
      if (generation.current > 0) setError(complianceErrorText(cause, ar));
      return false;
    } finally {
      setReviewBusy(false);
    }
  }, [ref, context, result, reviewPending, reviewBusy, kind, platform, reload, ar]);

  return {
    context,
    result,
    loading,
    error,
    reload,
    reviewPending,
    reviewBusy,
    requestReview: canRequestReview ? sendForReview : undefined,
    ok: Boolean(result && !loading && !error && !result.blocked.length && !result.needsWasselReview),
  };
}
