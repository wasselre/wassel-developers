/** The original, single-current purchase terms and four-eyes policy; no legal content changes. */
import {useContext,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {LegalApiContext,requestKey,type LegalApi,type StandardTerms} from '@/lib/legal/api';
import {TERMS_STATUS,personName,word} from '@/lib/legal/labels';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {DataList,type DataColumn,type DataRow} from '@/components/ui/standard/DataList';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TextField,useStandardForm} from '@/components/ui/standard/Field';
import {FilesChecklist} from '@/components/ui/standard/FilesChecklist';
import {ListControls} from '@/components/ui/standard/ListControls';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {searchMatches} from '@/components/ui/standard/search';
import {legalMay,useLegalAuthorityKey,useLegalMemoryDraft} from './designScope';
import {LegalCard,momentText,useLegalText} from './legalStandard';
import {LegalFileButton} from './FilePreview';
import {LegalFileBox,type LegalUpload} from './FileBox';
import {LegalTask} from './LegalTask';
import {LegalIntentFailure,useLegalIntent} from './intentDesign';
import {useLegalLoad,PrivacyLine} from './parts';

type TermsRead=Awaited<ReturnType<LegalApi['standardTerms']>>;
type Task={action:'add';id?:never}|{action:'approve'|'retire';id:string};
interface TermsRow extends DataRow{terms:StandardTerms;stale:boolean}
function tone(row:StandardTerms){return row.status==='approved'?'success' as const:row.status==='draft'?'sand' as const:'quiet' as const;}
export default function StandardTermsPage(){const scope=useLegalAuthorityKey();return <TermsForAuthority key={scope}/>;}
function TermsForAuthority(){
 const {t,language,isAr}=useLegalText(),phone=useNarrowScreen(),read=useLegalLoad(api=>api.standardTerms(),[]),list=useListState('legal-standard-terms',{view:'all'}),[params,setParams]=useSearchParams();
 const [mode,setMode]=useState<Task|null>(null),[last,setLast,clearLast]=useLegalMemoryDraft<Task|null>('standard-terms:last-task',()=>null),[dismissed,setDismissed]=useState(''),[ack,setAck]=useState<{source:TermsRead|null;value:StandardTerms;action:Task['action']}|null>(null);
 const waiting=!!ack&&ack.source===read.data,needsCurrent=waiting&&ack.action!=='add',all=!read.data?[]:waiting?[ack.value,...read.data.terms.filter(row=>row.id!==ack.value.id)]:read.data.terms;
 const selected=params.get('open'),opened=all.find(row=>row.id===selected),target=mode&&mode.action!=='add'?all.find(row=>row.id===mode.id):undefined;
 const stale=(row:StandardTerms)=>needsCurrent&&row.status==='approved'&&row.id!==ack?.value.id;
 const show=(id:string)=>{const next=new URLSearchParams(window.location.search);next.set('open',id);setParams(next);};
 const close=()=>{const next=new URLSearchParams(window.location.search);next.delete('open');setParams(next,{replace:true});};
 const task=(value:Task)=>{setLast(value);setMode(value);};
 const changed=(value:StandardTerms,action:Task['action'])=>{setAck({source:read.data,value,action});setMode(null);clearLast();if(selected)close();void read.reload();};
 const allowNew=!!read.data?.can.add&&!needsCurrent,create=read.data?.can.add?{label:t('نسخة جديدة','New version'),onClick:()=>task({action:'add'}),icon:<Plus/>}:undefined;
 const filtered=all.filter(row=>list.view==='all'||row.status===list.view).filter(row=>searchMatches(list.search,row.title,String(row.version_no),row.note??'',personName(row.created_by,isAr),row.retire_reason??''));
 const rows:TermsRow[]=filtered.map(terms=>({id:terms.id,terms,stale:stale(terms)}));
 const columns:DataColumn<TermsRow>[]=[
  {key:'title',label:t('الشروط','Terms'),kind:'text',primary:true,phone:'title',value:row=>row.terms.title},
  {key:'version',label:t('النسخة','Version'),kind:'number',phone:'number',value:row=>row.terms.version_no},
  {key:'creator',label:t('أضافها','Added by'),kind:'text',phone:'fact',value:row=>personName(row.terms.created_by,isAr)},
  {key:'created',label:t('أضيفت','Added'),kind:'date',phone:'fact',value:row=>row.terms.created_at,render:row=>momentText(row.terms.created_at,language)},
  {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:row.stale?t('حدّث الحالة','Refresh status'):needsCurrent&&row.terms.status==='approved'?t('اعتمدت؛ حدّث السارية','Approved; refresh current'):word(TERMS_STATUS,row.terms.status,isAr),tone:row.stale?'sand':tone(row.terms)})},
 ];
 return <section className="legal-screen"><PageTop title={t('الشروط القياسية للشراء','Standard purchase terms')} count={read.data?all.length:undefined} phone={phone} help={{topic:t('الشروط القياسية للشراء','Standard purchase terms'),content:<p>{t('نسخة معتمدة واحدة سارية في كل وقت. يعتمد المسودة زميل آخر؛ يستطيع مالكو النظام اعتماد مسوداتهم.','One approved version is current at a time. A colleague approves each draft; system owners may approve their own.')}</p>}} action={create&&all.length>0&&<Button icon={<Plus/>} disabledReason={!allowNew?t('حدّث الشروط لتأكيد النسخة السارية أولاً.','Refresh the terms to confirm the current version first.'):undefined} onClick={create.onClick}>{create.label}</Button>}/><PrivacyLine/>
 <Button tone="quiet" busy={read.loading} onClick={read.reload}>{t('تحديث','Refresh')}</Button>
 {read.data&&read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={1} onRetry={read.retry} onClose={()=>setDismissed(read.error)}/>}
 <p className="legal-note">{t('أمر الشراء الذي يستخدم النسخة السارية بعينها ولا يتجاوز إجماليه حد الإعفاء في إعدادات المشتريات لا يصل للشؤون القانونية. حد الإعفاء فارغ في البداية، فيصل كل أمر.','A purchase order that uses the current version exactly and whose total is within the exemption limit in Procurement\'s settings does not come to Legal. The limit starts empty, so every order comes.')}</p>
 {read.data&&<p className="legal-note" role="status">{needsCurrent?t('سُجّل الإجراء. حدّث القائمة لتأكيد النسخة السارية الآن؛ تفاصيل النسخ الأخرى لم تُحدّث بعد.','The action was recorded. Refresh the list to confirm the current version now; other version details have not been refreshed yet.'):read.data.current?t('السارية: النسخة ','Current: version ')+read.data.current.version:t('لا توجد نسخة سارية: يصل كل أمر للشؤون القانونية.','No current version: every order comes to Legal.')}</p>}
 {last&&!mode&&read.data&&<Button tone="secondary" onClick={()=>setMode(last)}>{t('متابعة المهمة السابقة','Resume the previous task')}</Button>}
 <ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':all.length?'ready':'empty'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}} noAccess={{message:t('تحتاج صلاحية عرض الشروط القياسية.','Standard terms viewing permission is required.')}} empty={{message:t('ستظهر هنا كل نسخ شروط الشراء وملفاتها وتاريخ اعتمادها.','All purchase terms versions, their files and approval history will appear here.'),action:create}}>
 <ListControls views={[{key:'all',label:t('كل النسخ','All versions'),count:all.length},{key:'draft',label:t('بانتظار الاعتماد','Awaiting approval'),count:all.filter(row=>row.status==='draft').length},{key:'retired',label:t('متوقفة','Retired'),count:needsCurrent?undefined:all.filter(row=>row.status==='retired').length}]} activeView={list.view} onViewChange={list.setView} search={list.search} onSearchChange={list.setSearch} searchLabel={t('بحث في الشروط','Search terms')} quickFilters={[]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters} resultCount={rows.length} onClearFilters={list.clear}/>
 <DataList rows={rows} columns={columns} onOpen={row=>show(row.id)} quietRow={row=>row.terms.status==='retired'} filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}/>
 </ScreenState>
 {phone&&create&&all.length>0&&<><div className="legal-bottom-space"/><div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button fullWidth icon={<Plus/>} disabledReason={!allowNew?t('حدّث الشروط لتأكيد النسخة السارية أولاً.','Refresh the terms to confirm the current version first.'):undefined} onClick={create.onClick}>{create.label}</Button></div></div></>}
 {read.data&&mode?.action==='add'?<TermsForm allowed={()=>allowNew&&legalMay('legal.standard_terms.approve')} onClose={()=>setMode(null)} onDone={value=>changed(value,'add')}/>:read.data&&mode&&target?<TermsDecision key={target.id+':'+mode.action} terms={target} action={mode.action as 'approve'|'retire'} allowed={()=>legalMay('legal.standard_terms.approve')&&!needsCurrent} onClose={()=>setMode(null)} onDone={value=>changed(value,mode.action)}/>:opened&&<TaskPage title={opened.title} onClose={close} primary={{label:opened.can_approve?t('مراجعة الاعتماد','Review approval'):opened.can_retire?t('مراجعة الإيقاف','Review retirement'):t('إغلاق','Close'),disabledReason:needsCurrent&&(opened.can_approve||opened.can_retire)?t('حدّث الشروط لتأكيد حالتها أولاً.','Refresh the terms to confirm their status first.'):undefined,onClick:()=>opened.can_approve?task({id:opened.id,action:'approve'}):opened.can_retire?task({id:opened.id,action:'retire'}):close()}}><TermsFacts terms={opened} stale={stale(opened)} currentUnconfirmed={needsCurrent}/>{opened.status==='draft'&&!opened.can_approve&&read.data?.can.approve&&<p className="legal-note">{t('يعتمدها شخص غير من أضافها.','Someone other than whoever added them approves them.')}</p>}</TaskPage>}
 {selected&&!opened&&read.data&&!read.loading&&!mode&&<TaskPage title={t('نسخة الشروط المطلوبة','Requested terms version')} onClose={close} primary={{label:t('تحديث الشروط','Refresh terms'),onClick:read.reload}}><p>{t('لا تظهر هذه النسخة في القراءة الحالية؛ حدّث الشروط أو ارجع إلى القائمة.','This version is not in the current read; refresh the terms or return to the list.')}</p></TaskPage>}
 </section>;
}
function TermsFacts({terms:s,stale=false,currentUnconfirmed=false}:{terms:StandardTerms;stale?:boolean;currentUnconfirmed?:boolean}){
 const {t,language,isAr}=useLegalText(),replacement=/^replaced_by_v(\d+)$/.exec(s.retire_reason??'');
 return <><StatusChip tone={stale?'sand':tone(s)}>{stale?t('حدّث الحالة','Refresh status'):currentUnconfirmed&&s.status==='approved'?t('اعتمدت؛ حدّث السارية','Approved; refresh current'):word(TERMS_STATUS,s.status,isAr)}</StatusChip><p>{t('النسخة','Version')} <bdi>{s.version_no}</bdi></p><LegalFileButton fileId={s.file_id} name={s.file_name??undefined}>{s.file_name??t('ملف الشروط','Terms file')}</LegalFileButton><p className="legal-meta">{t('بصمة الملف','File fingerprint')}: <bdi className="legal-text">{s.sha256}</bdi></p>{s.note&&<p className="legal-text">{s.note}</p>}<p>{t('أضافها','Added by')} {personName(s.created_by,isAr)} · {momentText(s.created_at,language)}</p>{s.approved_at&&<p>{t('اعتمدها','Approved by')} {personName(s.approved_by,isAr)} · {momentText(s.approved_at,language)}</p>}{s.retired_at&&<p>{t('أوقفها','Retired by')} {personName(s.retired_by,isAr)} · {momentText(s.retired_at,language)}</p>}{s.retire_reason&&<p className="legal-text">{t('سبب الإيقاف','Retirement reason')}: {replacement?t('استُبدلت بالنسخة ','Replaced by version ')+replacement[1]:s.retire_reason}</p>}</>;
}
function assertTerms(value:StandardTerms){if(!value?.id||!Number.isInteger(value.version_no)||!value.file_id||!value.sha256||!['draft','approved','retired'].includes(value.status))throw new Error('Unconfirmed terms receipt');return value;}
interface NewTerms{key:string;title:string;note:string;file:LegalUpload|null}
function TermsForm({onDone,onClose,allowed}:{onDone:(value:StandardTerms)=>void;onClose:()=>void;allowed:()=>boolean}){
 const {t}=useLegalText(),api=useContext(LegalApiContext),form=useStandardForm(),[pending,setPending]=useState(false),pendingRef=useRef(false);
 const command=useLegalIntent<NewTerms,StandardTerms>('new-standard-terms',()=>({key:requestKey('legal-terms'),title:'',note:'',file:null}),allowed,async intent=>assertTerms(await api.addStandardTerms({title:intent.title,file_id:intent.file!.id,sha256:intent.file!.sha256,note:intent.note||null},intent.key)),onDone),f=command.fields;
 const submit=async()=>{if(command.busy||pendingRef.current||!allowed()||!f.file||!command.frozen&&!form.check())return false;return command.run();};
 return <LegalTask page title={t('نسخة شروط جديدة','New terms version')} form={form} busy={command.busy} pending={pending} saved={command.saved} onSavedEnd={()=>{void command.complete();}} action={t('إضافة كمسودة','Add as a draft')} disabledReason={!allowed()?t('إضافة الشروط غير متاحة الآن.','Adding terms is not available now.'):!f.file?t('ارفع ملف الشروط أولاً.','Upload the terms file first.'):undefined} onClose={onClose} onSubmit={submit}>
 <LegalIntentFailure command={command} retry={submit}/>{command.receipt?<LegalCard title={command.receipt.title}><TermsFacts terms={command.receipt}/></LegalCard>:<fieldset disabled={command.busy||command.frozen} className="legal-form"><p>{t('تُضاف نسخة مسودة للمراجعة. لن تصبح سارية بمجرد إضافتها.','This adds a draft version for review. Adding it does not make it current.')}</p><TextField label={t('العنوان','Title')} value={f.title} onChange={value=>command.set('title',value)} required maxLength={200} validate={value=>value.trim().length<3?t('اكتب عنواناً من 3 أحرف على الأقل.','Write a title of at least 3 characters.'):undefined}/><FilesChecklist title={t('ورقة الشروط المطلوبة','Required terms paper')} items={[{key:'terms',label:t('ملف الشروط','Terms file'),state:f.file?'uploaded':'missing'}]} renderPaper={()=> <LegalFileBox draftKey="new-standard-terms:file" label={t('ملف الشروط','Terms file')} hideLabel value={f.file} onChange={value=>command.set('file',value)} onPending={value=>{pendingRef.current=value;setPending(value);}} disabledReason={command.busy||command.frozen?t('انتظر تأكيد النتيجة.','Wait for the result to be confirmed.'):undefined}/>}/><TextField label={t('ملاحظة (اختياري)','Note (optional)')} textarea rows={3} value={f.note} onChange={value=>command.set('note',value)} maxLength={1000}/></fieldset>}
 </LegalTask>;
}
function TermsDecision({terms,action,allowed,onDone,onClose}:{terms:StandardTerms;action:'approve'|'retire';allowed:()=>boolean;onDone:(value:StandardTerms)=>void;onClose:()=>void}){
 const {t}=useLegalText(),api=useContext(LegalApiContext),form=useStandardForm(),command=useLegalIntent<{reason:string},StandardTerms>('terms:'+terms.id+':'+action,()=>({reason:''}),allowed,async(intent,recovering)=>{
  if(recovering){const current=await api.standardTerms(),recorded=current.terms.find(value=>value.id===terms.id);if(recorded?.status===(action==='approve'?'approved':'retired'))return assertTerms(recorded);}
  const result=assertTerms(await api.decideStandardTerms(terms.id,action,action==='retire'?intent.reason.trim():null));if(result.id!==terms.id||result.status!==(action==='approve'?'approved':'retired'))throw new Error('Unconfirmed terms decision');return result;
 },onDone),submit=async()=>{if(command.busy||!allowed()||!command.frozen&&!form.check())return false;return command.run();};
 return <LegalTask page title={action==='approve'?t('اعتماد نسخة الشروط','Approve the terms version'):t('إيقاف نسخة الشروط','Retire the terms version')} form={form} busy={command.busy} saved={command.saved} onSavedEnd={()=>{void command.complete();}} onClose={onClose} onSubmit={submit} action={action==='approve'?t('اعتماد وجعلها السارية','Approve and make current'):t('إيقاف النسخة','Retire the version')} danger={action==='retire'} disabledReason={!allowed()?t('حدّث الشروط وتحقق من صلاحية الإجراء.','Refresh the terms and check that this action is available.'):undefined}>
 <LegalIntentFailure command={command} retry={submit}/><LegalCard title={terms.title}><TermsFacts terms={command.receipt??terms} currentUnconfirmed={!!command.receipt}/></LegalCard>{!command.receipt&&<><p className="legal-note">{action==='approve'?t('ستصبح هذه النسخة السارية، وتتوقف النسخة السارية السابقة مع الاحتفاظ بتاريخها. قد تُعفى أوامر الشراء التي تستخدم هذه النسخة من المراجعة وفق حد المشتريات. لا يمكن التراجع عن الاعتماد هنا.','This version becomes current and the previous current version retires with its history retained. Orders using this version may skip review within Procurement\'s limit. Approval cannot be undone here.'):t('تتوقف هذه النسخة مع الاحتفاظ بملفها وتاريخها. إذا لم تعتمد نسخة أخرى، تصل كل أوامر الشراء للشؤون القانونية. لا يمكن إعادة اعتماد النسخة المتوقفة؛ أضف نسخة جديدة.','This version retires with its file and history retained. If no other version is approved, every purchase order comes to Legal. A retired version cannot be approved again; add a new version.')}</p>{action==='retire'&&<fieldset disabled={command.busy||command.frozen} className="legal-form"><TextField label={t('سبب الإيقاف','Why these terms are retired')} value={command.fields.reason} onChange={value=>command.set('reason',value)} required maxLength={500} validate={value=>value.trim().length<3?t('اكتب 3 أحرف على الأقل.','Write at least 3 characters.'):undefined}/></fieldset>}</>}
 </LegalTask>;
}
