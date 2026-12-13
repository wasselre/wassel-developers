/** One writing profile in the list: a small sample post, when to use it, its goals, and how its samples came out. */
import { Link } from 'react-router-dom';
import { PenLine } from 'lucide-react';
import { profilePiecesToLines } from '@/lib/studioWriter/core';
import { writerAttentionText, type ProfileRow, type ProfileVersion } from '@/lib/studioWriter/client';
import { Status, useStudio } from '../../StudioWorkspace';
import { WordsArt } from '../pieces';
import { goalLabel, samplePassed, samplesText, STATUS } from './shared';

export function ProfileTile({ p, version: v, color }: { p: ProfileRow; version?: ProfileVersion; color?: string }) {
  const s = useStudio();
  const samples = v?.samples ?? [];
  const sample = samples.find(samplePassed) ?? samples[0];
  const lines = sample && v && profilePiecesToLines(v.spec.design.pieces, sample.words);
  const says = v ? (s.ar ? v.spec.description_ar : v.spec.description_en) : p.error ? writerAttentionText(p.error, s.ar) : s.text('يقرأ المنشورات ويكتب الملف…', 'Reading the posts and drafting…');
  return (
    <Link className="wp-tile" to={`/m/studio/profiles/${p.id}`}>
      <span className="wp-tile__post">
        {lines
          ? <WordsArt format="4:5" headline={lines.headline} subline={lines.sub} lines={lines.benefits} color={color} />
          : <span className="wp-tile__none"><PenLine aria-hidden="true" />{s.text('لا عينة بعد', 'No sample yet')}</span>}
      </span>
      <span className="wp-tile__text">
        <span className="wp-tile__head"><strong>{s.ar ? p.name_ar : p.name_en}</strong><Status tone={STATUS[p.status].tone}>{s.ar ? STATUS[p.status].ar : STATUS[p.status].en}</Status></span>
        <span className="wp-tile__says">{says}</span>
        {v && v.spec.job.goals_suited.length > 0 && <span className="wp-tile__goals">{v.spec.job.goals_suited.slice(0, 3).map((g) => goalLabel(g, s.ar)).join(' · ')}</span>}
        <span className="wp-tile__foot">
          <span><bdi>{s.text(`ملف ${p.profile_no}`, `Profile ${p.profile_no}`)}</bdi> · {p.origin === 'starter' ? s.text('ملف جاهز', 'Starter') : s.text('من منشوراتنا', 'From our posts')}</span>
          {samples.length > 0 && <strong>{s.text(`العينات: ${samplesText(samples, true)}`, `Samples: ${samplesText(samples, false)}`)}</strong>}
        </span>
      </span>
    </Link>
  );
}
