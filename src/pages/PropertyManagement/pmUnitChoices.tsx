/**
 * Unit choices that reach every unit (RV6-1, 7 Dec 2026). A unit list read with app_pm_portfolio holds at most 200 rows,
 * so a picker built on one read could not find, and its form's check before saving refused, the 201st unit and every one
 * after it (also one just added from the field). The picker now asks the server for what is typed (`q`), and a form's
 * check confirms the chosen unit by its id (app_pm_unit), never by looking for it in a list.
 *
 * Access is unchanged: both reads are the person's own pm.properties.view scope on the server.
 */
import {useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react';
import {PmApiContext,type PmApi,type Portfolio,type Row,type Unit,type UnitDetail} from '@/lib/propertyManagement/api';
import type {SearchOption} from '@/components/ui/standard/SearchPicker';
import {usePmLoad} from './parts';
import {usePmText} from './standardPm';

/** The unit's building, said once under its name in a picker. */
export function pmUnitOption(unit:Unit,isAr:boolean):SearchOption{
 const building=unit.building?String((isAr?unit.building.name:unit.building.name_en)||unit.building.name||unit.building.name_en||''):'';
 // What the server's search also matches (UI-2): the picker filters its answer again on the page, so it must not drop them.
 const keywords=[unit.unit_number,unit.building?.name,unit.building?.name_en,unit.project?.name].filter(Boolean).join(' ');
 return {value:unit.id,label:unit.label,...(building?{description:building}:{}),...(keywords?{keywords}:{})};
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
 /** For SearchPicker's onSearch: settles when the answer for that text has arrived, and rejects when it fails, so the
  *  picker says «searching» until then and never shows a false «no results» or add button meanwhile (UI-1). */
 onSearch:(query:string)=>Promise<void>;
 /** What the last finished search was for ('' before anything is typed). */
 query:string;
 /** A search is on its way (for a form that draws its own search box rather than a SearchPicker). */
 searching:boolean;
 /** The last search failed; the earlier answer is still shown. */
 searchFailed:boolean;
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
 const {isAr}=usePmText(),api=useContext(PmApiContext);
 const enabled=options.enabled??true,filters=options.filters??{},filterKey=JSON.stringify(filters);
 // The first read (nothing typed) follows the person's access like every PM read; each search is its own read.
 const base=usePmLoad<Portfolio|null>(client=>enabled?client.portfolio(filters):Promise.resolve(null),[enabled,filterKey]);
 const [answer,setAnswer]=useState<{key:string;query:string;value:Portfolio}|null>(null);
 const ticket=useRef(0),filtersRef=useRef(filters);filtersRef.current=filters;
 const seen=useRef(new Map<string,Unit>());
 const [,bump]=useState(0);
 useEffect(()=>{if(base.data)for(const unit of base.data.units)seen.current.set(unit.id,unit);},[base.data]);
 const [state,setState]=useState({searching:false,failed:false});
 const onSearch=useCallback(async(query:string)=>{
  const request=++ticket.current,needle=query.trim();
  if(!needle||!enabled){setAnswer(null);setState({searching:false,failed:false});return;}
  setState(old=>({...old,searching:true}));
  let value:Portfolio;
  try{value=await api.portfolio({...filtersRef.current,q:needle});}
  catch(reason){if(request===ticket.current)setState({searching:false,failed:true});throw reason;}
  if(request!==ticket.current)return;
  for(const unit of value.units)seen.current.set(unit.id,unit);
  setAnswer({key:filterKey,query:needle,value});
  setState({searching:false,failed:false});
 },[api,enabled,filterKey]);
 const current=(answer?.key===filterKey?answer.value:null)??base.data;
 const units=useMemo(()=>current?.units??[],[current]);
 const remember=useCallback((unit:Unit)=>{seen.current.set(unit.id,unit);bump(n=>n+1);},[]);
 const unitOf=useCallback((id:string)=>seen.current.get(id),[]);
 const labelOf=useCallback((id:string)=>seen.current.get(id)?.label??'',[]);
 const reload=useCallback(async()=>{if(answer)await onSearch(answer.query);else await base.reload();},[answer,base,onSearch]);
 return {
  units,
  options:units.map(unit=>pmUnitOption(unit,isAr)),
  buildings:base.data?.buildings??answer?.value.buildings??[],
  total:current?.total??0,
  ready:!!base.data,
  loading:base.loading,
  error:base.error,
  onSearch,
  query:answer?.key===filterKey?answer.query:'',
  searching:state.searching,
  searchFailed:state.failed,
  retry:base.retry,
  reload,
  labelOf,
  unitOf,
  remember,
 };
}
