import {RecordNotes,RecordHistory,RecordDuties} from './RecordLists';
import {useRecordLists,type RecordListControl} from './recordNavigation';
/** Restricted matters remain visible only to their named people and system owners. No access is inferred from links or roles. */
import {useContext,useState,useEffect,useRef} from 'react';
import {Plus} from 'lucide-react';
import {useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {LegalApiContext,requestKey,type Matter,type MatterDetail} from '@/lib/legal/api';
import {MATTER_KIND,MATTER_ROLE,MATTER_STATUS,partyName,personName,word} from '@/lib/legal/labels';
import {useAppStore} from '@/stores/appStore';
import {useAccessStore} from '@/lib/access/useAccess';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {StatusChip} from '@/components/ui/standard/Chips';
import {DataList,type DataColumn,type DataRow} from '@/components/ui/standard/DataList';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TextField,useStandardForm} from '@/components/ui/standard/Field';
import {ListControls} from '@/components/ui/standard/ListControls';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {TaskPage,captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {searchMatches} from '@/components/ui/standard/search';
import {legalMay,useLegalAuthorityKey,useLegalMemoryDraft} from './designScope';
import {LegalCard,LegalFileRows,SavedViews,Code,momentText,readReturnState,useLegalText} from './legalStandard';
import {HoldForm,HoldList,HoldTask,type HoldTaskSpec} from './HoldsPanel';
import {ObligationForm,DutyDetail} from './ObligationsPage';
import {LegalTask} from './LegalTask';
import {LegalIntentFailure,useLegalIntent} from './intentDesign';
import {MatterActionTask,type MatterAction} from './MatterActionTask';
import {RecordEntryTask,type EntryReceipt} from './RecordEntryTask';
import {PartySelect,useLegalLoad} from './parts';

interface MatterRow extends DataRow{matter:Matter}
export default function MattersPage(){const scope=useLegalAuthorityKey();return <MattersForAuthority key={scope}/>;}
function MattersForAuthority(){
 const {t,isAr,language}=useLegalText(),phone=useNarrowScreen(),read=useLegalLoad(api=>api.matters(),[]),list=useListState('legal-matters',{view:'open'}),[params,setParams]=useSearchParams(),location=useLocation(),navigate=useNavigate();
 const [adding,setAdding]=useState(false),[dismissed,setDismissed]=useState(''),[ack,setAck]=useState<{source:typeof read.data;matter:MatterDetail}|null>(null),[revoked,setRevoked]=useState<{source:typeof read.data;id:string}|null>(null);
 const all=!read.data?[]:(ack?.source===read.data?[ack.matter,...read.data.matters.filter(row=>row.id!==ack.matter.id)]:read.data.matters).filter(row=>!(revoked?.source===read.data&&row.id===revoked.id)),selected=params.get('open'),cameFrom=readReturnState(location.state);
 const listReturn=useRef<TaskPageReturn|null>(null);
 useEffect(()=>{if(selected||adding||!listReturn.current)return;const saved=listReturn.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved)){if(listReturn.current===saved)listReturn.current=null;}else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,adding]);
 const open=(id:string,title?:string)=>{const saved=captureTaskPageReturn();listReturn.current=title?{...saved,opener:null,row:id,section:null,label:t('فتح '+title,'Open '+title),text:'',tag:'BUTTON',scroll:[],top:0,left:0}:saved;const next=new URLSearchParams(window.location.search);next.set('open',id);setParams(next);};
 const close=()=>{if(cameFrom){navigate(-1);return;}const next=new URLSearchParams(window.location.search);next.delete('open');setParams(next,{replace:true});};
 const changed=(matter:MatterDetail)=>{const actor=useAppStore.getState().currentUserId;if(!useAccessStore.getState().me?.is_owner&&!matter.people.some(person=>person.id===actor)){setRevoked({source:read.data,id:matter.id});setAck(null);close();}else setAck({source:read.data,matter});void read.reload();};
 const filtered=all.filter(m=>list.view==='all'||m.status===list.view).filter(m=>searchMatches(list.search,m.number,m.title,word(MATTER_KIND,m.kind,isAr),m.party?partyName(m.party,isAr):'')),rows:MatterRow[]=filtered.map(matter=>({id:matter.id,matter}));
 const columns:DataColumn<MatterRow>[]=[
 {key:'title',label:t('القضية','Matter'),primary:true,phone:'title',kind:'text',value:row=>row.matter.title,render:row=><><Code>{row.matter.number}</Code> · {row.matter.title}</>},
 {key:'kind',label:t('النوع','Kind'),phone:'fact',kind:'text',value:row=>word(MATTER_KIND,row.matter.kind,isAr)},
 {key:'role',label:t('دوري','My role'),phone:'fact',kind:'text',value:row=>row.matter.my_role?word(MATTER_ROLE,row.matter.my_role,isAr):t('مالك النظام','System owner')},
 {key:'people',label:t('الأشخاص','People'),phone:'number',kind:'number',value:row=>row.matter.people_count},
 {key:'changed',label:t('آخر تغيير','Last change'),phone:false,kind:'date',value:row=>row.matter.updated_at,render:row=>momentText(row.matter.updated_at,language)},
 {key:'status',label:t('الحالة','Status'),phone:'chip',kind:'status',value:row=>({label:word(MATTER_STATUS,row.matter.status,isAr),tone:row.matter.status==='closed'?'quiet':'sand'})}];
 const action=read.data?.can.create?{label:t('قضية','Matter'),onClick:()=>setAdding(true),icon:<Plus/>}:undefined;
 return <section className="legal-screen"><PageTop title={t('القضايا المقيّدة','Restricted matters')} phone={phone} count={read.data?all.length:undefined} subtitle={t('لا تظهر القضية إلا للأشخاص المسمَّين فيها، مهما كانت أدوارهم. ربط المشروع أو الطرف لا يفتحها لغيرهم.','A matter opens only to its named people, whatever their role says. Naming its project or other side does not open it to anyone else.')} action={action&&all.length>0&&<Button icon={<Plus/>} onClick={action.onClick}>{action.label}</Button>}/>
 <Button tone="quiet" busy={read.loading} onClick={read.reload}>{t('تحديث','Refresh')}</Button>{read.data?.system_owner&&<p className="legal-note">{t('أنت مالك للنظام: ترى كل القضايا، حتى التي لم تُسمَّ فيها.','You are a system owner: you see every matter, including those you are not named on.')}</p>}
 {read.data&&read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={1} onClose={()=>setDismissed(read.error)} onRetry={read.retry}/>}
 <ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':all.length?'ready':'empty'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}} noAccess={{message:t('تحتاج صلاحية القضايا وأن تكون مسمّى في القضية، أو تكون مالكاً للنظام.','Matter permission and named access, or system ownership, are required.')}} empty={{message:t('ستظهر هنا القضايا التي تستطيع فتحها وأشخاصها وحالتها.','Matters you can open, their people and status will appear here.'),action}}>
 <SavedViews active={list.view} onChange={list.setView} views={[{key:'open',label:t('المفتوحة','Open'),count:String(all.filter(m=>m.status==='open').length)},{key:'all',label:t('كل القضايا','All matters'),count:String(all.length)},{key:'closed',label:t('المغلقة','Closed'),count:String(all.filter(m=>m.status==='closed').length)}]}/>
 <ListControls views={[]} activeView={list.view} onViewChange={list.setView} search={list.search} onSearchChange={list.setSearch} searchLabel={t('بحث في القضايا المتاحة لك','Search matters available to you')} quickFilters={[]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters} resultCount={rows.length} onClearFilters={list.clear}/>
 <DataList rows={rows} columns={columns} onOpen={row=>open(row.id)} quietRow={row=>row.matter.status==='closed'} filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}/>
 </ScreenState>{phone&&action&&all.length>0&&<><div className="legal-bottom-space"/><div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button fullWidth icon={<Plus/>} onClick={action.onClick}>{action.label}</Button></div></div></>}
 {adding&&read.data&&<MatterForm canWrite={()=>!!read.data?.can.create} onClose={()=>setAdding(false)} onDone={matter=>{setAdding(false);changed(matter);list.setView('open');list.setSearch('');open(matter.id,matter.title);}}/>}
 {selected&&read.data&&!adding&&<MatterPanel key={selected} id={selected} initial={ack?.matter.id===selected?ack.matter:undefined} onClose={close} onChanged={changed} onUnavailable={()=>{setRevoked({source:read.data,id:selected});setAck(null);void read.reload();}}/>}
 </section>;
}
interface NewMatter{key:string;title:string;kind:string;summary:string;party:string}
function MatterForm({onDone,onClose,canWrite}:{onDone:(value:MatterDetail)=>void;onClose:()=>void;canWrite:()=>boolean}){
 const {t,isAr}=useLegalText(),api=useContext(LegalApiContext),form=useStandardForm(),allowed=()=>canWrite()&&legalMay('legal.matters.manage');
 const command=useLegalIntent<NewMatter,MatterDetail>('new-matter',()=>({key:requestKey('legal-matter'),title:'',kind:'dispute',summary:'',party:''}),allowed,async intent=>{const value=await api.saveMatter(null,null,{title:intent.title,kind:intent.kind,summary:intent.summary||null,party_id:intent.party||null},intent.key);if(!value?.id||!value.number||!value.people||!Number.isInteger(value.version))throw new Error('Unconfirmed new matter receipt');return value;},onDone),f=command.fields,submit=async()=>{if(command.busy||!allowed()||!command.frozen&&!form.check())return false;return command.run();};
 return <LegalTask page title={t('قضية جديدة','New matter')} form={form} busy={command.busy} saved={command.saved} onSavedEnd={()=>{void command.complete();}} action={t('فتح القضية','Open the matter')} disabledReason={!allowed()?t('تحتاج صلاحية إدارة القضايا.','Matter management permission is required.'):undefined} onClose={onClose} onSubmit={submit}><LegalIntentFailure command={command} retry={submit}/>{command.receipt?<><p>{command.receipt.number} · {command.receipt.title}</p><p className="legal-text">{command.receipt.summary}</p></>:<fieldset disabled={command.busy||command.frozen} className="legal-form"><p className="legal-note">{t('تكون أنت مسؤول القضية الأول، وتختار من يُسمّى فيها. يستطيع مالكو النظام فتحها.','You become its first lead and choose who is named on it. System owners can open it.')}</p><TextField label={t('العنوان','Title')} value={f.title} onChange={value=>command.set('title',value)} required maxLength={200} validate={value=>value.trim().length<3?t('اكتب عنواناً من 3 أحرف على الأقل.','Write a title of at least 3 characters.'):undefined}/><ChoiceButtons label={t('النوع','Kind')} options={Object.keys(MATTER_KIND).map(value=>({value,label:word(MATTER_KIND,value,isAr)}))} value={f.kind} onChange={value=>command.set('kind',value)}/><PartySelect label={t('الطرف الآخر (اختياري)','The other side (optional)')} value={f.party} onChange={value=>command.set('party',value)}/><TextField label={t('الملخص (خاص بأشخاص القضية)','Summary (for the matter’s people only)')} textarea rows={5} maxLength={4000} value={f.summary} onChange={value=>command.set('summary',value)}/></fieldset>}</LegalTask>;
}
type Mode={kind:'entry';entry:'note'|'file'}|{kind:'action';action:MatterAction}|{kind:'new-hold'}|{kind:'new-duty'}|{kind:'hold';id:string;action:HoldTaskSpec['action']}|{kind:'duty-view';id:string};
function MatterPanel({id,initial,onClose,onChanged,onUnavailable}:{id:string;initial?:MatterDetail;onClose:()=>void;onChanged:(value:MatterDetail)=>void;onUnavailable:()=>void}){
 const {t,isAr,language}=useLegalText(),api=useContext(LegalApiContext),read=useLegalLoad(a=>a.matter(id),[id]),[unavailable,setUnavailable]=useState(false),[mode,setMode]=useState<Mode|null>(null),[last,setLast,clearLast]=useLegalMemoryDraft<Mode|null>('matter-previous-task:'+id,()=>null),[dismissed,setDismissed]=useState(''),[fileLimit,setFileLimit]=useState(50),[resume,setResume]=useState<TaskPageReturn|null>(null),lists=useRecordLists();
 const m=unavailable?null:read.data??(!read.error?initial:null);
 const open=(value:Mode)=>{setResume(captureTaskPageReturn());setLast(value);setMode(value);},done=(value:MatterDetail)=>{read.setData(value);setMode(null);clearLast();onChanged(value);},refresh=()=>{setMode(null);clearLast();void read.reload();},retry=async()=>{await read.retry();setUnavailable(false);};
 if(!m)return <TaskPage title={t('القضية المطلوبة','Requested matter')} onClose={onClose}><ScreenState status={read.loading?'loading':read.error||unavailable?'failed':'loading'} loading={{variant:'record-body'}} failed={{message:read.error||t('تعذر فتح القضية في هذه القراءة. لا تؤكد الرسالة وجود قضية يمكنك فتحها.','The matter could not be opened in this read. This message does not confirm that an accessible matter exists.'),onRetry:retry}}>{null}</ScreenState></TaskPage>;
 const retire=()=>{setUnavailable(true);onUnavailable();},entryDone=(receipt:EntryReceipt)=>{const next=receipt.kind==='note'?{...m,notes:[...m.notes.filter(note=>note.id!==receipt.value.id),receipt.value]}:{...m,files:[...m.files.filter(file=>file.id!==receipt.value.id),receipt.value]};done(next);void read.reload();};
 if(mode?.kind==='entry')return <RecordEntryTask entity="matter" id={id} kind={mode.entry} title={mode.entry==='note'?t('ملاحظة لأشخاص القضية','Note for the matter’s people'):t('إرفاق ملف بالقضية','Attach a matter file')} allowed={()=>mode.entry==='note'?m.can.note:m.can.attach} readCurrent={()=>api.matter(id)} onDone={entryDone} onClose={()=>setMode(null)} onUnavailable={retire}/>;
 if(mode?.kind==='action')return <MatterActionTask matter={m} action={mode.action} onDone={done} onClose={()=>setMode(null)} onUnavailable={retire}/>;
 if(mode?.kind==='new-hold')return <HoldForm matterId={id} partyId={m.party?.id??null} canWrite={()=>m.can.hold} onClose={()=>setMode(null)} onDone={value=>{if(value)done({...m,holds:[value,...m.holds.filter(h=>h.id!==value.id)]});else refresh();void read.reload();}}/>;
 if(mode?.kind==='new-duty')return <ObligationForm matterId={id} canWrite={()=>m.can.obligation} onClose={()=>setMode(null)} onDone={value=>{if(value)done({...m,obligations:[value,...m.obligations.filter(o=>o.id!==value.id)]});else refresh();void read.reload();}}/>;
 if(mode?.kind==='hold'){const h=m.holds.find(h=>h.id===mode.id);if(h)return <HoldTask task={{hold:h,action:mode.action}} onClose={()=>setMode(null)} onDone={value=>{done({...m,holds:m.holds.map(h=>h.id===value.id?value:h)});void read.reload();}}/>;}
 if(mode?.kind==='duty-view'){const o=m.obligations.find(o=>o.id===mode.id);if(o)return <DutyDetail o={o} onClose={()=>setMode(null)} onChanged={value=>{if(value)done({...m,obligations:m.obligations.map(o=>o.id===value.id?value:o)});else refresh();void read.reload();}}/>;}
 return <TaskPage title={m.title} resume={resume} onClose={onClose} primary={{label:m.can.note?t('ملاحظة خاصة','Private note'):t('العودة إلى القضايا','Back to matters'),onClick:()=>m.can.note?open({kind:'entry',entry:'note'}):onClose()}}>
 <div className="legal-screen"><Code>{m.number}</Code><StatusChip tone={m.status==='closed'?'quiet':'sand'}>{word(MATTER_STATUS,m.status,isAr)}</StatusChip><p>{word(MATTER_KIND,m.kind,isAr)}{m.party?' · '+partyName(m.party,isAr):''}</p><p className="legal-note">{t('تفتح هذه القضية لأشخاصها المسمّين فقط، ولمالكي النظام. ربط مشروع أو طرف لا يمنح حق وصول.','This matter opens to its named people and system owners only. Linking a project or party grants no access.')}</p>
 <Button tone="quiet" busy={read.loading} onClick={read.reload}>{t('تحديث','Refresh')}</Button>{read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={1} onClose={()=>setDismissed(read.error)} onRetry={retry}/>}
 {m.summary&&<p className="legal-text">{m.summary}</p>}<p>{t('فتحها','Opened by')} {personName(m.created_by,isAr)} · {momentText(m.created_at,language)}</p>{m.closed_at&&<p className="legal-text">{t('أغلقت','Closed')} {momentText(m.closed_at,language)} · {m.close_reason}</p>}
 <div className="legal-actions">{last&&!mode&&<Button tone="secondary" onClick={()=>open(last)}>{t('متابعة المهمة السابقة','Resume the previous task')}</Button>}{m.can.people&&<Button tone="secondary" onClick={()=>open({kind:'action',action:{kind:'person'}})}>{t('تسمية شخص','Name a person')}</Button>}{m.can.attach&&<Button tone="secondary" onClick={()=>open({kind:'entry',entry:'file'})}>{t('إرفاق ملف','Attach a file')}</Button>}{m.can.hold&&<Button tone="secondary" onClick={()=>open({kind:'new-hold'})}>{t('إيقاف قانوني','Legal hold')}</Button>}{m.can.obligation&&<Button tone="secondary" onClick={()=>open({kind:'new-duty'})}>{t('التزام','Duty')}</Button>}{m.can.close&&<Button tone="secondary" onClick={()=>open({kind:'action',action:{kind:'close'}})}>{t('إغلاق القضية','Close the matter')}</Button>}</div>
 <LegalCard title={t('الأشخاص المسمّون','Named people')}><MatterPeople listControl={lists('people')} m={m} onAction={action=>open({kind:'action',action})}/></LegalCard>
 <LegalCard title={t('الملفات','Files')}>{m.files.length?<><LegalFileRows files={m.files.slice(0,fileLimit)}/>{fileLimit<m.files.length&&<Button tone="quiet" onClick={()=>setFileLimit(value=>value+50)}>{t('عرض المزيد','Show more')} · <bdi>{Math.min(fileLimit,m.files.length)} / {m.files.length}</bdi></Button>}</>:<p>{t('ستظهر ملفات القضية المرفقة هنا.','Attached matter files will appear here.')}</p>}</LegalCard>
 <LegalCard title={t('الملاحظات','Notes')}>{m.notes.length?<RecordNotes listControl={lists('notes')} notes={m.notes}/>:<p>{t('ستظهر هنا الملاحظات الخاصة بأشخاص القضية.','Notes for the matter’s people will appear here.')}</p>}</LegalCard>
 {m.obligations.length>0&&<LegalCard title={t('الالتزامات','Duties')}><RecordDuties listControl={lists('duties')} duties={m.obligations} onOpen={id=>open({kind:'duty-view',id})}/></LegalCard>}
 {m.holds.length>0&&<LegalCard title={t('الإيقافات القانونية','Legal holds')}><HoldList listControl={lists('holds')} scopeKey={id} holds={m.holds} onChanged={()=>{void read.reload();}} onTask={task=>open({kind:'hold',id:task.hold.id,action:task.action})}/></LegalCard>}
 {m.history&&<LegalCard title={t('سجل التغييرات','Change history')}><RecordHistory listControl={lists('history')} history={m.history}/></LegalCard>}
 </div></TaskPage>;
}
function MatterPeople({m,onAction,listControl}:{listControl:RecordListControl;m:MatterDetail;onAction:(value:MatterAction)=>void}){
 const {t,isAr,language}=useLegalText();interface Row extends DataRow{person:MatterDetail['people'][number]}
 const rows:Row[]=m.people.map(person=>({id:person.id,person})),columns:DataColumn<Row>[]=[{key:'name',label:t('الشخص','Person'),kind:'text',primary:true,phone:'title',value:row=>personName(row.person,isAr)},{key:'role',label:t('الدور','Role'),kind:'status',phone:'chip',value:row=>({label:word(MATTER_ROLE,row.person.role,isAr),tone:row.person.role==='lead'?'sand':'quiet'})},{key:'opens',label:t('فتح القضايا','Opening matters'),phone:'fact',kind:'text',value:row=>row.person.opens_matters?t('لديه صلاحية القضايا','Holds matter permission'):t('لا يملك صلاحية فتح القضايا بعد','Cannot open matters yet')},{key:'added',label:t('سُمّي','Named'),phone:'fact',kind:'date',value:row=>row.person.added_at,render:row=>momentText(row.person.added_at,language)}];
 return <DataList {...listControl} rows={rows} columns={columns} rowActions={m.can.people?row=>[{key:'role',label:t('تغيير دور ','Change role for ')+personName(row.person,isAr),text:t('تغيير الدور','Change role'),onClick:()=>onAction({kind:'person',person:row.person})},{key:'remove',label:t('إزالة ','Remove ')+personName(row.person,isAr),text:t('إزالة','Remove'),onClick:()=>onAction({kind:'remove',person:row.person})}]:undefined}/>;
}
