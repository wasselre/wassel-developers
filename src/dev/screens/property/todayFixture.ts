/** Original Today DTOs; optional money keys are absent when their original read grant is absent. */
import type {PmApi,Row} from '@/lib/propertyManagement/api';
export function todayFixture(base:PmApi,o:{status:string;money:string}){
 const calls:Array<{name:string;args:unknown[]}>=[];
 let denied=false,failed=false;
 const series=(kind:string,make:(i:number)=>Row)=>o.status==='empty'?[]:Array.from({length:62},(_,index)=>({id:'today-'+kind+'-'+(index+1),...make(index+1)}));
 const dto:Row={as_of:'2026-11-20T12:17:00Z',rent_enabled:o.money!=='off',units_unassigned:17,
  leases_ending:series('lease',i=>({number:'SYNTHETIC ending lease '+String(i).padStart(3,'0'),unit:'SYNTHETIC Today unit '+i,ends_on:'2026-12-01'})),
  move_outs_open:series('move',i=>({number:'SYNTHETIC move-out '+String(i).padStart(3,'0'),unit:'SYNTHETIC Today unit '+i,ended_on:'2026-11-01',moved_out:i%2===0})),
  ejar:series('ejar',i=>({lease_id:'today-ejar-lease-'+i,number:'SYNTHETIC Ejar lease '+String(i).padStart(3,'0'),missing_number:i%2===0,status:{state:i%2===0?'unknown':'awaiting_parties',stale:true}})),
  agreements_ending:series('agreement',i=>({number:'SYNTHETIC ending agreement '+String(i).padStart(3,'0'),ends_on:'2026-12-02'})),
  enquiries_due:series('enquiry',i=>({name:'SYNTHETIC due enquiry '+String(i).padStart(3,'0'),status:'new',next_step_at:'2026-11-20T09:17:00Z'})),
  viewings_today:series('viewing',i=>({unit:'SYNTHETIC viewing unit '+String(i).padStart(3,'0'),at:'2026-11-20T09:17:00Z'})),
  repairs:series('repair',i=>({title:'SYNTHETIC urgent repair '+String(i).padStart(3,'0'),unit:'SYNTHETIC Today unit '+i,status:'triaged',urgency:i%2===0?'emergency':'high',assigned:i%2===0})),
 };
 if(['all','rent'].includes(o.money))Object.assign(dto,{receipts_to_verify:11,arrears:12,disputes_open:13,promises_due:series('promise',i=>({lease_id:'today-promise-lease-'+i,amount:'123.45',promised_on:'2026-11-20'}))});
 if(['all','finance'].includes(o.money))Object.assign(dto,{bills_to_post:21,bills_to_pay:22,settlements_to_approve:23,openings_to_sign:24,deposits_open:25});
 const api:PmApi={...base,today:async()=>{calls.push({name:'today',args:[]});if(o.status==='loading')return new Promise<Row>(()=>undefined);if(denied||o.status==='no-access')throw new Error('permission_required: pm.today.view');if(failed||o.status==='failed')throw new Error('SIMULATED Today read transport');return structuredClone(dto);}};
 return {api,calls,controls:{deny:()=>{denied=true;},fail:()=>{failed=true;},restore:()=>{denied=false;failed=false;}}};
}
