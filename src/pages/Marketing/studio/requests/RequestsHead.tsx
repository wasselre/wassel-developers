import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ViewSwitch } from '@/components/ui/standard/ViewSwitch';
import { SocialNav } from '../../social/SocialPage';
import { useStudio } from '../../StudioWorkspace';
import type { RequestsView } from './figures';

export const REQUESTS_VIEW = 'requests-view', REQUESTS_PANEL = 'requests-panel';

/** The page's head, alone in this file so the workspace's own page head can take its place (P13.S1). */
export function RequestsHead({ view, onView, canPlan, onNew, onPlan }: {
  view: RequestsView; onView: (view: RequestsView) => void; canPlan: boolean; onNew: () => void; onPlan: () => void;
}) {
  const s = useStudio();
  const name = s.text('الطلبات', 'Requests');
  return (
    <>
      <PageTop
        title={name}
        phone={useNarrowScreen()}
        help={{ topic: name, content: s.text(
          'المهمة هي المرحلة التالية على المحتوى. افتح العنصر لتكتب أو تراجع أو تنتج.',
          'A task is the next stage on a creative. Open an item to write, review or produce.',
        ) }}
        views={<ViewSwitch id={REQUESTS_VIEW} panelId={REQUESTS_PANEL} label={s.text('عرض المحتوى', 'Content view')} value={view}
          onChange={(key) => onView(key as RequestsView)}
          items={[
            { key: 'mine', label: s.text('مهامي', 'My work') },
            { key: 'all', label: s.text('جميع المحتوى', 'All content') },
            ...(canPlan ? [{ key: 'batches', label: s.text('الدفعات', 'Batches') }] : []),
          ]} />}
        primary={canPlan ? { label: s.text('محتوى جديد', 'New content'), onClick: onNew } : undefined}
        secondaryButton={canPlan ? { label: s.text('تخطيط دفعة', 'Plan a batch'), onClick: onPlan } : undefined}
      />
      <SocialNav />
    </>
  );
}
