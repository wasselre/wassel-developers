import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

type LayerState = { chatsLayer?: string } & Record<string, unknown>;

/**
 * C1: a record opened over the conversation (the client's page, a project's page) is a history entry of its own,
 * so the phone's system back and the browser's Back close it and return to the conversation. The entry keeps the
 * same address; the open layer is named in the router's state, so it survives React's double effects in
 * development and needs no listener of its own.
 *
 * Closing goes back over that entry when it is the step before; otherwise (the page was reloaded with the layer
 * open) it replaces the entry, so «إغلاق» never leaves the conversation (wave 2 lesson 2).
 */
export function useHistoryLayer(name: string) {
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? null) as LayerState | null;
  const open = state?.chatsLayer === name;

  const show = useCallback(() => {
    if (open) return;
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { state: { ...(state ?? {}), chatsLayer: name } });
  }, [location.hash, location.pathname, location.search, name, navigate, open, state]);

  const hide = useCallback(() => {
    if (!open) return;
    const index = (window.history.state as { idx?: number } | null)?.idx;
    if (typeof index === 'number' && index > 0) {
      navigate(-1);
      return;
    }
    const { chatsLayer: _closed, ...rest } = state ?? {};
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: rest });
  }, [location.hash, location.pathname, location.search, navigate, open, state]);

  return { open, show, hide };
}
