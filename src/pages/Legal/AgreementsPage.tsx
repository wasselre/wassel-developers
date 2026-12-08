/** Agreements and the exact versions/decisions they contain; the original server reader caps this list at 200. */
import {useEffect,useRef,useState} from 'react';
import {Plus} from 'lucide-react';
import {useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import type {Agreement,AgreementDetail,AgreementStatus} from '@/lib/legal/api';
import {AGREEMENT_KIND,AGREEMENT_STATUS,ORIGIN,partyName,personName,word} from '@/lib/legal/labels';
import {Button} from '@/components/ui/standard/Button';
import {DataList,type DataRow,type DataColumn} from '@/components/ui/standard/DataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {SelectField} from '@/components/ui/standard/SelectField';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {useLegalAuthorityKey} from './designScope';
import {Code,LegalCard,momentText,readReturnState,useLegalText} from './legalStandard';
import {AgreementForm} from './AgreementForm';
import AgreementPanel from './AgreementDetail';
import {HoldForm,HoldList} from './HoldsPanel';
import {useLegalLoad,PrivacyLine} from './parts';
interface AgreementRow extends DataRow{agreement:Agreement}
export default function AgreementsPage(){const scope=useLegalAuthorityKey();return <AgreementsForAuthority key={scope}/>;}
function AgreementsForAuthority(){
 const navigate=useNavigate(),location=useLocation(),cameFrom=readReturnState(location.state);
 const {t,isAr,language}=useLegalText(),phone=useNarrowScreen(),list=useListState('legal-agreements',{view:'all'}),[params,setParams]=useSearchParams(),[adding,setAdding]=useState(false),[holding,setHolding]=useState(false),[dismissed,setDismissed]=useState('');
 const status=list.view==='all'?null:[list.view as AgreementStatus],read=useLegalLoad(api=>api.agreements({status,search:list.search.trim()||null}),[list.view,list.search]),selected=params.get('open'),position=useRef<TaskPageReturn|null>(null),[ack,setAck]=useState<{source:typeof read.data;value:AgreementDetail}|null>(null);
 const open=(id:string,title?:string)=>{const saved=captureTaskPageReturn();position.current=title?{...saved,opener:null,row:id,section:null,label:t('فتح '+title,'Open '+title),text:'',tag:'BUTTON',scroll:[],top:0,left:0}:saved;const next=new URLSearchParams(window.location.search);next.set('open',id);setParams(next);};
 const close=()=>{if(cameFrom){navigate(-1);return;}const next=new URLSearchParams(window.location.search);next.delete('open');setParams(next,{replace:true});};
 useEffect(()=>{if(selected||adding||holding||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved)){if(position.current===saved)position.current=null;}else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,adding,holding]);
 const openNew=(a:AgreementDetail)=>{setAdding(false);setAck({source:read.data,value:a});list.setView('all');list.setSearch('');open(a.id,a.title);void read.reload();};
 const source=read.data?.agreements??[],all=ack?.source===read.data&&ack?[ack.value,...source.filter(a=>a.id!==ack.value.id)]:source,rows:AgreementRow[]=all.map(agreement=>({id:agreement.id,agreement})),filtered=list.view!=='all'||list.search.trim()!=='',listShown=all.length>0||filtered,action=read.data?.can.create?{label:t('اتفاقية','Agreement'),icon:<Plus/>,onClick:()=>{position.current=captureTaskPageReturn();setAdding(true);}}:undefined;
 const columns:DataColumn<AgreementRow>[]=[
 {key:'title',label:t('الاتفاقية','Agreement'),primary:true,phone:'title',kind:'text',value:r=>r.agreement.title,render:r=><><Code>{r.agreement.number}</Code> · {r.agreement.title}</>},
 {key:'party',label:t('الطرف الآخر','The other side'),phone:'fact',kind:'text',value:r=>r.agreement.party?partyName(r.agreement.party,isAr):r.agreement.counterparty??'—'},
 {key:'version',label:t('النسخة','Version'),phone:'number',kind:'number',value:r=>r.agreement.version_no},
 {key:'reviewer',label:t('المراجع','Reviewer'),phone:'fact',kind:'text',value:r=>personName(r.agreement.reviewer,isAr)},
 {key:'origin',label:t('المصدر','Source'),phone:'fact',kind:'text',value:r=>word(ORIGIN,r.agreement.origin.kind,isAr)+' · '+word(AGREEMENT_KIND,r.agreement.kind,isAr)},
 {key:'changed',label:t('آخر تغيير','Last change'),phone:false,kind:'date',value:r=>r.agreement.updated_at,render:r=>momentText(r.agreement.updated_at,language)},
 {key:'status',label:t('الحالة','Status'),phone:'chip',kind:'status',value:r=>({label:word(AGREEMENT_STATUS,r.agreement.status,isAr),tone:r.agreement.status==='signed'?'success':r.agreement.status==='cancelled'?'quiet':'sand'})}];
 return <section className="legal-screen"><PageTop title={t('الاتفاقيات','Agreements')} count={read.data&&all.length<200?all.length:undefined} phone={phone} help={{topic:t('الاتفاقيات','Agreements'),content:<p>{t('كل نسخة مرقّمة ومحفوظة. الإجازة لنسخة وحزمة بعينها؛ أي تغيير لاحق في النص أو الطرف أو الملاحق يعيدها للمراجعة.','Every version is numbered and kept. Clearance covers one exact version and pack; changing its text, other side or annexes returns it to review.')}</p>}} action={action&&listShown&&<Button icon={<Plus/>} onClick={action.onClick}>{action.label}</Button>}/><PrivacyLine/>
 <Button tone="quiet" busy={read.loading} onClick={read.reload}>{t('تحديث','Refresh')}</Button>{read.data&&read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={1} onClose={()=>setDismissed(read.error)} onRetry={read.retry}/>}
 {/* Owner rule 12: the status is chosen in «المزيد من التصفية» and shows in the one filter row as a removable chip. */}
 <ListControls views={[]} activeView={list.view} onViewChange={list.setView} search={list.search} onSearchChange={list.setSearch} searchLabel={t('بحث بالرقم أو العنوان أو الطرف','Search by number, title or other side')} quickFilters={[]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters} resultCount={all.length} onClearFilters={()=>{list.clear();list.setView('all');}}
  extraFilters={list.view!=='all'?[{key:'status',label:t('الحالة: ','Status: ')+word(AGREEMENT_STATUS,list.view,isAr),onRemove:()=>list.setView('all')}]:[]}
  moreFilters={<SelectField label={t('الحالة','Status')} value={list.view} onChange={list.setView} options={[{value:'all',label:t('كل الحالات','All statuses')},...Object.keys(AGREEMENT_STATUS).map(value=>({value,label:word(AGREEMENT_STATUS,value,isAr)}))]}/>}/>
 {all.length>=200&&<p className="legal-note">{t('تعرض القراءة أحدث 200 اتفاقية مطابقة يمكنك فتحها. ضيّق البحث للوصول إلى غيرها.','This read shows the latest 200 matching agreements you can open. Narrow the search to find others.')}</p>}
 <ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':listShown?'ready':'empty'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}} noAccess={{message:t('تحتاج صلاحية فتح الاتفاقيات في مساحة الشؤون القانونية.','Agreement access in the Legal workspace is required.')}} empty={{message:t('ستظهر هنا الاتفاقيات التي يمكنك فتحها ونسخها وحالاتها.','Agreements you can open, their versions and statuses will appear here.'),action}}>
 <DataList rows={rows} columns={columns} onOpen={r=>open(r.id)} quietRow={r=>['signed','cancelled'].includes(r.agreement.status)} lateReason={r=>r.agreement.on_hold?t('عليها إيقاف قانوني','Under a legal hold'):undefined} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort} resetKey={list.resetKey} filtered={filtered||list.filtered}/></ScreenState>
 {read.data?.holds&&<LegalCard title={t('الإيقافات القانونية السارية','Legal holds in force')} actions={read.data.can.hold&&<Button tone="secondary" onClick={()=>{position.current=captureTaskPageReturn();setHolding(true);}}>{t('إيقاف مورد','Hold a supplier')}</Button>}><HoldList holds={read.data.holds} onChanged={()=>{void read.reload();}}/></LegalCard>}
 {phone&&action&&listShown&&<><div className="legal-bottom-space"/><div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button fullWidth icon={<Plus/>} onClick={action.onClick}>{action.label}</Button></div></div></>}
 {adding&&read.data&&<AgreementForm canWrite={()=>!!read.data?.can.create} onDone={openNew} onClose={()=>setAdding(false)}/>}
 {holding&&read.data&&<HoldForm canWrite={()=>!!read.data?.can.hold} onDone={()=>{setHolding(false);void read.reload();}} onClose={()=>setHolding(false)}/>}
 {selected&&read.data&&!adding&&!holding&&<AgreementPanel key={selected} id={selected} initial={ack?.value.id===selected?ack.value:undefined} onClose={close} onChanged={value=>{if(value)setAck({source:read.data,value});void read.reload();}} onOpen={(id,title)=>{list.setView('all');list.setSearch('');open(id,title??all.find(a=>a.id===id)?.title);void read.reload();}}/>}
 </section>;
}
