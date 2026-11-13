import type { Content } from '@/lib/marketingOS/app';
import { useAppStore } from '@/stores/appStore';
import { PreflightPanel } from './PreflightPanel';
import { usePreflight } from './usePreflight';

/** The approved content's copy and landing-page check, before it is scheduled. */
export function ContentCompliancePanel({ content, platform }: { content: Content; platform: string }) {
  const ar = useAppStore(state => state.language === 'ar');
  const preflight = usePreflight({
    kind: 'post',
    ref: content.id,
    platform,
    ar,
  });
  return (
    <PreflightPanel
      result={preflight.result}
      loading={preflight.loading}
      error={preflight.error}
      onRetry={() => void preflight.reload()}
      ar={ar}
    />
  );
}
