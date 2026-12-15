/**
 * The client picker at the top of every Marketing page (docs/marketing/clients.md), drawn by the frame's
 * ClientPickerSlot first in the bar's tools: a compact SearchPicker labelled «العميل», first choice «كل العملاء». The
 * chosen client is the address's ?client=, which the shell carries to every section link. It renders nothing while the
 * person sees only one client in use (a developer with no agency clients sees nothing new); the client files stay
 * reachable from «العملاء» under Plans.
 */
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import './clients.css';

const ALL = '__all__';

export function ClientPicker(): JSX.Element | null {
  const ar = useStandardLanguage() === 'ar';
  const { clientId, clients, shown, setClient } = useMarketingClient();
  if (!shown) return null;
  const live = clients.filter((c) => c.status !== 'archived' || c.id === clientId);
  return (
    <div className="mw-project mw-client">
      <SearchPicker label={ar ? 'العميل' : 'Client'} hideLabel noRecent value={clientId ?? ALL}
        onChange={(id) => setClient(id === ALL ? null : id)}
        searchPlaceholder={ar ? 'اسم العميل' : 'Client name'}
        options={[
          { value: ALL, label: ar ? 'كل العملاء' : 'All clients' },
          ...live.map((c) => ({
            value: c.id,
            label: clientName(c, ar),
            description: c.is_default ? (ar ? 'الشركة نفسها' : 'The company itself') : c.status === 'paused' ? (ar ? 'موقوف' : 'Paused') : undefined,
          })),
        ]} />
    </div>
  );
}
