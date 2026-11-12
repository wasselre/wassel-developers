import { Link } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import type { Content } from '@/lib/marketingOS/app';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import { ContentRegaLicenceField } from './ContentRegaLicenceField';
import { PreflightPanel } from './PreflightPanel';
import { usePreflight } from './usePreflight';

/** The project card that holds the licence, as the records screens open it. */
export const projectCardHref = (projectId: string) => `/model/all_projects/${encodeURIComponent(projectId)}`;

/** Where a missing licence is added, and who can add it when this person cannot. */
export function LicenceHelp({
  ar,
  projectId,
  contentId,
  canEditContent,
  canEditProject,
  kind = 'post',
}: {
  kind?: 'post' | 'campaign';
  ar: boolean;
  projectId?: string | null;
  /** Shown where the content's own licence field is not on screen. */
  contentId?: string | null;
  canEditContent: boolean;
  canEditProject: boolean;
}) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  return (
    <div className="app-stack">
      {contentId && canEditContent && (
        <Link to={`/m/content/${encodeURIComponent(contentId)}`} className="inline-flex min-h-11 items-center underline">
          {text('فتح المحتوى لإضافة ترخيصه', 'Open the content to add its licence')}
        </Link>
      )}
      {projectId && (
        <Link to={projectCardHref(projectId)} className="inline-flex min-h-11 items-center underline">
          {text('فتح بطاقة المشروع', 'Open the project card')}
        </Link>
      )}
      {!canEditContent && !canEditProject && (
        <p>{kind === 'campaign' ? text(
          'لا تملك صلاحية إضافة الرقم. يضيفه من يملك صلاحية «إدارة الحملات» في التسويق، أو صلاحية «تعديل المشاريع» في المشاريع والوحدات.',
          'You cannot add this number. Someone with Marketing “manage campaigns” permission, or Projects “edit projects” permission, can add it.',
        ) : text(
          'لا تملك صلاحية إضافة الرقم. يضيفه من يملك صلاحية «اعتماد المحتوى» في التسويق، أو صلاحية «تعديل المشاريع» في المشاريع والوحدات.',
          'You cannot add this number. Someone with Marketing “approve content” permission, or Projects “edit projects” permission, can add it.',
        )}</p>
      )}
      {!canEditContent && canEditProject && (
        <p>{text('أضف الرقم في بطاقة المشروع.', 'Add the number on the project card.')}</p>
      )}
    </div>
  );
}

export function ContentCompliancePanel({ content, platform }: { content: Content; platform: string }) {
  const ar = useAppStore(state => state.language === 'ar');
  const canRequestReview = useHas('marketing', 'publishing.schedule');
  const canEditContent = useHas('marketing', 'studio.approve');
  const canEditProject = useHas('inventory', 'projects.edit');
  const canOpenReviews = useCanAccessPage('marketing_ad_reviews');
  const preflight = usePreflight({
    kind: 'post',
    ref: content.id,
    platform,
    canRequestReview,
    ar,
  });
  const projectId = preflight.context?.projectId ?? content.project_id;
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
        reviewQueueHref={canOpenReviews ? '/m/ad-reviews' : undefined}
        licenceHelp={<LicenceHelp ar={ar} projectId={projectId} canEditContent={canEditContent} canEditProject={canEditProject} />}
        ar={ar}
      />
    </div>
  );
}
