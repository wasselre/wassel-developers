/**
 * One buyer's or building's National Address on screen: the saved (latest verified) address, read under the
 * person's own access, and a check with Saudi Post. Shared by the deal page and the Ejar details.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { NationalAddressApiContext, NationalAddressError, savedRefusal, type NationalAddressTarget } from './api';
import type { NationalAddressNumbers, NationalAddressResult, SavedNationalAddress } from './numbers';

/** A refusal on screen; `retryable` is whether a retry button can help. */
export interface ShownFailure { message: string; attempt: number; retryable: boolean }
export type AddressLoadStatus = 'loading' | 'ready' | 'failed' | 'no-access';

const generic = (isAr: boolean) => new NationalAddressError(isAr
  ? 'لم نتحقق: حدث خطأ غير متوقع. لم يتغير شيء. أعد المحاولة.'
  : 'Not checked: something unexpected went wrong. Nothing changed. Try again.', {}, false, true);

export function useNationalAddress(target: NationalAddressTarget, id: string, isAr: boolean) {
  const api = useContext(NationalAddressApiContext);
  const [saved, setSaved] = useState<SavedNationalAddress | null>(null);
  const [status, setStatus] = useState<AddressLoadStatus>('loading');
  const [loadFailure, setLoadFailure] = useState<ShownFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<NationalAddressResult | null>(null);
  const [failure, setFailure] = useState<ShownFailure | null>(null);
  const [problems, setProblems] = useState<Partial<Record<keyof NationalAddressNumbers, string>>>({});
  const request = useRef(0);
  const running = useRef(false);

  /** Reads the saved address. Rejects when the read fails, so a retry button can say it failed again. */
  const load = useCallback(async () => {
    const n = ++request.current;
    try {
      const next = await api.saved(target, id, isAr);
      if (n !== request.current) return;
      setSaved(next);
      setStatus('ready');
      setLoadFailure(null);
    } catch (e) {
      if (n !== request.current) return;
      const error = e instanceof NationalAddressError ? e : savedRefusal({}, isAr, target);
      setLoadFailure((old) => ({ message: error.message, attempt: (old?.attempt ?? 0) + 1, retryable: error.retryable }));
      setStatus((old) => (error.noAccess ? 'no-access' : old === 'ready' ? 'ready' : 'failed'));
      throw error;
    }
  }, [api, target, id, isAr]);

  useEffect(() => {
    setStatus('loading');
    setOutcome(null);
    setFailure(null);
    load().catch(() => undefined);
  }, [load]);

  /** Checks the numbers with Saudi Post. A verified answer becomes the saved address at once. */
  const verify = async (numbers: NationalAddressNumbers): Promise<NationalAddressResult | null> => {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    setOutcome(null);
    setProblems({});
    try {
      const result = await api.verify(target, id, numbers, isAr);
      setFailure(null);
      setOutcome(result);
      if (result.status === 'verified') {
        setSaved({ address: result.address, checked_at: result.checked_at, checked_by_ar: null, checked_by_en: null });
        // Who checked comes from the database; the address is already on screen if this read fails.
        load().catch(() => undefined);
      }
      return result;
    } catch (e) {
      const error = e instanceof NationalAddressError ? e : generic(isAr);
      setProblems(error.problems);
      setFailure((old) => ({ message: error.message, attempt: (old?.attempt ?? 0) + 1, retryable: error.retryable }));
      return null;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return {
    saved, status, loadFailure, reload: load, busy, outcome, failure, problems, verify,
    clearFailure: () => setFailure(null), clearOutcome: () => setOutcome(null),
  };
}
