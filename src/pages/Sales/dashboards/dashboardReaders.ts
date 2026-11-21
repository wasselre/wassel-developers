import { createContext, useContext } from 'react';
import { adAttributionApi } from '@/lib/adAttribution/client';
import { metaInsightsApi } from '@/lib/metaInsights/client';
import { fetchOrganicPulse, fetchPaidAnalytics } from '@/lib/marketingOS/client';
import { homeApi } from '@/lib/home/client';
/** Production keeps the original pure readers; isolated design previews provide sample replies. */
export const DASHBOARD_READERS = { links: adAttributionApi.links, spend: metaInsightsApi.spend, paid: fetchPaidAnalytics, organic: fetchOrganicPulse, now: homeApi.now };
export const DashboardReadersContext = createContext(DASHBOARD_READERS);
export const useDashboardReaders = () => useContext(DashboardReadersContext);
