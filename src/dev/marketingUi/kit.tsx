/** The redesign's shared pieces on one page (marketing-ui-preview.html#/kit), each with sample content, for review. */
import { useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useUndo } from '@/components/ui/standard/UndoProvider';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { FormatPicker } from '@/components/ui/standard/FormatPicker';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { PLATFORM_KEYS, PlatformMark } from '@/components/ui/standard/PlatformMark';
import { PostPreview, type PreviewMedia } from '@/components/ui/standard/PostPreview';
import { FORMAT_KEYS } from '@/lib/studioDesigner/core/formats';
import { ViewSwitch } from '@/components/ui/standard/ViewSwitch';
import { designerSizes, placementSizes } from '@/pages/Marketing/lib/sizeChoices';
import { MarketingFilterRow } from '@/pages/Marketing/MarketingFilterRow';
import { MarketingPageHead } from '@/pages/Marketing/MarketingPageHead';
import { PostWithComments } from '@/components/ui/standard/PostWithComments';
import { WhatsAppPreview, type WhatsAppMessage } from '@/components/ui/standard/WhatsAppPreview';
import { picture } from './base';
import { placements } from './lanes/planning';
import reel from './media/sample-reel.mp4';

const card = 'grid gap-4 content-start rounded-2xl border border-[rgba(107,66,38,0.2)] bg-white p-4';
function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section id={id} className="grid gap-4" data-kit={id}><h2 className="font-tajawal text-xl font-bold">{title}</h2>{children}</section>;
}

/** A window with rows to remove: Undo stands over the window and Tab reaches it. */
function RemoveInWindow({ t }: { t: (a: string, e: string) => string }) {
  const all = [t('منشور الأحد', 'Sunday’s post'), t('منشور الثلاثاء', 'Tuesday’s post'), t('منشور الخميس', 'Thursday’s post')];
  const [open, setOpen] = useState(false), [rows, setRows] = useState(all);
  const { show } = useUndo();
  const remove = (row: string) => { const before = rows; setRows(before.filter((r) => r !== row)); show({ message: t('حُذف المنشور من الأسبوع.', 'The post was removed from the week.'), undo: () => setRows(before) }); };
  return <>
    <Button tone="secondary" onClick={() => setOpen(true)}>{t('افتح النافذة', 'Open the window')}</Button>
    <Overlay open={open} onClose={() => setOpen(false)} title={t('أسبوع من المنشورات', 'A week of posts')} primary={{ label: t('تم', 'Done'), onClick: () => setOpen(false) }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setOpen(false) }}>
      <ul className="grid gap-2">{rows.map((row) => <li key={row} className="flex items-center justify-between gap-3"><span>{row}</span><Button tone="quiet" aria-label={`${t('حذف', 'Remove')} ${row}`} onClick={() => remove(row)}>{t('حذف', 'Remove')}</Button></li>)}</ul>
    </Overlay>
  </>;
}

export function KitPage() {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const [placementsChosen, setPlacements] = useState<string[]>(['instagram_feed', 'instagram_story']);
  const [sizes, setSizes] = useState<string[]>(['4x5']);
  const [view, setView] = useState('grid'), [query, setQuery] = useState(''), [status, setStatus] = useState('all'), [type, setType] = useState('all'), [owner, setOwner] = useState('all');
  const nothing = () => undefined;
  const account = { name: t('واحة هومز', 'Waha Homes'), handle: 'waha.homes', place: t('الرياض، المملكة العربية السعودية', 'Riyadh, Saudi Arabia') };
  const image = (seed: number, ratio: Parameters<typeof picture>[1], words = ''): PreviewMedia => ({ type: 'image', url: picture(seed, ratio, words), alt: t('واجهة المشروع', 'The project’s front') });
  const video: PreviewMedia = { type: 'video', url: reel, alt: t('جولة في المشروع', 'A walk through the project'), poster: picture(5, '9:16') };
  const caption = t('ثلاث غرف نوم وصالة تفتح على الحديقة. اطلب المخطط اليوم.', 'Three bedrooms and a living room that opens to the garden. Ask for the plan today.');
  const label = t('كيف سيظهر المنشور', 'How the post will look');
  const template: WhatsAppMessage = {
    header: { type: 'image', url: picture(0, '16:9'), name: t('واجهة المشروع', 'The project’s front') },
    body: t('*بيتك يبدأ هنا*\nأهلاً {{1}}، فتحنا حجز زيارات مشروع الواحة: ثلاث غرف وحديقة خاصة.', '*Your home starts here*\nHello {{1}}, visits to the Waha project are now open: three bedrooms and a private garden.'),
    footer: t('للإيقاف أرسل: إيقاف', 'Reply STOP to opt out'),
    buttons: [{ text: t('عرض المشروع', 'View the project'), kind: 'link' }, { text: t('احجز زيارة', 'Book a visit'), kind: 'form' }],
  };
  return (
    <div className="grid gap-8 py-2">
      <h1 className="font-tajawal text-[28px] font-bold">{t('القطع المشتركة', 'Shared pieces')}</h1>

      <Part id="head" title={t('رأس الصفحة', 'The page head')}>
        <div className="app-marketing"><MarketingPageHead title={t('المنشورات', 'Posts')} help={t('كل منشورات الشركة، وأين وصل كل منها.', 'Every post of the company, and where each one stands.')}
          views={<ViewSwitch id="kit-view" panelId="kit-panel" label={t('العرض', 'View')} value={view} onChange={setView} items={[{ key: 'grid', label: t('صور', 'Pictures') }, { key: 'list', label: t('قائمة', 'List') }]} />}
          primary={{ label: t('محتوى جديد', 'New content'), onClick: nothing }} secondary={{ label: t('تخطيط دفعة', 'Plan a batch'), onClick: nothing }}
          menu={[{ key: 'batches', label: t('الدفعات', 'Batches'), onClick: nothing }, { key: 'export', label: t('تنزيل القائمة', 'Download the list'), onClick: nothing, disabledReason: t('لا منشورات بعد.', 'No posts yet.') }]} /></div>
        <div className="app-marketing"><MarketingPageHead title={t('حملة شقق الواحة', 'Oasis flats campaign')} kind="C-157" tags={[{ key: 'status', label: t('ليست في Meta', 'Not in Meta') }]}
          back={<a className="app-back" href="#/kit">{ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {t('جميع الحملات', 'All campaigns')}</a>}
          secondary={{ label: t('إضافة محتوى', 'Add content'), onClick: nothing }} /></div>
        <div id="kit-panel" role="tabpanel" aria-labelledby="kit-view-tab-grid" hidden />
      </Part>

      <Part id="window" title={t('نافذة يُحذف فيها شيء', 'A window where something is removed')}><div className={card}><RemoveInWindow t={t} /></div></Part>

      <Part id="filters" title={t('صف التصفية', 'The filter row')}>
        <MarketingFilterRow label={t('تصفية المنشورات', 'Filter the posts')} resultCount={12} totalShownElsewhere onClear={() => { setQuery(''); setStatus('all'); setType('all'); }}
          search={{ value: query, onChange: setQuery, label: t('ابحث في المنشورات', 'Search the posts'), placeholder: t('العنوان أو الرقم', 'Title or number') }}
          filters={[{ key: 'status', label: t('الحالة', 'Status'), value: status, onChange: setStatus, options: [{ value: 'all', label: t('كل الحالات', 'All statuses') }, { value: 'approved', label: t('معتمد', 'Approved') }, { value: 'published', label: t('منشور', 'Published') }] }]}
          more={[{ key: 'type', label: t('النوع', 'Type'), value: type, onChange: setType, options: [{ value: 'all', label: t('كل الأنواع', 'All types') }, { value: 'image', label: t('صورة', 'Picture') }, { value: 'video', label: t('فيديو', 'Video') }] }]} />
        <MarketingFilterRow label={t('تصفية الحملات', 'Filter the campaigns')} resultCount={4} onClear={() => setOwner('all')}
          filters={[{ key: 'period', label: t('الفترة', 'Period'), value: 'd30', onChange: nothing, options: [{ value: 'd30', label: t('آخر 30 يوماً', 'Last 30 days') }, { value: 'd7', label: t('آخر 7 أيام', 'Last 7 days') }] },
            { key: 'owner', label: t('الحملة', 'Campaign'), value: owner, onChange: setOwner, options: [{ value: 'all', label: t('كل الحملات', 'All campaigns') }, { value: 'waha', label: t('حملة الواحة', 'Waha campaign') }] }]} />
      </Part>

      <Part id="marks" title={t('علامات المنصات', 'Platform marks')}>
        <div className={`${card} grid-cols-3 md:grid-cols-9`}>
          {PLATFORM_KEYS.map((key) => <span key={key} className="grid justify-items-center gap-2"><PlatformMark platform={key} size={48} named /><PlatformMark platform={key} /><PlatformMark platform={key} size={24} /></span>)}
        </div>
      </Part>

      <Part id="phones" title={t('الهاتف', 'The phone')}>
        <div className="grid gap-4 md:grid-cols-3">
          <div className={card}><DevicePreview label={label}><PostPreview kind="feed" platform="instagram" account={account} media={[image(0, '4:5', t('بيتك يبدأ هنا', 'Your home starts here')), image(1, '4:5'), image(2, '4:5')]} caption={caption} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="story" platform="instagram" account={account} media={[image(1, '9:16', t('يوم الزيارات', 'Open day'))]} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="reel" platform="instagram" account={{ ...account, place: t('الرياض', 'Riyadh') }} media={[image(5, '9:16', t('جولة في البيت', 'A walk through'))]} caption={t('جولة في الشقة النموذجية.', 'A walk through the model home.')} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="ad" platform="instagram" format="1:1" sponsored account={account} media={[image(3, '1:1'), image(4, '1:1'), image(6, '1:1')]} headline={t('شقق تبدأ من 640,000 ريال', 'Homes from 640,000 SAR')} caption={caption} cta={t('اطلب التفاصيل', 'Ask for details')} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="reel" platform="tiktok" account={account} media={[image(5, '9:16')]} caption={caption} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="feed" platform="linkedin" account={account} headline={t('ثلاث غرف تطل على الحديقة', 'Three rooms over the garden')} caption={caption} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="reel" platform="instagram" account={account} media={[video]} caption={caption} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="ad" platform="instagram" format="9:16" sponsored account={account} media={[image(1, '9:16', t('يوم الزيارات', 'Open day'))]} headline={t('زر المشروع هذا الأسبوع', 'Visit this week')} cta={t('احجز زيارة', 'Book a visit')} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="document" account={{ name: t('بروشور مشروع الواحة', 'Waha brochure') }} media={[1, 2, 3, 4].map((seed) => image(seed, '4:5'))} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label}><PostPreview kind="page" account={{ name: t('واحة هومز', 'Waha Homes'), handle: 'waha.example' }} media={[image(3, '16:9')]} headline={t('مشروع الواحة', 'Waha project')} caption={caption} cta={t('اطلب المخطط', 'Ask for the plan')} /></DevicePreview></div>
          <div className={card}><DevicePreview label={label} size="small"><PostPreview kind="story" platform="instagram" account={account} emptyText={t('لا تصميم بعد', 'No design yet')} /></DevicePreview></div>
        </div>
      </Part>

      <Part id="comments" title={t('التعليقات', 'Comments')}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className={card}><PostWithComments label={label} post={{ kind: 'feed', platform: 'instagram', account, caption, media: [image(0, '4:5', t('بيتك يبدأ هنا', 'Your home starts here')), image(1, '4:5')] }} /></div>
          <div className={card}><PostWithComments label={label} device="laptop" post={{ kind: 'feed', platform: 'instagram', account, caption, media: [image(0, '4:5', t('بيتك يبدأ هنا', 'Your home starts here')), image(1, '4:5')] }} /></div>
        </div>
      </Part>

      <Part id="chat" title={t('محادثة واتساب', 'The WhatsApp chat')}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className={card}><DevicePreview label={t('كيف تصل الرسالة', 'How the message arrives')}><WhatsAppPreview business={{ name: account.name, nameApproved: true }} message={template} samples={[t('أحمد', 'Ahmad')]} reply={t('أبغى زيارة يوم الخميس', 'I would like a visit on Thursday')} answer={t('تمام، الخميس الساعة 5 العصر يناسبك؟', 'Great. Does Thursday at 5 pm suit you?')} /></DevicePreview></div>
          <div className={card}><DevicePreview label={t('كيف تصل الرسالة', 'How the message arrives')}><WhatsAppPreview business={{ name: account.name }} message={{ header: { type: 'text', text: t('بيتك يبدأ هنا', 'Your home starts here') }, body: `${template.body}\n\n${Array.from({ length: 9 }, () => caption).join('\n\n')}`, buttons: template.buttons }} /></DevicePreview></div>
          <div className={`${card} md:col-span-2`}><DevicePreview label={t('كيف تصل الرسالة', 'How the message arrives')} device="laptop"><WhatsAppPreview business={{ name: account.name }} message={template} samples={[t('أحمد', 'Ahmad')]} reply={t('أبغى زيارة يوم الخميس', 'I would like a visit on Thursday')} /></DevicePreview></div>
          <div className={card}><DevicePreview label={t('كيف تصل الرسالة', 'How the message arrives')} size="small"><WhatsAppPreview business={{ name: account.name }} message={{ body: '' }} /></DevicePreview></div>
        </div>
      </Part>

      <Part id="laptops" title={t('الحاسوب والتبديل', 'The laptop and the switch')}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className={card}><DevicePreview label={label} switchable><PostPreview kind="feed" platform="instagram" account={account} media={[image(0, '4:5', t('بيتك يبدأ هنا', 'Your home starts here')), image(1, '4:5'), image(2, '4:5')]} caption={caption} /></DevicePreview></div>
          <Laptop label={label}><PostPreview kind="story" platform="instagram" account={account} media={[image(1, '9:16', t('يوم الزيارات', 'Open day'))]} /></Laptop>
          <Laptop label={label}><PostPreview kind="ad" format="1:1" sponsored platform="instagram" cta={t('اطلب التفاصيل', 'Ask for details')} account={account} media={[image(0, '4:5', t('بيتك يبدأ هنا', 'Your home starts here'))]} caption={caption} /></Laptop>
          <Laptop label={label}><PostPreview kind="reel" platform="instagram" account={account} media={[video]} caption={caption} /></Laptop>
          <Laptop label={t('صفحات البروشور', 'The brochure’s pages')}><PostPreview kind="document" account={{ name: t('بروشور مشروع الواحة', 'Waha brochure') }} media={[1, 2, 3, 4].map((seed) => image(seed, '16:9'))} /></Laptop>
          <Laptop label={label}><PostPreview kind="page" account={{ name: t('واحة هومز', 'Waha Homes'), handle: 'waha.example' }} media={[image(3, '16:9')]} headline={t('مشروع الواحة', 'Waha project')} caption={caption} cta={t('اطلب المخطط', 'Ask for the plan')} /></Laptop>
          <Laptop label={label}><PostPreview kind="feed" platform="instagram" account={account} headline={t('ثلاث غرف تطل على الحديقة', 'Three rooms over the garden')} caption={caption} /></Laptop>
        </div>
      </Part>

      <Part id="formats" title={t('اختيار المقاس', 'Choosing a size')}>
        <div className={card}>
          <FormatPicker multiple label={t('أين يظهر؟', 'Where will it show?')} value={placementsChosen} onChange={setPlacements} options={placementSizes(placements, ar)} keepOne={t('اختر مكاناً واحداً على الأقل.', 'Choose at least one place.')} />
        </div>
        <div className={card}>
          <FormatPicker multiple label={t('مقاسات التصميم', 'Design sizes')} value={sizes} onChange={setSizes} options={designerSizes(FORMAT_KEYS, ar)} keepOne={t('اختر مقاساً واحداً على الأقل.', 'Choose at least one size.')} />
        </div>
      </Part>
    </div>
  );
}
function Laptop({ label, children }: { label: string; children: ReactNode }) {
  return <div className={card}><DevicePreview label={label} device="laptop">{children}</DevicePreview></div>;
}
