import { ViewSwitch } from '@/components/ui/standard/ViewSwitch';
import { MarketingPageHead } from '../../MarketingPageHead';
import { SocialNav } from '../../social/SocialPage';
import { useStudio } from '../../StudioWorkspace';
import type { RequestsView } from './figures';

export const REQUESTS_VIEW = 'requests-view', REQUESTS_PANEL = 'requests-panel';

/**
 * The page's head: its two views and New content (P13.S1). A month's regular posts are made from its monthly plan in Plans
 * («اصنع منشورات الشهر»), which replaced the batches view here (docs/marketing/plans.md).
 */
export function RequestsHead({ view, onView, canPlan, onNew }: {
  view: RequestsView; onView: (view: RequestsView) => void; canPlan: boolean; onNew: () => void;
}) {
  const s = useStudio();
  return (
    <>
      <MarketingPageHead
        title={s.text('الطلبات', 'Requests')}
        help={s.text(
          'المهمة هي المرحلة التالية على المحتوى. افتح العنصر لتكتب أو تراجع أو تنتج.',
          'A task is the next stage on a creative. Open an item to write, review or produce.',
        )}
        views={<ViewSwitch id={REQUESTS_VIEW} panelId={REQUESTS_PANEL} label={s.text('عرض المحتوى', 'Content view')} value={view}
          onChange={(key) => onView(key as RequestsView)}
          items={[
            { key: 'mine', label: s.text('مهامي', 'My work') },
            { key: 'all', label: s.text('جميع المحتوى', 'All content') },
          ]} />}
        primary={canPlan ? { label: s.text('محتوى جديد', 'New content'), onClick: onNew } : undefined}
      />
      <SocialNav />
    </>
  );
}
