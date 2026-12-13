/** The brochures as cards with their covers, or as a compact list, under one row of filters. The ones waiting to be released come first. */
import { useState } from 'react';
import { Inbox } from 'lucide-react';
import { useStudio } from '../../StudioWorkspace';
import { StudioFilters } from '../common';
import { GridListSwitch, gridListPanel, StudioCard, StudioGrid, type GridList } from '../pieces';
import { BROCHURES, BrochureButtons, BrochureChip, BrochureDate, BrochureNotes, Cover, useBrochureName, type BrochureDesk } from './common';
import { matchesFilter, type FilterKey, type Listed } from './rows';

const FILTERS: FilterKey[] = ['waiting', 'making', 'failed', 'released'];
/** Which brochures show: none of the chips on shows them all. */
export function useBrochureFilter(list: Listed[], canRelease: boolean) {
  const [on, setOn] = useState<FilterKey[]>([]);
  const shown = on.length ? list.filter((x) => on.some((key) => matchesFilter(x, key, canRelease))) : list;
  return { on, setOn, shown };
}

interface ListProps { shown: Listed[]; desk: BrochureDesk; chosen?: string; onChoose: (item: Listed) => void }

/** The filter row and the Grid | List switch: one place, so the kit's filter row can take it over. */
export function BrochureBar({ list, filter, desk, layout, onLayout }: {
  list: Listed[]; filter: ReturnType<typeof useBrochureFilter>; desk: BrochureDesk; layout: GridList; onLayout: (next: GridList) => void;
}) {
  const s = useStudio();
  const label: Record<FilterKey, string> = {
    waiting: desk.canRelease ? s.text('تنتظر الاعتماد', 'Waiting to be released') : s.text('جاهز للمراجعة', 'Ready for review'),
    making: s.text('قيد الصنع', 'In the making'), failed: s.text('تعثّر', 'Failed'), released: s.text('مُعتمد للإرسال', 'Released to send'),
  };
  return (
    <div className="broch-bar">
      {desk.canMake
        ? <StudioFilters label={s.text('تصفية البروشورات', 'Filter the brochures')} noun={BROCHURES} on={filter.on} onChange={filter.setOn} shown={filter.shown.length} total={list.length}
            filters={FILTERS.map((key) => ({ key, label: label[key], count: list.filter((x) => matchesFilter(x, key, desk.canRelease)).length }))} />
        : <h2 id="broch-waiting">{label.waiting} <bdi className="broch-count">{list.length}</bdi></h2>}
      <GridListSwitch id="broch-layout" value={layout} onChange={onLayout} label={s.text('عرض البروشورات', 'How the brochures show')} />
    </div>
  );
}

export function BrochureList({ layout, ...props }: ListProps & { layout: GridList }) {
  const s = useStudio();
  return (
    <div {...gridListPanel('broch-layout', layout)}>
      {props.desk.canMake && <h2 className="standard-visually-hidden">{s.text('آخر البروشورات', 'The latest brochures')}</h2>}
      {props.shown.length === 0 ? <p className="broch-quiet">{s.text('لا بروشور بهذه الحالة الآن.', 'No brochure has this status now.')}</p>
        : layout === 'grid' ? <Cards {...props} /> : <Rows {...props} />}
    </div>
  );
}

function OpenCover({ item, chosen, onChoose, className }: { item: Listed; chosen?: string; onChoose: (item: Listed) => void; className: string }) {
  const s = useStudio(), { name } = useBrochureName();
  return (
    <button type="button" className={className} aria-pressed={chosen === item.row.id} aria-label={s.text(`اعرض صفحات ${name(item.row)}`, `Show the pages of ${name(item.row)}`)} onClick={() => onChoose(item)}>
      <Cover item={item} />
    </button>
  );
}

function Cards({ shown, desk, chosen, onChoose }: ListProps) {
  const { name, title } = useBrochureName();
  return (
    <StudioGrid className="broch-cards">
      {shown.map((item) => (
        <StudioCard key={item.row.id} label={name(item.row)} className={`broch-card${chosen === item.row.id ? ' broch-card--chosen' : ''}`} foot={<BrochureButtons item={item} desk={desk} />}>
          <OpenCover className="broch-cover" item={item} chosen={chosen} onChoose={onChoose} />
          <div className="broch-card__words">
            <h3>{title(item.row)}</h3>
            <BrochureDate row={item.row} />
            <BrochureChip row={item.row} />
          </div>
          <BrochureNotes row={item.row} />
        </StudioCard>
      ))}
    </StudioGrid>
  );
}

function Rows({ shown, desk, chosen, onChoose }: ListProps) {
  const { title } = useBrochureName();
  return (
    <ul className="st-card broch-rows">
      {shown.map((item) => (
        <li key={item.row.id} className={chosen === item.row.id ? 'broch-row broch-row--chosen' : 'broch-row'}>
          <OpenCover className="broch-row__cover" item={item} chosen={chosen} onChoose={onChoose} />
          <div className="broch-row__words"><h3>{title(item.row)}</h3><BrochureDate row={item.row} /></div>
          <div className="broch-row__chip"><BrochureChip row={item.row} /></div>
          <div className="broch-row__buttons"><BrochureButtons item={item} desk={desk} /></div>
          <div className="broch-row__notes"><BrochureNotes row={item.row} /></div>
        </li>
      ))}
    </ul>
  );
}

/** For someone who may release and has nothing to release. */
export function NothingWaiting() {
  const s = useStudio();
  return (
    <p className="broch-nothing"><Inbox aria-hidden="true" /><span>{s.text('لا بروشورات تنتظر الاعتماد الآن. يظهر هنا كل بروشور يُصنع حتى تعتمده.', 'Nothing is waiting to be released. Every brochure that is made shows here until you release it.')}</span></p>
  );
}
