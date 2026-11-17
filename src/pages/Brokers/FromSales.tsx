/**
 * The old Sales links to brokers and commissions (/sales-workspace/brokers, /sales-workspace/commissions, with the
 * broker page's ?brokers-section=…) open the same place in the Brokers workspace.
 */
import { Navigate, useLocation } from 'react-router-dom';
import { brokersPathFor } from './sections';

export default function FromSales({ section }: { section: 'brokers' | 'commissions' }) {
  const { search } = useLocation();
  return <Navigate to={brokersPathFor(section, search)} replace />;
}
