/**
 * A post on its device with the comments to open, controlled from outside the device. Real comments when the page has
 * them; otherwise «لا توجد تعليقات بعد». While there are none, a switch fills the place with sample ones, said to be a
 * sample in words beside the device and to a screen reader. Real and sample comments are never mixed.
 */
import { useId, useState } from 'react';
import { DevicePreview, type Device, type DevicePreviewProps } from './DevicePreview';
import { useStandardLanguage } from './language';
import { PostPreview, type PostComment, type PostPreviewProps } from './PostPreview';
import { Switch } from './Field';
import './PostWithComments.css';

export interface PostWithCommentsProps extends Omit<DevicePreviewProps, 'children'> {
  post: Omit<PostPreviewProps, 'commentsOpen' | 'sampleComments'>;
}

const SAMPLE: Record<'ar' | 'en', PostComment[]> = {
  ar: [
    { name: 'customer_one', text: 'هل الحديقة خاصة لكل وحدة؟', when: '2 س' },
    { name: '', byAccount: true, text: 'نعم، لكل وحدة أرضية حديقتها. نرسل لك المخطط.', when: '1 س' },
    { name: 'customer_two', text: 'كم يبدأ السعر؟', when: '45 د' },
    { name: 'customer_three', text: 'جميل. متى نقدر نزوره؟', when: '12 د' },
  ],
  en: [
    { name: 'customer_one', text: 'Is the garden private for each unit?', when: '2h' },
    { name: '', byAccount: true, text: 'Yes, every ground-floor unit has its own. We can send you the plan.', when: '1h' },
    { name: 'customer_two', text: 'What is the starting price?', when: '45m' },
    { name: 'customer_three', text: 'Looks beautiful. When can we visit?', when: '12m' },
  ],
};

export function PostWithComments({ post, className = '', ...device }: PostWithCommentsProps) {
  const language = useStandardLanguage(), ar = language === 'ar', id = useId();
  const [open, setOpen] = useState(false), [sample, setSample] = useState(false);
  const [own, setOwn] = useState<Device>('phone');
  const shown = device.device ?? own;
  // The website keeps its comments beside the post, so only a phone has them to open.
  const visible = open || shown === 'laptop', real = Boolean(post.comments?.length), sampled = visible && sample && !real;
  return (
    <div className={`standard-post-comments ${className}`.trim()}>
      <DevicePreview {...device} device={shown} onDeviceChange={(next) => { setOwn(next); device.onDeviceChange?.(next); }}><PostPreview {...post} comments={sampled ? SAMPLE[language] : post.comments} commentsOpen={open} sampleComments={sampled} /></DevicePreview>
      <div className="standard-post-comments__controls" dir={ar ? 'rtl' : 'ltr'}>
        {shown === 'phone' && <Switch id={`${id}-open`} label={ar ? 'التعليقات' : 'Comments'} description={ar ? 'تظهر فوق المنشور كما في التطبيق.' : 'Opened over the post, as in the app.'} checked={open} onChange={setOpen} />}
        {visible && !real && <Switch id={`${id}-sample`} label={ar ? 'عرض تعليقات تجريبية' : 'Show sample comments'} description={ar ? 'أمثلة من عندنا، ليست من عملاء.' : 'Our own examples, not from customers.'} checked={sample} onChange={setSample} />}
      </div>
    </div>
  );
}
