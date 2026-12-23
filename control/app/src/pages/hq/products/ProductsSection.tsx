// The products area inside HQ's frame: who I am and may do, the people, my turn (its count is the menu's number), and
// the page for each address.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import type { HqSource } from '../../../data/hq';
import { pr, type Me, type TeamPerson, type Turn } from '../../../data/products';
import { useHqText } from '../../../hqI18n';
import type { HqRoute, Navigate } from '../routes';
import { useLoad, type LoadState } from '../ui';
import { AreaProvider, CHANGED, PageState, type Area } from './parts';
import DashboardPage from './DashboardPage';
import DocPage from './DocPage';
import GoalPage from './GoalPage';
import ProductPage from './ProductPage';
import ProductsPage from './ProductsPage';
import TalkPage from './TalkPage';
import TurnPage from './TurnPage';

type Start = { me: Me; people: TeamPerson[] } | null;
export type Products = { area: Area | null; start: LoadState<Start>; retry: () => void; turn: LoadState<Turn>; reloadTurn: () => void; refreshTurn: () => void; count: number };

export function useProductsArea(source: HqSource, navigate: Navigate, on: boolean): Products {
  const [start, retry] = useLoad<Start>(async () => {
    if (!on) return null;
    const [me, people] = await Promise.all([pr<Me>(source, 'me'), pr<TeamPerson[]>(source, 'people')]);
    return { me, people };
  }, [source, on]);
  const [turn, setTurn] = useState<LoadState<Turn>>({ kind: 'loading' });
  const refreshTurn = useCallback(() => {
    if (!on) return;
    pr<Turn>(source, 'turn').then((data) => setTurn({ kind: 'ready', data }), () => setTurn((now) => (now.kind === 'ready' ? now : { kind: 'error' })));
  }, [source, on]);
  const reloadTurn = useCallback(() => { setTurn({ kind: 'loading' }); refreshTurn(); }, [refreshTurn]);
  useEffect(() => {
    refreshTurn();
    // Tests draw the frame without a browser's events.
    if (!on || typeof document === 'undefined' || typeof document.addEventListener !== 'function' || typeof window.addEventListener !== 'function') return;
    const visible = () => { if (document.visibilityState === 'visible') refreshTurn(); };
    const timer = setInterval(visible, 60_000);
    document.addEventListener('visibilitychange', visible); window.addEventListener(CHANGED, refreshTurn);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible); window.removeEventListener(CHANGED, refreshTurn); };
  }, [on, refreshTurn]);
  const ready = start.kind === 'ready' ? start.data : null;
  // The page's navigate is made anew on every draw of the frame; the area keeps the latest one.
  const area = useMemo<Area | null>(() => (ready ? { source, navigate, me: ready.me, people: ready.people, reloadTurn: refreshTurn } : null), [ready, source, refreshTurn]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = turn.kind === 'ready' ? turn.data.reply.length + turn.data.do.length + turn.data.check.length : 0;
  return { area, start, retry, turn, reloadTurn, refreshTurn, count };
}

const NAMES = new Set<HqRoute['name']>(['turn', 'products', 'product', 'goal', 'discussion', 'doc', 'dashboard']);

export function ProductsPages({ route, products }: { route: HqRoute; products: Products }) {
  const { t } = useHqText();
  const phone = useNarrowScreen();
  if (!NAMES.has(route.name)) return null;
  if (!products.area) {
    const state: LoadState<unknown> = products.start.kind === 'ready' ? { kind: 'denied' } : products.start;
    return <><PageTop title={t('navProducts')} phone={phone} /><PageState state={state} onRetry={products.retry} variant="list" /></>;
  }
  return (
    <AreaProvider value={products.area}>
      <UndoProvider>
        {route.name === 'turn' && <TurnPage state={products.turn} reload={products.reloadTurn} refresh={products.refreshTurn} />}
        {route.name === 'products' && <ProductsPage />}
        {route.name === 'product' && <ProductPage key={route.id} route={route} />}
        {route.name === 'goal' && <GoalPage key={route.id} route={route} />}
        {route.name === 'discussion' && <TalkPage key={route.id} route={route} />}
        {route.name === 'doc' && <DocPage key={`${route.id}:${route.version ?? ''}`} route={route} />}
        {route.name === 'dashboard' && <DashboardPage />}
      </UndoProvider>
    </AreaProvider>
  );
}
