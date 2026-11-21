import { createContext, useContext } from 'react';
import { fetchPortalOverview, fetchPortalProject, fetchPortalLibrary, signPortalFiles, fetchProjectMessage, fetchUnitLink, sendProjectToClient, registerClient } from './api';
/** Typed view dependency. Production keeps the same anonymous endpoints and payloads. */
const original = { fetchPortalOverview, fetchPortalProject, fetchPortalLibrary, signPortalFiles, fetchProjectMessage, fetchUnitLink, sendProjectToClient, registerClient };
export type BrokerPortalApi = typeof original;
export const BrokerPortalApiContext = createContext<BrokerPortalApi>(original);
export const useBrokerPortalApi = () => useContext(BrokerPortalApiContext);
