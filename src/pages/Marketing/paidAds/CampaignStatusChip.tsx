import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';

export type CampaignState = 'on' | 'paused' | 'ended' | 'ending' | 'checking' | 'failed';

const TONES: Record<CampaignState, StatusTone> = {
  on: 'success', paused: 'sand', ended: 'sand', ending: 'sand', checking: 'sand', failed: 'danger',
};

/** The standard status chip for a platform campaign we pay for (Google, LinkedIn); the words carry the state. */
export function CampaignStatusChip({ state, children }: { state: CampaignState; children: React.ReactNode }) {
  return <StatusChip tone={TONES[state]}>{children}</StatusChip>;
}
