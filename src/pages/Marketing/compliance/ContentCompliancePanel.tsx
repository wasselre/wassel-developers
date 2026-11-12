import { useHas } from '@/lib/access/useAccess';
import type { Content } from '@/lib/marketingOS/app';
import { useAppStore } from '@/stores/appStore';
import { ContentRegaLicenceField } from './ContentRegaLicenceField';
import { PreflightPanel } from './PreflightPanel';
import { usePreflight } from './usePreflight';

export function ContentCompliancePanel({ content, platform }: { content: Content; platform: string }) {
  const ar = useAppStore(state => state.language === 'ar');
  const canRequestReview = useHas('marketing', 'publishing.schedule');
  const preflight = usePreflight({
    kind: 'post',
    ref: content.id,
    platform,
    canRequestReview,
    ar,
  });
  return (
    <div className="app-stack">
      <ContentRegaLicenceField
        contentId={content.id}
        licence={preflight.context?.contentRegaLicence ?? content.rega_ad_licence}
        inheritedLicence={preflight.context?.projectRegaLicence}
        onSaved={preflight.reload}
      />
      <PreflightPanel
        result={preflight.result}
        loading={preflight.loading}
        error={preflight.error}
        onRetry={() => void preflight.reload()}
        onRequestReview={preflight.requestReview ? () => void preflight.requestReview?.() : undefined}
        reviewPending={preflight.reviewPending}
        reviewBusy={preflight.reviewBusy}
        ar={ar}
      />
    </div>
  );
}
