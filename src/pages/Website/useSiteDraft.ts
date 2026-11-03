/**
 * The site-wide draft (design, menus, texts, display choices) as the Design and
 * Settings tabs edit it. Edits are merged into the stored draft key by key, so saving a
 * text never rewrites the design: app_site_admin asks website.design.edit only when the
 * design or menus changed, and website.content.edit for the rest. Saves itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cleanSiteDraft, type SiteDraft } from '@/lib/site/blocks';
import type { WebsiteApi } from '@/lib/website/client';
import { errorText } from './parts';
import type { WebsiteHandle } from './useWebsite';

export interface DraftHandle {
  draft: SiteDraft;
  raw: Record<string, unknown>;
  update: (patch: Partial<SiteDraft>) => void;
  status: 'saved' | 'dirty' | 'saving' | 'error';
  error: string;
}

export function useSiteDraft(api: WebsiteApi, site: WebsiteHandle, isAr: boolean): DraftHandle {
  const [raw, setRaw] = useState<Record<string, unknown>>(() => site.state?.draft.data ?? {});
  const version = useRef(site.state?.draft.version ?? 1);
  const [status, setStatus] = useState<DraftHandle['status']>('saved');
  const [error, setError] = useState('');
  const latest = useRef(raw);
  latest.current = raw;
  const patchState = useRef(site.patch);
  patchState.current = site.patch;

  const update = useCallback((patch: Partial<SiteDraft>) => {
    setRaw((r) => ({ ...r, ...patch }));
    setStatus('dirty');
  }, []);

  useEffect(() => {
    if (status !== 'dirty') return;
    const h = setTimeout(async () => {
      setStatus('saving'); setError('');
      try {
        const sent = latest.current;
        const { draft } = await api.siteSave(sent, version.current);
        version.current = draft.version;
        patchState.current((s) => ({ ...s, draft }));
        setStatus(latest.current === sent ? 'saved' : 'dirty');
      } catch (e) {
        console.error('[website] site draft save', e);
        setError(errorText(isAr, e));
        setStatus('error');
      }
    }, 900);
    return () => clearTimeout(h);
  }, [status, raw, api, isAr]);

  const draft = useMemo(() => cleanSiteDraft(raw), [raw]);
  return { draft, raw, update, status, error };
}
