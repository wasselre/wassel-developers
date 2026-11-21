/** Read-only synthetic Finance queues. Held replies prove scope narrowing clears the previous view before new data arrives. */
import type { FinApi, BillRow, Today } from '@/lib/finance/api';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { ME, type FinanceRole, type FinanceStatus } from './fixture';
export function homeAccess(access:MyAccess,role:FinanceRole,status:FinanceStatus):MyAccess{
 return {...access,workspaces:access.workspaces.map(workspace=>{const permissions:Record<string,GrantScope>=status==='no-access'?{}:role==='ap'?{'finance.today.view':'own','finance.bills.view':'own'}:{...workspace.permissions,'finance.today.view':'all'};return {...workspace,permissions};})};
}
export function homeApi(base:FinApi,options:{role:FinanceRole;status:FinanceStatus;limitZero:boolean;off:boolean}):FinApi{
 const calls:Array<{name:string;args:unknown[]}>=[],now=new Date().toISOString(),today=now.slice(0,10),other={id:'sample-finance-home-colleague',name:'معدّ ميزانية تجريبي',name_en:'Sample budget preparer'};
 const bill=(id:string,ref:string,held=false):BillRow=>({id,ref,supplier:{id:'sample-home-supplier',name_ar:'مورد منزل تجريبي',name_en:'Sample home supplier',cr_number:null,vat_number:null,status:'active'},bill_number:'TEST-SAMPLE-01',bill_date:today,due_date:today,project:{id:'sample-home-project',name:'مشروع مالي تجريبي · Sample finance project'},cost_code:null,source:'other',manual:false,order_id:null,order_number:null,status:held?'on_hold':'ready',amount:{before_vat:'10000.00',vat_rate:'15.00',vat:'1500.00',total:'11500.00'},version_no:1,open_holds:held?1:0,hold_kinds:held?['quantity']:[],paid:'0.00',registered_by:other,registered_at:now,version:3});
 let failed=options.status==='failed',failNext=false,hold=false;const gates:Array<()=>void>=[];
 const snapshot=():Today=>{
  const scope=scopeFor(useAccessStore.getState().me,'finance','finance.today.view'),empty=options.status==='empty'||scope==='own'&&useAppStore.getState().currentUserId!==ME;
  const common={as_of:now,enabled:!options.off,scope};
  if(scope==='none')throw new Error('permission_required');
  if(empty)return common;
  if(scope==='own')return {...common,bills_overdue:1,bills_on_hold:[bill('home-own','FB-OWN-01',true)]};
  return {...common,funding_waiting:2,funding_held:1,orders_to_commit:3,deliveries_waiting:2,repairs_waiting:1,legal_holds_waiting:2,bills_overdue:3,approved_not_exported:4,exported_not_posted:2,bills_to_pay:3,payments_to_approve:2,payments_to_record:1,bills_on_hold:[bill('b1','FB-000001',true)],bills_to_approve:[bill('b2','FB-000002')],limit:{limit:options.limitZero?'0.00':null},budgets_to_approve:[{version_id:'sample-home-budget',version_no:2,project:{name:'Sample budget project'},prepared_by:other}],UNUSED_PRIVATE_BANK:'PRIVATE_BANK_NEVER_RENDER'};
 };
 Object.assign(window,{__financeHomeCalls:calls,financeHomeRecover:()=>{failed=false;failNext=false;},financeHomeRefuseNext:()=>{failNext=true;},financeHomeNarrow:()=>{hold=true;const access=useAccessStore.getState().me;if(access)useAccessStore.setState({me:{...access,workspaces:access.workspaces.map(workspace=>({...workspace,permissions:{'finance.today.view':'own','finance.bills.view':'own'}}))}});},financeHomeRelease:()=>{hold=false;gates.splice(0).forEach(release=>release());},financeHomeRevoke:()=>{const access=useAccessStore.getState().me;if(access)useAccessStore.setState({me:{...access,workspaces:access.workspaces.map(workspace=>({...workspace,permissions:{}}))}});},financeHomeSwitchActor:()=>{useAppStore.setState({currentUserId:'sample-other-home-actor',authUid:'sample-other-home-actor'});const access=useAccessStore.getState().me;if(access)useAccessStore.setState({me:{...access,user_id:'sample-other-home-actor'}});}});
 return {...base,today:async()=>{calls.push({name:'today',args:[]});if(options.status==='loading')return new Promise<Today>(()=>{});if(hold)await new Promise<void>(resolve=>gates.push(resolve));await new Promise(resolve=>setTimeout(resolve,80));if(failed||failNext){failNext=false;throw new Error('SIMULATED private finance home response');}return structuredClone(snapshot());}};
}
