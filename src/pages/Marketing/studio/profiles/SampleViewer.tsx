/**
 * A profile's own samples, one at a time, on the phone: the goal, how the sample came out, what the check found, then the
 * post as it would read. It opens on the first sample with something to look at, so an issue is never a press away.
 */
import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { profilePiecesToLines, type ProfileSample } from '@/lib/studioWriter/core';
import { Status, useStudio } from '../../StudioWorkspace';
import { WordsArt, type StudioAccount } from '../pieces';
import { goalLabel, samplePassed } from './shared';

type Pieces = { key: string; count_max: number }[];

export function SampleViewer({ samples, pieces, cta, account, emptyText }: {
  samples: ProfileSample[];
  pieces: Pieces;
  /** The profile's default call to action: the button a paid sample was written for. */
  cta: string;
  account: StudioAccount;
  /** What the empty phone says while there is no sample. */
  emptyText: string;
}) {
  const s = useStudio();
  const [at, setAt] = useState(() => Math.max(0, samples.findIndex((x) => !samplePassed(x))));
  const x = samples[Math.min(at, samples.length - 1)];
  const lines = x && profilePiecesToLines(pieces, x.words);
  const facts = x ? (s.ar ? x.fact_issues_ar ?? x.fact_issues : x.fact_issues) : [];
  const shapes = x ? (s.ar ? x.shape_issues_ar ?? x.shape_issues : x.shape_issues) : [];
  const gap = x && (s.ar ? x.gap_ar || x.gap : x.gap);
  const Back = s.ar ? ChevronRight : ChevronLeft, Forward = s.ar ? ChevronLeft : ChevronRight;
  return (
    <div className="wp-sample">
      {x && (
        <>
          <div className="wp-sample__head">
            <div className="wp-sample__what">
              <strong className="wp-sample__goal">{goalLabel(x.goal, s.ar)}</strong>
              <Status tone={samplePassed(x) ? 'success' : 'attention'}>{samplePassed(x) ? s.text('نجحت', 'Passed') : s.text('فيها ملاحظات', 'Has issues')}</Status>
            </div>
            {samples.length > 1 && (
              <div className="wp-sample__steps" role="group" aria-label={s.text('العينات', 'The samples')}>
                <IconButton label={s.text('العينة السابقة', 'Previous sample')} icon={<Back />} disabled={at === 0} onClick={() => setAt(at - 1)} />
                <span role="status"><bdi>{s.text(`${at + 1} من ${samples.length}`, `${at + 1} of ${samples.length}`)}</bdi></span>
                <IconButton label={s.text('العينة التالية', 'Next sample')} icon={<Forward />} disabled={at >= samples.length - 1} onClick={() => setAt(at + 1)} />
              </div>
            )}
          </div>
          {(facts.length > 0 || shapes.length > 0 || gap) && (
            <ul className="wp-issues">
              {facts.map((t, i) => <li key={`f${i}`} className="wp-issues__fact" dir="auto">{t}</li>)}
              {shapes.map((t, i) => <li key={`s${i}`} dir="auto">{t}</li>)}
              {gap && <li dir="auto">{gap}</li>}
            </ul>
          )}
        </>
      )}
      <DevicePreview label={x ? s.text('عينة من كلام الملف', 'A sample this profile wrote') : emptyText} caption={x ? s.text('معاينة · عينة', 'Preview · Sample') : undefined}>
        <PostPreview platform="instagram" kind={x?.purpose === 'paid' ? 'ad' : 'feed'} sponsored={x?.purpose === 'paid'} format="4:5" account={account.account} emptyText={emptyText}
          mediaSlot={lines ? <WordsArt format="4:5" headline={lines.headline} subline={lines.sub} lines={lines.benefits} logoUrl={account.account.avatarUrl} color={account.color} /> : undefined}
          caption={x?.words.caption} cta={x?.purpose === 'paid' ? cta : undefined} />
      </DevicePreview>
    </div>
  );
}
