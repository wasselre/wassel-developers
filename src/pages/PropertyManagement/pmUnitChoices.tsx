/**
 * Unit choices that reach every unit (RV6-1, 7 Dec 2026). A unit list read with app_pm_portfolio holds at most 200 rows,
 * so a picker built on one read could not find, and its form's check before saving refused, the 201st unit and every one
 * after it (also one just added from the field). The picker now asks the server for what is typed (`q`), and a form's
 * check confirms the chosen unit by its id (app_pm_unit), never by looking for it in a list.
 *
 * Access is unchanged: both reads are the person's own pm.properties.view scope on the server.
 */
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {type PmApi,type Portfolio,type Row,type Unit,type UnitDetail} from '@/lib/propertyManagement/api';
import type {SearchOption} from '@/components/ui/standard/SearchPicker';
import {usePmLoad} from './parts';
import {usePmText} from './standardPm';

/** The unit's building, said once under its name in a picker. */
export function pmUnitOption(unit:Unit,isAr:boolean):SearchOption{
 const building=unit.building?String((isAr?unit.building.name:unit.building.name_en)||unit.building.name||unit.building.name_en||''):'';
 return {value:unit.id,label:unit.label,...(building?{description:building}:{})};
}

/** A unit that is gone, or that this person may no longer see, reads as null; any other failure is thrown. */
export async function pmConfirmUnit(api:PmApi,id:string):Promise<UnitDetail|null>{
 try{return await api.unit(id);}
 catch(reason){
  if(/42501|forbidden|permission|denied|not_allowed|\b(?:[a-z_]+_)?not_found\b/i.test(String(reason instanceof Error?reason.message:reason)))return null;
  throw reason;
 }
}

export interface PmUnitChoices{
 /** The server's answer to what is typed (the first 200 units before anything is typed). */
 units:Unit[];
 options:SearchOption[];
 /** Every active building the person sees (the read does not limit them). */
 buildings:Row[];
 /** How many units match what is typed; more than `units.length` means typing narrows it further. */
 total:number;
 /** False until the first read answers: a picker waits only for that, never for each later search. */
 ready:boolean;
 loading:boolean;
 error:string;
 /** For SearchPicker's onSearch. */
 onSearch:(query:string)=>void;
 retry:()=>Promise<void>;
 /** Read again with what is typed now (after a unit is added). */
 reload:()=>Promise<void>;
 /** The name of a unit seen in any answer, or remembered with `remember`. */
 labelOf:(id:string)=>string;
 /** A unit seen once keeps its name after the search changes (a chosen or newly added unit). */
 unitOf:(id:string)=>Unit|undefined;
 remember:(unit:Unit)=>void;
}

/**
 * The units a form may choose from. `filters` narrow the read the same way on the server (for example `{occupancy:'vacant'}`);
 * `enabled` false reads nothing.
 */
export function usePmUnitChoices(options:{filters?:Row;enabled?:boolean}={}):PmUnitChoices{
 const {isAr}=usePmText();
 const enabled=options.enabled??true,filters=options.filters??{},filterKey=JSON.stringify(filters);
 const [query,setQuery]=useState('');
 const needle=query.trim();
 const read=usePmLoad<Portfolio|null>(client=>enabled?client.portfolio(needle?{...filters,q:needle}:filters):Promise.resolve(null),[enabled,filterKey,needle]);
 // Keep the last answer while the next search is on its way, so the picker never empties or disables between keys.
 const [last,setLast]=useState<{key:string;value:Portfolio}|null>(null);
 const seen=useRef(new Map<string,Unit>());
 const [,bump]=useState(0);
 useEffect(()=>{
  if(!read.data)return;
  for(const unit of read.data.units)seen.current.set(unit.id,unit);
  setLast({key:filterKey,value:read.data});
 },[read.data,filterKey]);
 const current=read.data??(last?.key===filterKey?last.value:null);
 const units=useMemo(()=>current?.units??[],[current]);
 const remember=useCallback((unit:Unit)=>{seen.current.set(unit.id,unit);bump(n=>n+1);},[]);
 const unitOf=useCallback((id:string)=>seen.current.get(id),[]);
 const labelOf=useCallback((id:string)=>seen.current.get(id)?.label??'',[]);
 return {
  units,
  options:units.map(unit=>pmUnitOption(unit,isAr)),
  buildings:current?.buildings??[],
  total:current?.total??0,
  ready:!!current,
  loading:read.loading,
  error:read.error,
  onSearch:setQuery,
  retry:read.retry,
  reload:read.reload,
  labelOf,
  unitOf,
  remember,
 };
}
