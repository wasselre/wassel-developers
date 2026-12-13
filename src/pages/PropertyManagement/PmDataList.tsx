/**
 * The shared list as every Property management page uses it: a table where the page has room for one, the phone's cards
 * where it has not, such as a tablet beside the side menu (pmRoom.tsx). Import it from here, never from the kit, so no
 * list in this workspace can hide a column behind a sideways swipe.
 */
import { DataList as StandardDataList, type DataListProps, type DataRow } from '@/components/ui/standard/DataList';
import { usePmCards } from './pmRoom';

export type { DataColumn, DataRow, DataSort } from '@/components/ui/standard/DataList';

export function DataList<T extends DataRow>(props: DataListProps<T>) {
  const cards = usePmCards();
  return <StandardDataList<T> {...props} cards={props.cards || cards} />;
}
