/**
 * The brand on a post, from what is on the page now, saved or not. Neutral words only: no project, price or promise, and
 * the company's own name, logo, first colour and first call to action. Drawn as Instagram (Saad, 13 Dec 2026: Instagram first), and
 * as an ad: only a sponsored post carries a button, where the call to action shows.
 */
import { Smartphone } from 'lucide-react';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { useStudio } from '../../StudioWorkspace';
import { StudioCard, WordsArt, type StudioAccount } from '../pieces';

export function BrandSample({ look }: { look: StudioAccount }) {
  const s = useStudio();
  const title = s.text('منشور تجريبي', 'Sample post');
  return (
    <StudioCard title={title} icon={<Smartphone />} help={{ topic: title, text: s.text(
      'يُرسم مما في الصفحة الآن، حُفظ أم لا: الاسم والشعار وأول لون وأول دعوة كتبتها الشركة. كلماته نموذج، ولا يُنشر.',
      'Drawn from what is on this page now, saved or not: the name, the logo, the first colour and the first call to action the company wrote. Its words are a sample, and it is never posted.',
    ) }}>
      <DevicePreview label={s.text('كيف تظهر الهوية على منشور', 'How the brand looks on a post')}>
        <PostPreview platform="instagram" kind="ad" sponsored format="4:5" account={look.account} cta={look.cta} caption={s.text('هنا يظهر نص المنشور.', 'The post’s text goes here.')}
          mediaSlot={<WordsArt format="4:5" headline={look.account.name} subline={s.text('هنا تظهر كلمات التصميم.', 'The design’s words go here.')} logoUrl={look.account.avatarUrl} color={look.color} />} />
      </DevicePreview>
    </StudioCard>
  );
}
