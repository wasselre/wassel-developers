/** An owner's issued statements on their finance record, each with its payment; a row opens the statement's payment flow. */
import {useContext,useEffect,useRef,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {usePmLoad} from '../parts';
import {PmCard,pmDay,usePmText,type PmCardSize} from '../standardPm';
import {HelpButton} from '@/components/ui/standard/HelpButton';
import {Num} from '@/components/ui/standard/Num';
import {amountOnly} from '@/components/ui/standard/format';
import {ownerMoneyApi} from './ownerMoneyApi';

export function OwnerStatements({owner,onOpen,refreshKey,size}:{owner:string;onOpen:(statement:string)=>void;/** Changes when the finance read refreshes, so a new version or payment shows. */refreshKey?:unknown;size?:PmCardSize}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),money=ownerMoneyApi(api),read=usePmLoad(()=>money.ownerStatements(owner),[owner]),first=useRef(true);
 // A refresh reads again in place: a failed refresh keeps the last list on screen with a retry.
 useEffect(()=>{if(first.current){first.current=false;return;}void read.reload();},[refreshKey]);
 // P13.S5.3: one row per period, its newest version first; the older versions of a period show when it is opened out.
 // Each version stays its own statement with its own payment, so an older one still opens as before.
 const [open,setOpen]=useState<Set<string>>(()=>new Set());
 type StatementRow=Row&{id:string;span:string;period:string};
 const all=((read.data?.statements??[]) as Row[]).map((row):StatementRow=>({...row,id:String(row.id),span:String(row.from)+'/'+String(row.to),period:pmDay(row.from,language)+' – '+pmDay(row.to,language)}));
 const newest=new Map<string,number>();for(const row of all)newest.set(row.span,Math.max(newest.get(row.span)??0,Number(row.version_no)||0));
 // An earlier version whose payment is still live (not cancelled) always shows: its payment must stay in reach.
 const livePayment=(row:Row)=>{const payment=row.payment as Row|null;return !!payment&&!['cancelled','rejected','reversed'].includes(String(payment.status));};
 const isNewest=(row:StatementRow)=>(Number(row.version_no)||0)===newest.get(row.span);
 const older=(span:string)=>all.filter(row=>row.span===span&&!isNewest(row)&&!livePayment(row)).length;
 const rows=all.filter(row=>isNewest(row)||livePayment(row)||open.has(row.span));
 const toggle=(span:string)=>setOpen(current=>{const next=new Set(current);if(next.has(span))next.delete(span);else next.add(span);return next;});
 return <PmCard size={size} title={t('كشوف الحساب الصادرة ودفعاتها','Issued statements and their payments')} actions={<HelpButton topic={t('كشوف الحساب','Statements')}><p>{t('افتح كشفاً لتقترح دفعته أو تعتمدها. كل كشف له دفعة واحدة قائمة.','Open a statement to propose or approve its payment. Each statement has one live payment.')}</p></HelpButton>}>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  <ScreenState status={!read.data?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   <DataList<StatementRow> rows={rows} onOpen={row=>onOpen(row.id)} empty={{text:t('لم يصدر كشف حساب لهذا المالك بعد. أصدر كشفاً لتقترح دفعته منه.','No statement has been issued for this owner yet. Issue one to propose its payment from it.')}} columns={[
    {key:'period',label:t('الفترة','Period'),kind:'text',primary:true,phone:'title'},
    {key:'closing',label:t('الرصيد الختامي (ر.س)','Closing balance (SAR)'),kind:'money',phone:'number',render:row=><Num>{amountOnly(Number(row.closing)||0)}</Num>},
    {key:'version_no',label:t('النسخة','Version'),kind:'number',phone:'fact',render:row=><Num>{String(row.version_no??'')}</Num>},
    {key:'payment',label:t('الدفعة','Payment'),kind:'status',phone:'chip',value:row=>{const payment=row.payment as Row|null;return payment?{label:word(STATUS,String(payment.status),isAr),tone:payment.status==='recorded'?'success':'sand'}:{label:t('لم تُقترح','Not proposed'),tone:'quiet'};}},
   ]} rowActions={row=>{const n=isNewest(row)?older(row.span):0;if(!n)return [];const shown=open.has(row.span),text=shown?t('إخفاء النسخ السابقة','Hide earlier versions'):t('النسخ السابقة','Earlier versions');return [{key:'versions',label:text+' · '+row.period,text:<>{text} (<Num>{n}</Num>)</>,onClick:()=>toggle(row.span)}];}} rowActionsLabel={t('النسخ','Versions')}/>
  </ScreenState>
 </PmCard>;
}
