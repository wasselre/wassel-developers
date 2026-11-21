import { createContext, useContext } from 'react';
import { fetchPage, fetchUnit } from './api';
import { Tracker, type TrackSection } from './tracker';
export type PageTracker = Pick<Tracker, 'start' | 'stop' | 'track' | 'flushNow'>;
export const trackedLinkApi = { page: fetchPage, unit: fetchUnit, tracker: (token: string, section: TrackSection): PageTracker => new Tracker(token, section) };
export type TrackedLinkApi = typeof trackedLinkApi;
export const TrackedLinkApiContext = createContext<TrackedLinkApi>(trackedLinkApi);
export const useTrackedLinkApi = () => useContext(TrackedLinkApiContext);
