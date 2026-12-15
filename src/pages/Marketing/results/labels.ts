import { monthWords, sourceLabel, type ResultsGroup, type ResultsLine } from '@/lib/marketingResults';
import type { Lang } from './shared';

/** A line's name in its group: a campaign, a source, a project or a month. */
export function lineLabel(line: ResultsLine, group: ResultsGroup, lang: Lang): string {
  const ar = lang === 'ar';
  if (group === 'source') return sourceLabel(line.key, lang);
  if (group === 'month') return monthWords(line.key, lang);
  if (line.key === 'none') return group === 'project' ? (ar ? 'بلا مشروع' : 'No project') : (ar ? 'لم تأتِ من حملة' : 'Not from a campaign');
  if (line.label) return line.key.startsWith('meta:') ? (ar ? `${line.label} (ميتا، غير مربوطة)` : `${line.label} (Meta, not linked)`) : line.label;
  if (line.key.startsWith('meta:')) return ar ? 'حملة ميتا غير مربوطة' : 'Unlinked Meta campaign';
  return ar ? 'بلا اسم' : 'No name';
}
