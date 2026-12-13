/** The page before the first brochure: what one needs, which parts are ready, and the first missing part as the button. */
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { PostPreview, type PostPreviewProps } from '@/components/ui/standard/PostPreview';
import { useStudio } from '../../StudioWorkspace';
import { StudioCard, StudioColumns } from '../pieces';
import { LinkButton } from './common';

export function FirstDay({ hasContact, noContactText, account, onMake }: {
  hasContact: boolean; noContactText?: string; account?: PostPreviewProps['account']; onMake: () => void;
}) {
  const s = useStudio();
  const steps = [
    { done: hasContact, title: s.text('بيانات التواصل', 'Contact details'), text: hasContact ? s.text('تُطبع على الغلاف الأخير.', 'They are printed on the back cover.') : noContactText },
    { done: s.data.projects.length > 0, title: s.text('مشروع', 'A project'), text: s.text('من معلوماته الموثّقة وصوره يُكتب البروشور.', 'The brochure is written from its verified facts and pictures.') },
    { done: true, title: s.text('شكل البروشور', 'A style'), text: s.text('البروشور القياسي متاح دائمًا. أضف غيره من «مكتبة الأساليب».', 'The standard brochure is always there. Add others in the Style library.') },
  ];
  return (
    <StudioColumns
      main={(
        <StudioCard level={2} roomy title={s.text('أول بروشور', 'The first brochure')}
          foot={!hasContact ? <LinkButton main to="/settings/company">{s.text('افتح ملف الشركة', 'Open the Company profile')}</LinkButton>
            : !s.data.projects.length ? <LinkButton main to="/model/all_projects">{s.text('أضف مشروعًا', 'Add a project')}</LinkButton>
              : <Button onClick={onMake}>{s.text('اصنع بروشورًا', 'Make a brochure')}</Button>}>
          <p className="br-quiet">{s.text('لا بروشورات بعد. اختر مشروعًا في «اصنع بروشورًا» ليظهر هنا أول بروشور.', 'No brochures yet. Choose a project under Make a brochure and the first one shows here.')}</p>
          <ol className="br-steps">
            {steps.map((step, i) => (
              <li key={step.title} data-done={step.done || undefined}>
                <span className="br-steps__mark" aria-hidden="true">{step.done ? <Check /> : i + 1}</span>
                <div><strong>{step.title}</strong><p>{step.text}</p></div>
                <span className="br-steps__state">{step.done ? s.text('جاهز', 'Ready') : s.text('ناقص', 'Missing')}</span>
              </li>
            ))}
          </ol>
        </StudioCard>
      )}
      side={(
        <StudioCard label={s.text('معاينة البروشور', 'The brochure preview')}>
          <DevicePreview size="small" label={s.text('مكان صفحات أول بروشور', 'Where the first brochure’s pages will show')}>
            <PostPreview kind="document" account={account ?? { name: s.text('بروشور', 'Brochure') }} emptyText={s.text('تظهر صفحات أول بروشور هنا', 'The first brochure’s pages show here')} />
          </DevicePreview>
        </StudioCard>
      )}
    />
  );
}
