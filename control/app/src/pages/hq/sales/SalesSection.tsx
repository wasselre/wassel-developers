// HQ sales (docs/hq/sales.md): the companies list and the brokers view (P13.K2), a company (P13.K1) and a broker.
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { NoAccessState } from '@/components/ui/standard/States';
import { standardDirection } from '@/components/ui/standard/language';
import type { HqSource } from '../../../data/hq';
import { SALES_VIEW } from '../../../data/sales';
import { useCan } from '../access';
import type { HqRoute, Navigate } from '../routes';
import SalesListPage from './SalesListPage';
import CompanyPage from './CompanyPage';
import BrokerPage from './BrokerPage';
import { useSalesWords } from './salesUi';

type SalesRoute = Extract<HqRoute, { name: 'sales' | 'salesCompany' | 'salesBroker' }>;

export default function SalesSection({ source, route, navigate }: { source: HqSource; route: SalesRoute; navigate: Navigate }) {
  const { language, w } = useSalesWords();
  const canView = useCan(SALES_VIEW);
  return (
    <div dir={standardDirection(language)} className="flex flex-col gap-4">
      {!canView ? (
        // S4: the menu hides the section; a link opened without the key says who grants it. The database refuses too.
        <NoAccessState message={w.noAccess} grantedBy={w.grantedBy} />
      ) : (
        <UndoProvider>
          {route.name === 'sales' && <SalesListPage source={source} view={route.view ?? 'companies'} focus={route.view === 'map' ? route.focus : undefined} navigate={navigate} />}
          {route.name === 'salesCompany' && <CompanyPage key={route.id} source={source} id={route.id} navigate={navigate} />}
          {route.name === 'salesBroker' && <BrokerPage key={route.id} source={source} id={route.id} navigate={navigate} />}
        </UndoProvider>
      )}
    </div>
  );
}
