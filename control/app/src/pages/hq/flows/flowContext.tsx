// What every part of a flow page shares: the flow, how to refresh it, and the choices its editors offer (the workspace's
// business steps and processes, and its other flows).
import { createContext, useContext } from 'react';
import type { FlowDetail } from '../../../data/flows';
import type { HqSource } from '../../../data/hq';
import type { Navigate } from '../routes';

export type StepOption = { value: string; label: string; hint: string; processId: string };

export type FlowPageState = {
  source: HqSource;
  flow: FlowDetail;
  refresh: () => void;
  navigate: Navigate;
  /** The flow's workspace steps (notes left out), for the step pickers; null while loading. */
  steps: StepOption[] | null;
  processes: { id: string; title: string }[] | null;
  /** The workspace's other flows, for starts and handoffs, with their records for "reads from". */
  otherFlows: { id: string; title: string; records: { id: string; name: string }[] }[] | null;
};

export const FlowPageContext = createContext<FlowPageState | null>(null);
export const useFlowPage = () => useContext(FlowPageContext)!;
