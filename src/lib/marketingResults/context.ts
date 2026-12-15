import { createContext, useContext } from 'react';
import { marketingResultsApi, type MarketingResultsApi } from './api';

/** The results API the pages read; the design previews give a fixture instead of the database. */
export const MarketingResultsApiContext = createContext<MarketingResultsApi>(marketingResultsApi);
export const useResultsApi = () => useContext(MarketingResultsApiContext);
