/** Read-only Legal queues, using the server's dates, reach and original windows. */
import {useEffect,useRef} from 'react';
import {useNavigate} from 'react-router-dom';
import type {Agreement,LegalRequest} from '@/lib/legal/api';
import {AGREEMENT_STATUS,REQUEST_STATUS,personName,word} from '@/lib/legal/labels';
import {Button} from '@/components/ui/standard/Button';
import {DataList,type DataRow} from '@/components/ui/standard/DataList';
import {PageTop} from '@/components/ui/standard/PageTop';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {LoadingShapes} from '@/components/ui/standard/States';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {useListState} from '@/components/ui/standard/useListState';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {useLegalAuthorityKey,useLegalMemoryDraft} from './designScope';
import {Code,LegalCard,OPEN_REQUEST,dayText,daysLate,lateText,returnState,useLegalText} from './legalStandard';
import {useLegalLoad,PrivacyLine} from './parts';

interface QueueRow extends DataRow{title:string;code?:string;status:string;due?:string|null;person?:string;late?:string;section:string;target:string}
function addDays(day:string,n:number){const d=new Date(day.slice(0,10)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export default function TodayPage(){const scope=useLegalAuthorityKey();return <TodayForAuthority key={scope}/>;}
function TodayForAuthority(){
 const {t,isAr,language}=useLegalText(),phone=useNarrowScreen(),navigate=useNavigate(),read=useLegalLoad(api=>api.today(),[]),d=read.data;
 const departing=useRef(false);
 const [position,setPosition]=useLegalMemoryDraft<TaskPageReturn|null>('today-return',()=>null);
 useEffect(()=>{if(!d||!position||departing.current)return;let frame=0;const restore=()=>{if(restoreTaskPageReturn(position))setPosition(null);else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[!!d,position]);
 const go=(path:string)=>{departing.current=true;const saved=captureTaskPageReturn();setPosition(saved);navigate(path,returnState(t('اليوم','Today')));};
 const open=(row:QueueRow)=>go('/legal/'+row.section+'?open='+encodeURIComponent(row.target));
 const request=(r:LegalRequest):QueueRow=>({id:r.id,target:r.id,section:'requests',title:r.subject,code:r.number,status:word(REQUEST_STATUS,r.status,isAr),due:r.due_on,person:personName(r.assigned_to,isAr),late:OPEN_REQUEST.has(r.status)?lateText(daysLate(r.due_on,d!.today),language):''});
 const agreement=(a:Agreement):QueueRow=>({id:a.id,target:a.id,section:'agreements',title:a.title,code:a.number,status:word(AGREEMENT_STATUS,a.status,isAr),person:personName(a.reviewer,isAr)});
 const ask=d?.can.ask?()=>go('/legal/requests?new=1'):undefined;
 return <section className="legal-screen" aria-label={t('اليوم','Today')}><PageTop phone={phone} title={t('اليوم','Today')} help={{topic:t('اليوم','Today'),content:<p>{t('ما ينتظرك والالتزامات المستحقة، بتوقيت الرياض. تظهر التذكيرات هنا فقط.','What waits for you and duties due, on Riyadh time. Reminders appear here only.')}</p>}} action={ask&&<Button onClick={ask}>{t('اسأل الشؤون القانونية','Ask Legal')}</Button>}/><PrivacyLine/>
 <div className="legal-actions"><Button tone="quiet" busy={read.loading} onClick={()=>{void read.reload();}}>{t('تحديث','Refresh')}</Button></div>
 {read.error&&<RevealedFailureBanner placement="in-place" message={read.error+(d?t(' آخر قراءة ظاهرة؛ أعد المحاولة لتحديثها.',' The last read is shown; retry to refresh it.'):'')} attempt={1} onRetry={read.retry}/>}
 {!d&&!read.error&&<LoadingShapes variant="cards"/>}
 {d&&<>
 {!d.legal_on&&<p className="legal-note">{t('الشؤون القانونية متوقفة. يمكنك قراءة ما تسمح به صلاحياتك؛ الإجراءات الجديدة غير متاحة.','Legal is switched off. You can read what your permissions allow; new actions are unavailable.')}</p>}
 <TodayQueue name="duties" title={t('الالتزامات المستحقة','Duties due')} cap={50} rows={d.obligations.map(o=>({id:o.id,target:o.id,section:'obligations',title:o.title,status:t('مفتوح','Open'),due:o.due_on,person:personName(o.owner,isAr),late:o.overdue?lateText(daysLate(o.due_on,d.today),language):''}))} onOpen={open} empty={t('لا شيء مستحق حتى ','Nothing due by ')+dayText(addDays(d.today,d.notice_days),language)+'.'}/>
 <TodayQueue name="mine" title={t('طلباتي','My requests')} cap={20} rows={d.my_requests.map(request)} onOpen={open} empty={t('لا توجد طلبات مفتوحة لك.','You have no open requests.')}/>
 {d.assigned.length>0&&<TodayQueue name="assigned" title={t('طلبات أُسندت إليّ','Requests given to me')} cap={50} rows={d.assigned.map(request)} onOpen={open}/>}
 {d.reviewing.length>0&&<TodayQueue name="reviewing" title={t('اتفاقيات أراجعها','Agreements I review')} cap={50} rows={d.reviewing.map(agreement)} onOpen={open}/>}
 {d.to_triage&&<LegalCard title={t('للاستلام والتوزيع','To take on and assign')}><div className="legal-actions"><Button tone="secondary" onClick={()=>go('/legal/review')}>{t('إحالات واردة','Incoming handoffs')}: <Code>{d.to_triage.handoffs}</Code></Button><Button tone="secondary" onClick={()=>go('/legal/review')}>{t('طلبات دون مراجع','Requests with no reviewer')}: <Code>{d.to_triage.requests}</Code></Button></div></LegalCard>}
 {!!d.to_clear?.length&&<TodayQueue name="clear" title={t('بانتظار الإجازة','Waiting for clearance')} cap={50} rows={d.to_clear.map(agreement)} onOpen={open}/>}
 {!!d.to_sign?.length&&<TodayQueue name="sign" title={t('بانتظار قرار التوقيع','Waiting for a signing decision')} cap={50} rows={d.to_sign.map(agreement)} onOpen={open} note={t('افتح الاتفاقية لمعرفة ما يمكنك فعله؛ قرارك يتبع صلاحياتك والفصل بين المراجعة والتوقيع.','Open the agreement to see what you can do; your permissions and the separation of review and signing still apply.')}/>}
 {!!d.to_verify?.length&&<TodayQueue name="verify" title={t('نسخ موقّعة بانتظار التحقق','Signed copies waiting to be checked')} rows={d.to_verify.map(x=>({...agreement(x.agreement),id:x.copy.id,status:t('بانتظار التحقق','Waiting to be checked'),person:personName(x.copy.uploaded_by,isAr)}))} onOpen={open} note={t('لا يتحقق الشخص من النسخة التي رفعها. افتح الاتفاقية لقراءة النسخة وصلاحياتها.','A person cannot check a copy they uploaded. Open the agreement to read the copy and its permissions.')}/>}
 </>}
 {phone&&ask&&<><div className="legal-bottom-space"/><div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button fullWidth onClick={ask}>{t('اسأل الشؤون القانونية','Ask Legal')}</Button></div></div></>}
 </section>;
}
function TodayQueue({name,title,rows,cap,note,empty,onOpen}:{name:string;title:string;rows:QueueRow[];cap?:number;note?:string;empty?:string;onOpen:(row:QueueRow)=>void}){
 const {t,language}=useLegalText(),list=useListState('legal-today-'+name,{pageSize:50});
 return <LegalCard title={title}>{note&&<p className="legal-note">{note}</p>}{cap&&rows.length>=cap&&<p className="legal-note">{t('تعرض هذه القراءة حتى '+cap+' سجلاً؛ قد توجد سجلات أخرى.','This read shows up to '+cap+' records; there may be others.')}</p>}
 <DataList rows={rows} onOpen={onOpen} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort} lateReason={r=>r.late} empty={{text:empty??t('لا شيء ينتظرك هنا.','Nothing waits for you here.')}} columns={[
 {key:'title',label:title,primary:true,phone:'title',kind:'text',value:r=>r.title,render:r=><>{r.code&&<><Code>{r.code}</Code> · </>}{r.title}</>},
 {key:'person',label:t('المسؤول','Person'),phone:'fact',kind:'text',value:r=>r.person??'—'},
 {key:'due',label:t('الموعد','Due'),phone:'fact',kind:'date',value:r=>r.due,render:r=>r.due?dayText(r.due,language):'—'},
 {key:'status',label:t('الحالة','Status'),phone:'chip',kind:'status',value:r=>({label:r.status,tone:r.late?'danger':'sand'})}
 ]}/></LegalCard>;
}
