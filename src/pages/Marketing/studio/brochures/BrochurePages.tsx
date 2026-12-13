/**
 * One brochure page by page on a phone or a laptop: a portrait one opens on the phone, a landscape one on the laptop,
 * and the switch turns it. Its page pictures are read here, so only for the brochure that is open.
 */
import { useState } from 'react';
import { DevicePreview, type Device } from '@/components/ui/standard/DevicePreview';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PostPreview, type PostPreviewProps, type PreviewMedia } from '@/components/ui/standard/PostPreview';
import type { brochureApi } from '@/lib/studioBrochures/client';
import { useStudio } from '../../StudioWorkspace';
import { useLoad } from '../common';
import { StudioFacts, type StudioFact } from '../pieces';
import { ActionButton, BrochureChip, useBrochureName, type BrochureDesk } from './common';
import { pagesText } from './reasons';
import { brochureActions, type Listed } from './rows';

export const deviceFor = (orientation: 'portrait' | 'landscape'): Device => (orientation === 'landscape' ? 'laptop' : 'phone');
export type ReadPages = (item: Listed) => Promise<Awaited<ReturnType<typeof brochureApi.brochure>> | null>;

/** Give it `key={item.row.id}`: a newly chosen brochure starts at its cover, on its own device. */
export function BrochurePages({ item, desk, account, readPages, heading = true }: {
  item: Listed;
  desk: BrochureDesk;
  /** The company's account when it has a name; the brochure speaks for itself otherwise. */
  account?: PostPreviewProps['account'];
  readPages: ReadPages;
  /** False inside a pop-up, whose title already names the brochure. */
  heading?: boolean;
}) {
  const s = useStudio(), { name, title } = useBrochureName();
  const b = item.row, ready = b.status === 'ready';
  const read = useLoad(() => (ready ? readPages(item) : Promise.resolve(null)), [b.id, b.status, b.finished_at, item.waiting]);
  const [device, setDevice] = useState<Device>(deviceFor(b.orientation));
  const [page, setPage] = useState(0);
  const picture = (url: string, number: number): PreviewMedia => ({ type: 'image', url, alt: s.text(`صفحة ${number} من ${name(b)}`, `Page ${number} of ${name(b)}`) });
  const pages = [...b.pages].sort((x, y) => x.page - y.page).flatMap((p) => {
    const url = read.data?.previews[p.path];
    return url ? [picture(url, p.page)] : [];
  });
  // Until the pages arrive the cover already on the card stands in, so the screen is never blank.
  const media = pages.length ? pages : item.cover ? [picture(item.cover, 1)] : [];
  const none = b.status === 'queued' || b.status === 'running'
    ? s.text('تظهر صفحاته هنا حين يكتمل صنعه', 'Its pages show here once it is made')
    : ready ? (read.loading ? s.text('تُفتح الصفحات…', 'Opening the pages…') : s.text('لا صور لصفحاته، افتح الملف', 'No page pictures; open the PDF')) : s.text('لا صفحات: لم يكتمل صنعه', 'No pages: it was not finished');
  const profile = b.profile_id ? desk.overview?.profiles.find((p) => p.id === b.profile_id) : null;
  const style = b.profile_id ? profile && (s.ar ? profile.name_ar : profile.name_en) : s.text('البروشور القياسي', 'The standard brochure');
  const facts: StudioFact[] = [
    ...(style ? [{ label: s.text('الملف', 'Profile'), value: style }] : []),
    { label: s.text('اللغة', 'Language'), value: b.language === 'ar' ? s.text('عربي', 'Arabic') : s.text('عربي وإنجليزي', 'Arabic and English') },
    { label: s.text('شكل الصفحة', 'Page shape'), value: b.orientation === 'portrait' ? s.text('طولي', 'Portrait') : s.text('عرضي', 'Landscape') },
    ...(b.pages.length ? [{ label: s.text('الصفحات', 'Pages'), value: pagesText(b.pages.length, s.ar) }] : []),
  ];
  const { next } = brochureActions(b, desk);
  return (
    <section className={`st-card br-open${heading ? '' : ' br-open--bare'}`} aria-label={s.text(`صفحات ${name(b)}`, `The pages of ${name(b)}`)}>
      {heading && <div className="br-open__head"><h2>{title(b)}</h2><BrochureChip row={b} /></div>}
      {read.error && <FailureBanner message={read.error} attempt={read.attempt} onRetry={read.retry} onClose={() => read.setError(null)} />}
      <div className="br-open__body">
        <DevicePreview switchable turn device={device} onDeviceChange={setDevice} label={s.text(`كيف تبدو صفحات ${name(b)}`, `How the pages of ${name(b)} look`)}>
          <PostPreview kind="document" account={account ?? { name: name(b) }} media={media} emptyText={none} index={page} onIndexChange={setPage} />
        </DevicePreview>
        <div className="br-open__side">
          <StudioFacts items={facts} />
          {pages.length > 1 && (
            <div className="br-thumbs" data-shape={b.orientation} role="group" aria-label={s.text('اذهب إلى صفحة', 'Go to a page')}>
              {pages.map((p, i) => (
                <button key={i} type="button" aria-current={i === page ? 'page' : undefined} aria-label={p.alt} onClick={() => setPage(i)}>
                  <img src={p.url} alt="" loading="lazy" /><bdi aria-hidden="true">{i + 1}</bdi>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="st-card__foot">
        {next && next !== 'pdf' && <ActionButton action={next} item={item} desk={desk} />}
        {ready && <ActionButton action="pdf" item={item} desk={desk} />}
      </div>
    </section>
  );
}
