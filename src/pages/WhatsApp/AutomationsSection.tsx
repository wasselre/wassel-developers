/**
 * «الردود الآلية والمساعد»: the automatic flows of the official numbers and the WhatsApp assistant, two pages behind
 * one compact switch (the shared ViewSwitch, as the lines' two pages). The chosen page lives in `?view=` so it can be
 * linked to; each page keeps its own permission and needs its own module.
 */
import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import WhatsAppAiPage from '@/pages/Settings/WhatsAppAiPage';
import '@/pages/Settings/components/whatsappLines.css';

const FlowsPage = lazy(() => import('@/pages/WhatsAppCloud/flows/FlowsPage'));

export type AutomationsView = 'flows' | 'assistant';
const SWITCH = 'wa-automations-view';
const PANEL = 'wa-automations-panel';

/** Which page an address opens: `?view=` when this person has it, else the first page they have. */
export function automationsViewOf(params: URLSearchParams, shown: AutomationsView[]): AutomationsView | null {
  const asked = params.get('view');
  return asked === 'flows' || asked === 'assistant' ? (shown.includes(asked) ? asked : shown[0] ?? null) : shown[0] ?? null;
}

export default function AutomationsSection({ ar, flows, assistant }: { ar: boolean; flows: boolean; assistant: boolean }) {
  const [params, setParams] = useSearchParams();
  const shown: AutomationsView[] = [...(flows ? ['flows' as const] : []), ...(assistant ? ['assistant' as const] : [])];
  const view = automationsViewOf(params, shown);
  if (!view) return null;
  const choose = (key: string) => {
    const next = new URLSearchParams(params);
    next.set('view', key);
    setParams(next, { replace: true });
  };
  const both = shown.length > 1;
  return <div className="wa-view">
    {both && <div className="wa-view__bar">
      <ViewSwitch id={SWITCH} panelId={PANEL} label={ar ? 'صفحات الردود الآلية والمساعد' : 'Auto-replies and assistant pages'} value={view} onChange={choose}
        items={[{ key: 'flows', label: ar ? 'المسارات الآلية' : 'Flows' }, { key: 'assistant', label: ar ? 'مساعد واتساب' : 'WhatsApp assistant' }]} />
    </div>}
    <div className="wa-view__body" role={both ? 'tabpanel' : undefined} id={PANEL} aria-labelledby={both ? viewSwitchTabId(SWITCH, view) : undefined}>
      {view === 'flows' ? <Suspense fallback={null}><FlowsPage /></Suspense> : <WhatsAppAiPage />}
    </div>
  </div>;
}
