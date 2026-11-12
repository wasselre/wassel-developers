// The units of one project that FULLY match the client's request, shown inline
// under a Finder card (operator, 2026-10-05). Only AVAILABLE units — sold and
// reserved never appear — and only units meeting EVERY requested criterion
// (type, bedrooms, budget, size; missing data counts as not meeting it), cheapest
// first: 3 shown, «Show all matching units» expands in place. It used to rank
// every unsold unit by a score and show the top 3, so a reserved unit at 60% or
// a partial fit could appear. Units already live in the browser store, so this is
// a pure client-side read (matchingUnits in unitScore.ts); it never changes the
// project's own match.
import { useMemo, useState } from 'react';
import { BedDouble, Bath, Ruler, Layers } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { unitsForProject, resolveUnitView } from '@/lib/projects/unitView';
import { matchingUnits } from '@/lib/matching/unitScore';
import type { MatchRequirementsInput } from '@/lib/matching/requirements';
import type { FinderMatch } from '@/lib/matching/projectFinder';
import { Button } from '@/components/ui/standard/Button';
import { money, number as formatNumber } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import '../followups.css';

const fmtNum = (n: number) => formatNumber(n, 0);
const FIRST = 3;

export default function SuggestedUnits({
  item, requirements, isAr, onSeeAll,
}: {
  item: FinderMatch;
  requirements: MatchRequirementsInput;
  isAr: boolean;
  /** Open the full units popup (the existing ProjectUnitsModal). */
  onSeeAll?: () => void;
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const [showAll, setShowAll] = useState(false);

  // Units link to All Projects. all_projects cards use their own id; our_projects
  // cards resolve to their master All-Projects link (`project`) — same rule as
  // ProjectUnitsModal, so the inline list and the full popup read the same set.
  const allProjectId = useMemo(() => {
    if (item.source !== 'our_projects') return item.project_id;
    const our = models.find((m) => m.name === 'our_projects');
    const rec = our ? (records[our.id] ?? []).find((r) => r.id === item.project_id) : null;
    const master = (rec?.data as Record<string, unknown> | undefined)?.project;
    const id = Array.isArray(master) ? master[0] : master;
    return typeof id === 'string' && id ? id : item.project_id;
  }, [item.source, item.project_id, models, records]);

  const { matching, total } = useMemo(() => {
    const store = { models, records };
    const raw = unitsForProject(store, allProjectId);
    if (raw.length === 0) return { matching: [], total: 0 };
    const views = raw.map((r) => resolveUnitView(store, r, { isAr }));
    return { matching: matchingUnits(views, requirements), total: views.length };
  }, [models, records, allProjectId, requirements, isAr]);

  if (total === 0) return null;
  const shown = showAll ? matching : matching.slice(0, FIRST);

  const lang = isAr ? 'ar' : 'en';
  return (
    <div className="fu-project__units" data-suggested-units>
      <div className="fu-row fu-row--between">
        <p className="fu-text fu-strong">
          {isAr ? <>الوحدات المطابقة لطلب العميل (<Num>{matching.length}</Num>) — المتاحة فقط</> : <>Units matching the request (<Num>{matching.length}</Num>) — available only</>}
        </p>
        {onSeeAll && (
          <Button tone="quiet" aria-haspopup="dialog" onClick={onSeeAll}>
            {isAr ? <>كل وحدات المشروع (<Num>{total}</Num>)</> : <>All project units (<Num>{total}</Num>)</>}
          </Button>
        )}
      </div>
      {matching.length === 0 && (
        <p className="fu-text">{L('لا توجد وحدة متاحة تطابق كل طلبات العميل في هذا المشروع.', 'No available unit in this project meets every part of the request.')}</p>
      )}
      {shown.map((unit) => {
        const price = unit.totalPrice != null ? money(unit.totalPrice, lang) : null;
        const area = unit.area != null ? `${fmtNum(unit.area)} ${L('م²', 'm²')}` : null;
        const label = unit.code || unit.unitNumber || L('وحدة', 'Unit');
        const type = unit.type ? (isAr ? unit.type.label_ar : unit.type.label_en) : null;
        return (
          <div key={unit.id} className="fu-unit">
            <span className="fu-unit__code"><Num>{label}</Num></span>
            {type && <span className="fu-unit__fact">{type}</span>}
            {unit.bedrooms != null && <span className="fu-unit__fact"><BedDouble aria-hidden="true" /><Num>{unit.bedrooms}</Num><span className="standard-visually-hidden">{L(' غرف', ' bedrooms')}</span></span>}
            {unit.bathrooms != null && <span className="fu-unit__fact"><Bath aria-hidden="true" /><Num>{unit.bathrooms}</Num><span className="standard-visually-hidden">{L(' دورات مياه', ' bathrooms')}</span></span>}
            {area && <span className="fu-unit__fact"><Ruler aria-hidden="true" /><Num>{area}</Num></span>}
            {unit.floor && <span className="fu-unit__fact"><Layers aria-hidden="true" />{isAr ? unit.floor.label_ar : unit.floor.label_en}</span>}
            {price && <span className="fu-unit__price"><Num>{price}</Num></span>}
          </div>
        );
      })}
      {matching.length > FIRST && (
        <div>
          <Button tone="quiet" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? (isAr ? <>أظهر أول <Num>{FIRST}</Num></> : <>Show the first <Num>{FIRST}</Num></>) : (isAr ? <>أظهر كل الوحدات المطابقة (<Num>{matching.length}</Num>)</> : <>Show all matching units (<Num>{matching.length}</Num>)</>)}
          </Button>
        </div>
      )}
    </div>
  );
}
