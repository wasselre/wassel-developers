/** Finance Today keeps the database's queues and original destinations, with no financial commands. */
import { useNavigate } from 'react-router-dom';
import type { BillRow } from '@/lib/finance/api';
import { BILL_STATUS, HOLD_KIND, word } from '@/lib/finance/labels';
import { sar } from './standardFinance';
import { workspacePageGrant } from '@/lib/access/pages';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PageTop } from '@/components/ui/standard/PageTop';
import { EmptyState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { number } from '@/components/ui/standard/format';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useFinanceRead } from './designForms';
import { nameOf, personName, useIsAr, useT } from './parts';
import './standardFinance.css';
const QUEUES=[
 ['bills_overdue','الفواتير المتأخرة عن الاستحقاق','Bills past their due date','/finance/bills'],
 ['funding_waiting','طلبات تمويل بانتظار الرد','Funding requests to answer','/finance/costs'],
 ['funding_held','تمويل موقوف','Funding held','/finance/costs'],
 ['orders_to_commit','أوامر صادرة بانتظار الالتزام','Issued orders to commit','/finance/costs'],
 ['deliveries_waiting','استلامات وصلت من المشتريات','Deliveries from Procurement','/finance/bills'],
 ['repairs_waiting','صيانة على حساب الشركة بلا فاتورة','Company-paid repairs without a bill','/finance/bills'],
 ['legal_holds_waiting','إيقافات قانونية جديدة','New legal holds','/finance/bills'],
 ['approved_not_exported','فواتير معتمدة لم تُصدَّر','Approved bills not exported','/finance/exports'],
 ['exported_not_posted','مصدّرة بلا رقم في النظام المحاسبي','Exported, no accounting number yet','/finance/exports'],
 ['bills_to_pay','فواتير مرحّلة يمكن طلب سدادها','Posted bills to request payment for','/finance/payments'],
 ['payments_to_approve','طلبات سداد بانتظار اعتمادك','Payment requests for your approval','/finance/payments'],
 ['payments_to_record','مدفوعات معتمدة بانتظار الإثبات','Approved payments waiting for evidence','/finance/payments'],
]as const;
export default function TodayPage(){
 const actor=useAppStore(state=>`${state.currentUserId}:${state.authUid??''}`),access=useAccessStore(state=>state.me);
 const authority=JSON.stringify([access?.user_id,access?.is_owner,access?.workspaces.filter(workspace=>workspace.kind==='finance').map(workspace=>[workspace.id,workspace.member,workspace.permissions])]);
 return <TodayForActor key={`${actor}:${authority}`}/>;
}
function TodayForActor(){
 const ar=useIsAr(),t=useT(),phone=useNarrowScreen(),navigate=useNavigate(),access=useAccessStore(state=>state.me),actor=useAppStore.getState();
 const canRead=!!actor.authUid&&access?.user_id===actor.currentUserId&&workspacePageGrant(access,'finance_today');
 const read=useFinanceRead(api=>api.today(),'today',canRead),d=read.data;
 const queues=QUEUES.filter(([key])=>d&&typeof d[key]==='number'&&Number(d[key])>0).map(([id,arabic,english,href])=>({id,label:t(arabic,english),count:Number(d![id]),href,late:id==='bills_overdue'}));
 const counters=queues.slice(0,4),rest=queues.slice(4),held=(d?.bills_on_hold as BillRow[]|undefined)??[],approvals=(d?.bills_to_approve as BillRow[]|undefined)??[];
 const budgets=(d?.budgets_to_approve as Array<{version_id:string;version_no:number;project:{name:string|null}|null;prepared_by:{name:string|null;name_en:string|null}|null}>|undefined)??[];
 const limit=d?.limit as {limit:string|null}|undefined;
 return <section className="fin-std" aria-label={t('اليوم','Today')}><PageTop phone={phone} title={t('اليوم','Today')} help={{topic:t('اليوم','Today'),content:<p>{d?.scope==='own'?t('ما يحتاج إليك الآن، من الفواتير التي سجّلتها.','What needs you now, from the bills you registered.'):t('ما يحتاج إلى شخص الآن.','What needs a person now.')}</p>}}/>
 <div className="fin-std__row"><Button tone="quiet" busy={read.loading} onClick={()=>{void read.reload();}}>{t('تحديث','Refresh')}</Button></div>
 {!canRead&&<NoAccessState/>}{read.error&&<FailureBanner message={`${read.error}${d?t(' آخر قراءة ظاهرة هنا؛ أعد المحاولة لتحديثها.',' The last read is shown here; retry to refresh it.'):''}`} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry}/>} {read.loading&&!d&&<LoadingShapes variant="cards"/>}
 {d?.enabled===false&&<p>{t('المالية متوقفة الآن: تُسجَّل الموافقات خارج التطبيق مع تاريخها لدى الجهة المرسِلة.','Finance is switched off: approvals are recorded outside the app, with their date, by the sending side.')}</p>}
 {d&&<>
 {!!counters.length&&<ul className="finance-home-counters">{counters.map(queue=><li key={queue.id}><Button tone="secondary" fullWidth className={`finance-home-counter${queue.late?' finance-home-counter--late':''}`} onClick={()=>navigate(queue.href)}><span className="finance-home-counter__contents"><span>{queue.label}</span><strong>{number(queue.count)}</strong>{queue.late&&<StatusChip tone="danger">{t('تجاوز موعد الاستحقاق','Past the due date')}</StatusChip>}</span></Button></li>)}</ul>}
 {!!rest.length&&<DataList rows={rest} columns={[{key:'label',label:t('ما ينتظرك','What is waiting'),kind:'text',primary:true,phone:'title',value:row=>row.label},{key:'count',label:t('بانتظارك','Waiting'),kind:'number',phone:'fact',value:row=>row.count}]} getHref={row=>row.href}/>}
 {!queues.length&&!held.length&&!approvals.length&&!budgets.length&&<EmptyState message={t('لا شيء ينتظرك الآن.','Nothing is waiting for you now.')}/>}
 {!!held.length&&<section className="fin-std__stack"><h2 className="fin-std__title">{t('فواتير موقوفة','Bills on hold')}</h2><HomeBills rows={held} held/></section>}
 {!!approvals.length&&<section className="fin-std__stack"><h2 className="fin-std__title">{t('بانتظار اعتمادك','Waiting for your approval')}</h2><HomeBills rows={approvals}/></section>}
 {d.bills_to_approve!==undefined&&<p className="finance-home-limit">{limit?.limit!=null&&limit.limit!==''?`${t('حد اعتمادك','Your approval limit')}: ${sar(limit.limit,ar?'ar':'en')}`:t('لا حد لاعتمادك.','You have no approval limit.')}</p>}
 {!!budgets.length&&<section className="fin-std__stack"><h2 className="fin-std__title">{t('نسخ ميزانية بانتظار اعتمادك','Budget versions waiting for your approval')}</h2><DataList rows={budgets.map(budget=>({id:budget.version_id,project:budget.project?.name??'—',revision:budget.version_no,prepared_by:budget.prepared_by}))} columns={[{key:'project',label:t('المشروع','Project'),kind:'text',primary:true,phone:'title',value:row=>row.project},{key:'revision',label:t('نسخة','Version'),kind:'number',phone:'fact',value:row=>row.revision},{key:'prepared_by',label:t('أعدّها','Prepared by'),kind:'text',phone:'fact',value:row=>personName(row.prepared_by as never,ar)}]} getHref={()=>'/finance/costs'}/></section>}
 </>}
 </section>;
}
function HomeBills({rows,held=false}:{rows:BillRow[];held?:boolean}){
 const ar=useIsAr(),t=useT(),reasons=(row:BillRow)=>row.hold_kinds.map(kind=>word(HOLD_KIND,kind,ar)).join(' · ');
 return <DataList rows={rows.map(row=>({...row}))} columns={[
 {key:'ref',label:t('الفاتورة','Bill'),kind:'text',primary:true,phone:'title',value:row=>row.ref},
 {key:'supplier',label:t('المورد','Supplier'),kind:'text',phone:'fact',value:row=>nameOf(row.supplier,ar)},
 {key:'amount',label:t('الإجمالي','Total'),kind:'money',phone:'number',value:row=>row.amount?.total,render:row=>sar(row.amount?.total,ar?'ar':'en')},
 ...(held?[{key:'holds',label:t('سبب الإيقاف','Why it is held'),kind:'text' as const,phone:'fact' as const,value:reasons}]:[]),
 {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(BILL_STATUS,row.status,ar),tone:held?'sand':'quiet'})},
 ]} getHref={row=>`/finance/bills?bill=${encodeURIComponent(row.id)}`} lateReason={held?reasons:undefined}/>;
}
