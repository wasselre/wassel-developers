/**
 * The request as a person would meet it: the real phone with the finished file, the caption and the company's account,
 * for the first place it goes to. Before there is a file it shows the words for the design, and before those it says so.
 */
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import type { Asset, Content } from '@/lib/marketingOS/app';
import type { Placement } from '@/lib/marketingOS/planning';
import { useStudio } from '../../StudioWorkspace';
import { StudioCard, useStudioAccount, WordsArt } from '../pieces';
import { RequestFold } from './RequestFold';
import { shotOf, wordsOf } from './previewOf';
import { useFinishedFiles } from './useFinishedFiles';

export function RequestPreview({ content, catalog, finals, fields, video, noCaption, folded }: {
  content: Content; catalog: readonly Placement[]; finals: readonly Asset[];
  /** The fields as they are on the page now, saved or not. */
  fields: Record<string, string>; video: boolean; noCaption: boolean;
  /** One line that opens, on a phone: the request's own words and files come first there. */
  folded?: boolean;
}) {
  const s = useStudio();
  const narrow = useNarrowScreen();
  const { account, color } = useStudioAccount();
  const finished = useFinishedFiles(finals);
  const shot = shotOf(content, catalog, finished.files, s.ar);
  const { headline, lines } = wordsOf(fields, video);
  const words = !finals.length && Boolean(headline);
  const caption = noCaption ? undefined : fields.caption?.trim() || undefined;
  const title = s.text('المعاينة', 'Preview');
  const device = (
      <DevicePreview size={narrow ? 'small' : 'medium'} caption={null} label={s.text('كيف سيظهر المحتوى', 'How the content will look')}>
        <PostPreview
          kind={shot.kind} platform={shot.platform} format={shot.format} account={account} caption={caption} sponsored={content.purpose === 'paid'}
          media={shot.files.map((f) => ({ type: f.type, url: f.url, alt: f.title, poster: f.type === 'video' ? f.still : undefined }))}
          mediaSlot={words ? <WordsArt format={shot.format} headline={headline} lines={lines} className={shot.kind === 'reel' ? 'rp-reel-words' : undefined} logoUrl={account.avatarUrl} color={color} /> : undefined}
          emptyText={finished.loading ? s.text('جارٍ فتح الملف…', 'Opening the file…')
            : finished.failed ? s.text('تعذّر فتح الملف هنا', 'The file could not be opened here')
              : finals.length ? s.text('لا معاينة لهذا النوع من الملفات', 'No preview for this kind of file')
                : video ? s.text('لا فيديو بعد', 'No video yet') : undefined}
        />
      </DevicePreview>
  );
  if (folded) return <div className="rp-folds"><RequestFold title={title} start={shot.placeName}>{device}</RequestFold></div>;
  return <StudioCard title={title} tools={shot.placeName && <span className="rp-quiet">{shot.placeName}</span>}>{device}</StudioCard>;
}
