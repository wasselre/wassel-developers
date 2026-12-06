/**
 * Change 6: a person as tenant, on their one person record: their leases (with each lease's existing balance), units
 * and latest payments. Read only; every name opens its record. app_pm_tenant_page (pm.parties.tenant_page).
 */
import {useReturnHref} from './returnTo';
import {useContext} from 'react';
import type {Row} from '@/lib/propertyManagement/api';
import {money} from '@/components/ui/standard/format';
import {LEASE_STATUS,METHODS,RECEIPT_STATUS,word} from '@/lib/propertyManagement/labels';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {usePmLoad} from '../parts';
import {PmCard,pmDay,usePmText} from '../standardPm';
import {LeasePagesApiContext} from './leasePagesApi';
import {leaseHref,rentLeaseHref,unitHref} from './links';

const ROLE_WORDS:Record<string,[string,string]>={tenant:['مستأجر','Tenant'],guarantor:['ضامن','Guarantor'],representative:['ممثل','Representative']};
export const pmNoAccess=(error:string)=>/permission_required|permission|صلاحية/i.test(error);

export function TenantPage({party}:{party:string}){
 const back=useReturnHref(),{t,isAr,language}=usePmText(),pages=useContext(LeasePagesApiContext),read=usePmLoad(()=>pages.tenantPage(party),[party]),data=read.data,can=(data?.can??{}) as Record<string,boolean>;
 const leases=((data?.leases??[]) as Row[]).map(l=>({...l,id:String(l.id)}) as Row & {id:string}),receipts=((data?.receipts??[]) as Row[]).map(r=>({...r,id:String(r.id)}) as Row & {id:string});
 return <>{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
 <ScreenState status={data?'ready':read.error?pmNoAccess(read.error)?'no-access':'failed':'loading'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية فتح صفحة المستأجر.','You need the permission to open the tenant page.')}} failed={{message:read.error,onRetry:read.retry}}>
  <PmCard title={t('عقوده','Leases')}>{can.leasing?<DataList<Row & {id:string}> rows={leases} limit={Math.max(leases.length,1)} getHref={l=>back(leaseHref(l.id))} rowActionsLabel={t('روابط العقد','Lease links')} rowActions={l=>l.pm_unit_id?[{key:'unit',label:t('فتح الوحدة','Open the unit'),href:back(unitHref(String(l.pm_unit_id)))}]:[]} empty={{text:t('لا توجد عقود لهذا الشخص.','This person has no leases.')}} columns={[
   {key:'number',label:t('العقد','Lease'),kind:'text',primary:true,phone:'title',render:l=><bdi>{String(l.number??'')}</bdi>},
   {key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact',value:l=>String(l.unit??'—')},
   {key:'building',label:t('المبنى','Building'),kind:'text',phone:'fact',value:l=>{const b=l.building as Row|null;return b?String(isAr?b.name:b.name_en):'—';}},
   {key:'role',label:t('الصفة','Role'),kind:'text',phone:'fact',value:l=>t(...(ROLE_WORDS[String(l.role)]??[String(l.role),String(l.role)]))},
   {key:'starts_on',label:t('المدة','Period'),kind:'text',phone:'fact',render:l=><>{pmDay(l.starts_on,language)} – {pmDay(l.ends_on,language)}</>},
   {key:'due',label:t('متأخر','Overdue'),kind:'money',phone:'fact',value:l=>(l.balance as Row|null)?.overdue??null},
   {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:l=>({label:word(LEASE_STATUS,String(l.status),isAr),tone:l.status==='active'?'success':l.status==='draft'?'sand':'quiet'})},
  ]}/>:<p className="pm-standard__note">{t('رؤية العقود تحتاج صلاحية عرض التأجير.','Seeing leases needs the leasing view permission.')}</p>}</PmCard>
  <PmCard title={t('الرصيد والدفعات','Balance and payments')}>{can.money?<>
   <dl className="pm-standard__grid">{leases.filter(l=>l.balance).map(l=>{const b=l.balance as Row;return <div key={l.id}><dt><bdi>{String(l.number)}</bdi></dt><dd>{t('مستحق حتى اليوم','Due to date')}: {money(Number(b.due_now??0),language)} · {t('متأخر','Overdue')}: {money(Number(b.overdue??0),language)}{Number(b.pending_receipts??0)>0&&<> · {t('بانتظار التحقق','Waiting for verification')}: {money(Number(b.pending_receipts),language)}</>}</dd></div>;})}</dl>
   <DataList<Row & {id:string}> rows={receipts} limit={Math.max(receipts.length,1)} getHref={r=>back(rentLeaseHref(String(r.lease_id),r.id))} empty={{text:t('لا توجد دفعات مسجلة.','No payments recorded.')}} columns={[
    {key:'received_on',label:t('الاستلام','Received'),kind:'date',primary:true,phone:'title'},
    {key:'lease',label:t('العقد','Lease'),kind:'text',phone:'fact',render:r=><bdi>{String(r.lease??'')}</bdi>},
    {key:'amount',label:t('المبلغ','Amount'),kind:'money',phone:'number'},
    {key:'method',label:t('الطريقة','Method'),kind:'text',phone:'fact',render:r=>word(METHODS,String(r.method),isAr)},
    {key:'status',label:t('التحقق','Verification'),kind:'status',phone:'chip',value:r=>({label:word(RECEIPT_STATUS,String(r.status),isAr),tone:r.status==='verified'?'success':r.status==='pending'?'sand':'quiet'})},
   ]}/>
   <p className="pm-standard__note">{t('آخر 20 دفعة. تُسجل الدفعة من جدول العقد ويتحقق منها المحاسب.','The latest 20 payments. A payment is recorded from the lease schedule and verified by the accountant.')}</p>
  </>:<p className="pm-standard__note">{t('الرصيد والدفعات تحتاج صلاحية عرض الإيجارات وتفعيل الإيجارات.','Balance and payments need the rent view permission and rent switched on.')}</p>}</PmCard>
 </ScreenState></>;
}
