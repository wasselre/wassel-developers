/**
 * One compact line on the Content pages (P13.S7.3, S7.4): how many approved materials a price change or a sold-out
 * unit type has made outdated, with the way to them. Shown only to someone who may see the warnings, and only when
 * there are any.
 */
import { useLocation } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingClient } from '@/lib/marketingClients';
import { contentApi } from '@/lib/marketingContent/api';
import { StandardLink } from '@/components/ui/standard/Link';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useStudio } from '../StudioWorkspace';
import { useLoad } from '../studio/common';
import './content.css';

/** «مادة واحدة»، «مادتان»، «3 مواد»، «11 مادة». */
export function materialCount(n: number, ar: boolean): string {
  if (!ar) return `${n} ${n === 1 ? 'material' : 'materials'}`;
  if (n === 1) return 'مادة واحدة';
  if (n === 2) return 'مادتان';
  if (n >= 3 && n <= 10) return `${n} مواد`;
  return `${n} مادة`;
}

export function OutdatedLine() {
  const ar = useStandardLanguage() === 'ar';
  const s = useStudio();
  const location = useLocation();
  const { clientId } = useMarketingClient();
  const canSee = useHas('marketing', 'content.outdated_view');
  const read = useLoad(() => (canSee ? contentApi.flags(clientId, s.project || null, true) : Promise.resolve(null)), [canSee, clientId, s.project]);
  const waiting = read.data?.flags.filter((f) => f.state === 'open').length ?? 0;
  // A failed read is said, never hidden: no line would read as «nothing is outdated».
  if (read.error && !read.data) {
    return (
      <div className="mct-line mct-line--quiet" role="status">
        <span>{ar ? 'تعذّر التحقق من المواد التي تحتاج تحديثًا.' : 'Could not check which materials need an update.'}</span>
        <StandardLink to={`/m/outdated${location.search}`} tap>{ar ? 'فتحها' : 'Open them'}</StandardLink>
      </div>
    );
  }
  if (!waiting) return null;
  return (
    <div className="mct-line" role="status">
      <span>
        {ar
          ? `${materialCount(waiting, true)} ${waiting === 1 ? 'لم تعد مطابقة' : waiting === 2 ? 'لم تعودا مطابقتين' : 'لم تعد مطابقة'} لأسعار المشروع أو وحداته المتاحة.`
          : `${materialCount(waiting, false)} no longer ${waiting === 1 ? 'matches' : 'match'} the project's prices or available units.`}
      </span>
      <StandardLink to={`/m/outdated${location.search}`} tap>{ar ? 'مراجعتها' : 'Review them'}</StandardLink>
    </div>
  );
}
