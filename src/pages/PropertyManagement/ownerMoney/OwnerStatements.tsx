/** An owner's issued statements on their finance record, each with its payment; a row opens the statement's payment flow. */
import {useContext,useEffect,useRef} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {usePmLoad} from '../parts';
import {PmCard,pmDay,usePmText} from '../standardPm';
import {ownerMoneyApi} from './ownerMoneyApi';

export function OwnerStatements({owner,onOpen,refreshKey}:{owner:string;onOpen:(statement:string)=>void;/** Changes when the finance read refreshes, so a new version or payment shows. */refreshKey?:unknown}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),money=ownerMoneyApi(api),read=usePmLoad(()=>money.ownerStatements(owner),[owner]),first=useRef(true);
 // A refresh reads again in place: a failed refresh keeps the last list on screen with a retry.
 useEffect(()=>{if(first.current){first.current=false;return;}void read.reload();},[refreshKey]);
 const rows=((read.data?.statements??[]) as Row[]).map(row=>({...row,id:String(row.id),period:pmDay(row.from,language)+' – '+pmDay(row.to,language)}));
 return <PmCard title={t('كشوف الحساب الصادرة ودفعاتها','Issued statements and their payments')}>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  <ScreenState status={!read.data?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   <DataList<Row&{id:string}> rows={rows} onOpen={row=>onOpen(row.id)} empty={{text:t('لم يصدر كشف حساب لهذا المالك بعد. أصدر كشفاً لتقترح دفعته منه.','No statement has been issued for this owner yet. Issue one to propose its payment from it.')}} columns={[
    {key:'period',label:t('الفترة','Period'),kind:'text',primary:true,phone:'title'},
    {key:'closing',label:t('الرصيد الختامي','Closing balance'),kind:'money',phone:'number'},
    {key:'version_no',label:t('النسخة','Version'),kind:'number',phone:'fact'},
    {key:'payment',label:t('الدفعة','Payment'),kind:'status',phone:'chip',value:row=>{const payment=row.payment as Row|null;return payment?{label:word(STATUS,String(payment.status),isAr),tone:payment.status==='recorded'?'success':'sand'}:{label:t('لم تُقترح','Not proposed'),tone:'quiet'};}},
   ]}/>
  </ScreenState>
  <p className="pm-standard__note">{t('افتح كشفاً لتقترح دفعته أو تعتمدها. كل كشف له دفعة واحدة قائمة.','Open a statement to propose or approve its payment. Each statement has one live payment.')}</p>
 </PmCard>;
}
