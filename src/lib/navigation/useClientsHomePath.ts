import { useCanAccessPage } from '@/hooks/usePermission';
import { clientsHomePath } from './returnOrigin';

/** Where a client page returns when there is no origin to go back to. */
export function useClientsHomePath(): string {
  const canSalesWorkspace = useCanAccessPage('sales_workspace');
  const canSalesClients = useCanAccessPage('sw_clients');
  return clientsHomePath(canSalesWorkspace && canSalesClients);
}
