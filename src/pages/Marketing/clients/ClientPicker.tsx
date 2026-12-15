/**
 * The client picker at the top of every Marketing page (docs/marketing/clients.md): a compact SearchPicker labelled
 * «العميل», first choice «كل العملاء». The chosen client is the address's ?client=. It renders nothing while the person
 * sees only one client in use (a developer with no agency clients sees nothing new).
 */
import { Link, useLocation } from 'react-router-dom';
import { Users } from 'lucide-react';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import { useCanAccessPage } from '@/hooks/usePermission';

const ALL = '__all__';

export function ClientPicker(): JSX.Element | null {
  const ar = useStandardLanguage() === 'ar';
  const location = useLocation();
  const { clientId, clients, shown, setClient } = useMarketingClient();
  const filesOpen = useCanAccessPage('marketing_clients');
  if (!shown) return null;
  const live = clients.filter((c) => c.status !== 'archived' || c.id === clientId);
  const fileHref = `${clientId ? `/m/clients/${clientId}` : '/m/clients'}${location.search}`;
  return (
    <>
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
      {filesOpen && !location.pathname.startsWith('/m/clients') && (
        <Link className="mw-tool mw-tool--link" to={fileHref} aria-label={ar ? 'ملفات العملاء' : 'Client files'} title={ar ? 'ملفات العملاء' : 'Client files'}>
          <Users aria-hidden />
        </Link>
      )}
    </>
  );
}
