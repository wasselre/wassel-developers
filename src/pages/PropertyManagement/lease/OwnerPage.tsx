/**
 * Change 6: a person as owner, on their one person record: units and shares, management agreements with the fee and
 * the office's repair limit, and the existing owner balances from Property Finance. Payouts stay propose, approve,
 * record in Property Finance; this page only links there. app_pm_owner_page (pm.parties.owner_page).
 */
import {useFromState,useReturnHref} from './returnTo';
import {useContext} from 'react';
import {useNavigate} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {Button} from '@/components/ui/standard/Button';
import {useHas} from '@/lib/access/useAccess';
import {RecordLink} from './RecordLink';
import type {Row} from '@/lib/propertyManagement/api';
import {money} from '@/components/ui/standard/format';
import {AGREEMENT_STATUS,FEE_BASIS,LEASE_STATE,OCCUPANCY,word} from '@/lib/propertyManagement/labels';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {usePmLoad} from '../parts';
import {PmCard,pmDay,usePmText} from '../standardPm';
import {LeasePagesApiContext} from './leasePagesApi';
import {ownerBalancesHref,settlementHref,unitHref} from './links';
import {withExtras} from '../placeLinks';
import {pmNoAccess} from './TenantPage';

const PAYOUT:Record<string,[string,string]>={proposed:['مقترحة','Proposed'],approved:['معتمدة','Approved'],recorded:['مدفوعة','Paid'],cancelled:['ملغاة','Cancelled']};

export function OwnerPage({party}:{party:string}){
 const back=useReturnHref(),{t,isAr,language}=usePmText(),pages=useContext(LeasePagesApiContext),read=usePmLoad(()=>pages.ownerPage(party),[party]),data=read.data,can=(data?.can??{}) as Record<string,boolean>,position=(data?.position??{}) as Row;
 // Places (2026-12-06): agreements have no section of their own. Each opens over this page, and a new one starts here
 // with this owner chosen (pm.agreements.manage); Close returns here.
 const navigate=useNavigate(),from=useFromState(),manageAgreements=useHas('property','pm.agreements.manage');
 const units=((data?.units??[]) as Row[]).map(u=>({...u,id:String(u.ownership_id)})),agreements=((data?.agreements??[]) as Row[]).map(a=>({...a,id:String(a.id)})),payouts=((data?.payouts??[]) as Row[]).map(s=>({...s,id:String(s.id)}));
 const fee=(terms:Row|null)=>!terms?'—':terms.fee_basis==='percent_of_collected'?`${word(FEE_BASIS,'percent_of_collected',isAr)} ${String(terms.fee_percent??'')}${isAr?'٪':'%'}`:terms.fee_basis==='fixed_monthly'?`${word(FEE_BASIS,'fixed_monthly',isAr)} ${money(Number(terms.fee_fixed),language)}`:word(FEE_BASIS,String(terms.fee_basis),isAr);
 return <>{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
 <ScreenState status={data?'ready':read.error?pmNoAccess(read.error)?'no-access':'failed':'loading'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية فتح صفحة المالك.','You need the permission to open the owner page.')}} failed={{message:read.error,onRetry:read.retry}}>
  <PmCard title={t('وحداته','Units')}>{can.properties?<DataList<Row & {id:string}> rows={units} limit={Math.max(units.length,1)} getHref={u=>back(unitHref(String(u.pm_unit_id)))} empty={{text:t('لا يملك وحدات حالياً.','Owns no units now.')}} columns={[
   {key:'unit',label:t('الوحدة','Unit'),kind:'text',primary:true,phone:'title'},
   {key:'building',label:t('المبنى','Building'),kind:'text',phone:'fact',value:u=>{const b=u.building as Row|null;return b?String(isAr?b.name:b.name_en):'—';}},
   {key:'share',label:t('الحصة','Share'),kind:'number',phone:'number',render:u=>u.share!=null?`${String(u.share)}${isAr?'٪':'%'}`:'—'},
   {key:'since',label:t('من','Since'),kind:'date',phone:'fact'},
   {key:'occupancy',label:t('الإشغال','Occupancy'),kind:'text',phone:'fact',value:u=>word(OCCUPANCY,String(u.occupancy),isAr)},
   {key:'lease_state',label:t('التأجير','Leasing'),kind:'text',phone:'fact',value:u=>word(LEASE_STATE,String(u.lease_state),isAr)},
  ]}/>:<p className="pm-standard__note">{t('رؤية الوحدات تحتاج صلاحية عرض العقارات.','Seeing units needs the properties view permission.')}</p>}</PmCard>
  <PmCard title={t('اتفاقيات الإدارة','Management agreements')} actions={can.agreements&&manageAgreements?<Button tone="secondary" icon={<Plus aria-hidden="true"/>} onClick={()=>navigate(withExtras([],{'pm-agreements-x-adding':'new'}),{state:{...from,agreementStart:{owner:party,ownerLabel:String(data?.name??'')}}})}>{t('اتفاقية جديدة','New agreement')}</Button>:undefined}>{can.agreements?<DataList<Row & {id:string}> rows={agreements} limit={Math.max(agreements.length,1)} getHref={a=>withExtras([],{'pm-agreements-x-record':a.id})} empty={{text:t('لا توجد اتفاقيات إدارة لهذا المالك.','This owner has no management agreements.')}} columns={[
   {key:'number',label:t('الاتفاقية','Agreement'),kind:'text',primary:true,phone:'title',render:a=><bdi>{String(a.number??'')}</bdi>},
   {key:'fee',label:t('الأتعاب','Fee'),kind:'text',phone:'fact',value:a=>fee(a.terms as Row|null)},
   {key:'repair_limit',label:t('حد المكتب للإصلاحات','Office repair limit'),kind:'money',phone:'fact',value:a=>(a.terms as Row|null)?.repair_limit??null},
   {key:'reserve',label:t('المحتجز','Reserve'),kind:'money',phone:'fact',value:a=>(a.terms as Row|null)?.reserve_amount??null},
   {key:'starts_on',label:t('من','From'),kind:'date',phone:'fact'},
   {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:a=>({label:word(AGREEMENT_STATUS,String(a.status),isAr),tone:a.status==='active'?'success':'quiet'})},
  ]}/>:<p className="pm-standard__note">{t('رؤية الاتفاقيات تحتاج صلاحية عرض الاتفاقيات.','Seeing agreements needs the agreements view permission.')}</p>}</PmCard>
  <PmCard title={t('الرصيد والمدفوعات للمالك','Owner balance and payouts')} actions={can.money?<RecordLink to={ownerBalancesHref(party)}>{t('أرصدة الملاك في المالية','Owner balances in Finance')}</RecordLink>:undefined}>{can.money?<>
   <dl className="pm-standard__grid">{([['payable',t('مستحق في الدفاتر','Owed in the books')],['uncollected',t('غير محصّل','Uncollected')],['reserve',t('محتجز','Reserve')],['available',t('يمكن دفعه الآن','Can be paid now')],['settlements_pending',t('تسويات قيد التنفيذ','Pending settlements')]] as const).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{money(Number(position[key]??0),language)}</dd></div>)}</dl>
   <DataList<Row & {id:string}> rows={payouts} limit={Math.max(payouts.length,1)} getHref={s=>back(settlementHref(s.id))} empty={{text:t('لا توجد دفعات للمالك.','No owner payouts.')}} columns={[
    {key:'proposed_at',label:t('اقتُرحت','Proposed'),kind:'date',primary:true,phone:'title',render:s=>pmDay(s.proposed_at,language)},
    {key:'amount',label:t('المبلغ','Amount'),kind:'money',phone:'number'},
    {key:'paid_on',label:t('دُفعت','Paid'),kind:'date',phone:'fact'},
    {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:s=>({label:t(...(PAYOUT[String(s.status)]??[String(s.status),String(s.status)])),tone:s.status==='recorded'?'success':s.status==='cancelled'?'quiet':'sand'})},
   ]}/>
   <p className="pm-standard__note">{t('دفعة المالك تُقترح ثم تُعتمد ثم تُسجل في مالية الأملاك.','An owner payout is proposed, approved and then recorded in Property Finance.')}</p>
  </>:<p className="pm-standard__note">{t('الرصيد يحتاج صلاحية عرض المالية وتفعيل الإيجارات.','The balance needs the finance view permission and rent switched on.')}</p>}</PmCard>
 </ScreenState></>;
}
