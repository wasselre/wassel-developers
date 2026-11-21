import {useState} from 'react';
import type {DataSort} from '@/components/ui/standard/DataList';
export interface RecordListPosition {limit:number; sort?:DataSort}
export interface RecordListControl {limit:number; sort?:DataSort; onLimitChange:(limit:number)=>void; onSortChange:(sort:DataSort)=>void}
/** Kept by the record, so replacing its body with a child task preserves loaded rows and sorting. */
export function useRecordLists(){
 const [positions,setPositions]=useState<Record<string,RecordListPosition>>({});
 return (key:string):RecordListControl=>({
  limit:positions[key]?.limit??50,sort:positions[key]?.sort,
  onLimitChange:limit=>setPositions(old=>({...old,[key]:{...old[key],limit}})),
  onSortChange:sort=>setPositions(old=>({...old,[key]:{limit:old[key]?.limit??50,sort}}))
 });
}
