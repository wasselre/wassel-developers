import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {partyReadLost,readPeopleWindow} from './peopleReadDesign';
/** Property people: source-scoped readers, original commands and private current-page forms. */
import {useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {ROLES,HISTORY_ACTIONS,word} from '@/lib/propertyManagement/labels';
import {partyName} from '@/lib/parties/api';
import {useHas} from '@/lib/access/useAccess';
import {PmContractorWork} from './repairs/PmContractorWork';
import {Button} from '@/components/ui/standard/Button';
import {DataList,type DataSort} from '@/components/ui/standard/DataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {HelpButton} from '@/components/ui/standard/HelpButton';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {ViewSwitch,viewSwitchTabId} from '@/components/ui/standard/ViewSwitch';
import type {ActionsMenuItem} from '@/components/ui/standard/ActionsMenu';
import './lease/people.css';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TaskPage,captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {usePmLoad,useAct} from './parts';
import {pmAuthoritySnapshot,pmFailure,pmPendingDraftKeys} from './designScope';
import {PmCard,pmDay,pmMoment,PmTop,usePmText} from './standardPm';
import {PartyEditor} from './PartyEditor';
import {PartyCommand,type PartyCommandKind} from './PartyCommand';
import {EJAR_DETAILS_INTRO,EjarDetailsTask} from './EjarDetailsTask';
import {RecordPapers} from './EjarDetailsPapers';
import {useCanAccessPage} from '@/hooks/usePermission';
import {TenantPage} from './lease/TenantPage';
import {OwnerPage} from './lease/OwnerPage';
import {useReturnClose} from './lease/returnTo';
function identityType(value:unknown,t:(ar:string,en:string)=>string){return value==='national_id'?t('هوية وطنية','National ID'):value==='iqama'?t('إقامة','Iqama'):value==='passport'?t('جواز سفر','Passport'):value==='commercial_registration'?t('سجل تجاري','Commercial registration'):value==='other'?t('أخرى','Other'):'—';}
function usePosition(open:boolean){const position=useRef<TaskPageReturn|null>(null);useEffect(()=>{if(open||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[open]);return ()=>{position.current=captureTaskPageReturn();};}
function ReadState({read,children}:{read:Pick<ReturnType<typeof usePmLoad<unknown>>,'data'|'error'|'retry'>;children:ReactNode}){const {t}=usePmText();return <>{read.data&&read.error&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} onRetry={read.retry}/>}<ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية قراءة أشخاص الأملاك.','Property people access is required.')}} failed={{message:read.error,onRetry:read.retry}}>{children}</ScreenState></>;}
export default function PeoplePage(){
 const api=useContext(PmApiContext),{t,isAr}=usePmText(),phone=useNarrowScreen(),state=useListState('pm-people',{view:'all',extras:['record','role']}),role=state.view==='all'?'':state.view,key=JSON.stringify([state.search,role]),read=usePmLoad(client=>{const authority=pmAuthoritySnapshot();return readPeopleWindow(client,{q:state.search,role},state.limit||50,()=>pmAuthoritySnapshot()===authority);},[key]),[pages,setPages]=useState<{source:typeof read.data;rows:Row[];ended:boolean}>({source:null,rows:[],ended:false}),load=useAct(),[adding,setAdding]=useState(false),[retired,setRetired]=useState(false),capture=usePosition(adding||!!state.extras.record),pending=pmPendingDraftKeys('receipt:party-editor:create').length>0,latest=useRef({key,source:read.data});latest.current={key,source:read.data};
 const rows=[...new Map([...(read.data?.parties??[]),...(pages.source===read.data?pages.rows:[])].map(row=>[row.id,{...row,id:String(row.id)}])).values()],canManage=!retired&&!!read.data?.can.manage,startAdding=()=>{capture();setAdding(true);};
 const retryRoot=async()=>{await read.retry();setRetired(false);},readView=retired?{data:null,error:t('لم يعد سجل الأشخاص متاحاً. أعد المحاولة لقراءته.','The people list is no longer available. Try reading it again.'),retry:retryRoot}:read,retire=()=>{setRetired(true);setAdding(false);void retryRoot().catch(()=>undefined);};
 const next=()=>load.act(async()=>{const source=read.data,start=key;let value:Awaited<ReturnType<typeof api.parties>>;try{value=await api.parties({q:state.search,role},rows.length);}catch(reason){if(load.isCurrent()&&latest.current.key===start&&latest.current.source===source&&partyReadLost(reason))retire();throw new UserFacingError(pmFailure(reason,isAr,true));}if(load.isCurrent()&&latest.current.key===start&&latest.current.source===source)setPages(old=>({source,rows:[...(old.source===source?old.rows:[]),...value.parties],ended:!value.parties.length}));});
 const closeRecord=useReturnClose(()=>{state.setExtra('role','');state.setExtra('record','');});
 if(adding)return <PartyEditor onUnavailable={retire} allowed={()=>!!read.data?.can.manage||pending} onClose={()=>setAdding(false)} onSaved={id=>{setAdding(false);state.setExtra('record',id);void read.reload();}}/>;
 if(state.extras.record)return <PersonRecord key={state.extras.record} id={state.extras.record} role={state.extras.role??''} onRole={next=>state.setExtra('role',next==='person'?'':next)} onUnavailable={retire} onClose={closeRecord} onChanged={()=>{void read.reload();}}/>;
 return <section className="pm-standard pm-people-list"><PmTop phone={phone} title={t('الأشخاص','People')} help={{topic:t('الأشخاص','People'),content:<p>{t('سجل واحد لكل شخص، بأدواره في الأملاك والمبيعات.','One record per person, with their Property and Sales roles.')}</p>}} primary={canManage?{label:t('شخص','Person'),onClick:startAdding}:undefined} refresh={{busy:read.loading,onClick:()=>{void readView.retry().catch(()=>undefined);}}}/>
 {/* P13.S5.6: the role is one filter in the one row with the search and the count. The read has no count per role, so
     the roles carry none (P13.S3.5); the count is the current read's total. */}
 <ListControls views={[{key:'all',label:t('الكل','All')},...Object.keys(ROLES).map(value=>({key:value,label:word(ROLES,value,isAr)}))]} defaultView="all" activeView={state.view} onViewChange={state.setView} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={retired?0:read.data?.total??0} totalShownElsewhere onClearFilters={()=>{state.setSearch('');state.setView('all');}} searchLabel={t('بحث بالاسم أو الجوال','Search by name or phone')}/>
 <ReadState read={readView}>{pending&&<div className="pm-people__line"><Button tone="secondary" onClick={()=>{capture();setAdding(true);}}>{t('التحقق من حفظ الشخص السابق','Check the earlier person save')}</Button></div>}
 <DataList<Row & {id:string}> rows={rows} total={read.data?.total} filtered={!!state.search.trim()} limit={state.limit||50} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={key} onOpen={row=>{capture();state.setExtra('record',row.id);}} empty={{text:t('لا يوجد أشخاص في هذا العرض.','There are no people in this view.')}} columns={[{key:'name',label:t('الشخص','Person'),kind:'text',primary:true,phone:'title'},{key:'phone',label:t('الجوال أو الهاتف','Mobile or telephone'),kind:'text',phone:'fact',render:row=><bdi>{String(row.phone??'—')}</bdi>},{key:'email',label:t('البريد','Email'),kind:'text',phone:'fact',render:row=>row.email?<span className="pm-people__cut" title={String(row.email)}><bdi>{String(row.email)}</bdi></span>:'—'},{key:'roles',label:t('الأدوار','Roles'),kind:'text',phone:'fact',value:row=>(row.roles as string[]??[]).map(role=>word(ROLES,role,isAr)).join(isAr?'، ':', '),render:row=><span className="pm-people__one-line">{(row.roles as string[]??[]).map(role=>word(ROLES,role,isAr)).join(isAr?'، ':', ')}</span>},{key:'has_portal',label:t('البوابة','Portal'),kind:'status',phone:'chip',value:row=>({label:row.has_portal?t('مرتبطة','Linked'):t('غير مرتبطة','Not linked'),tone:row.has_portal?'success':'quiet'})}]}/>
 {read.data&&rows.length<read.data.total&&!(pages.source===read.data&&pages.ended)&&<div className="pm-people__line"><p className="pm-standard__note">{t('المحمّل','Loaded')}: <bdi>{rows.length}</bdi> {t('من','of')} <bdi>{read.data.total}</bdi>. {t('تُحمّل القراءة حتى 200 شخص في كل مرة.','Each read loads up to 200 people.')}</p><Button tone="secondary" busy={load.busy} onClick={()=>{void next();}}>{t('تحميل الأشخاص التالين','Load the next people')}</Button></div>}
 {load.error&&<RevealedFailureBanner placement="in-place" message={load.error} attempt={load.attempt} onRetry={async()=>{if(!await next())throw new Error('');}}/>}</ReadState>
 </section>;
}
/** One person record. Change 6: with the tenant and owner pages as tabs beside the person's details (URL `pm-people-x-role`); a contractor tab is added to the same list. */
function PersonRecord({id,role,onRole,onClose,onChanged,onUnavailable}:{onUnavailable:()=>void;id:string;role:string;onRole:(role:string)=>void;onClose:()=>void;onChanged:()=>void}){
 const [retired,setRetired]=useState(false),readFailure=useRef<unknown>(null),canTenant=useCanAccessPage('pm_tenant_page'),canOwner=useCanAccessPage('pm_owner_page'),canContractor=useHas('property','pm.contractors.view');
 const {t,isAr,language}=usePmText(),read=usePmLoad(async api=>{try{const value=await api.party(id);readFailure.current=null;return value;}catch(reason){readFailure.current=reason;throw reason;}},[id]),canHistory=useHas('property','pm.history.view'),history=usePmLoad(api=>canHistory?api.history('party',id):Promise.resolve([]),[id,canHistory]),[mode,setMode]=useState<'edit'|'ejar'|PartyCommandKind|null>(null),capture=usePosition(!!mode),[lists,setLists]=useState<Record<string,{limit:number;sort?:DataSort}>>({}),list=(key:string)=>({limit:lists[key]?.limit??50,sort:lists[key]?.sort,onLimitChange:(limit:number)=>setLists(old=>({...old,[key]:{...old[key],limit}})),onSortChange:(sort:DataSort)=>setLists(old=>({...old,[key]:{limit:old[key]?.limit??50,sort}}))}),p=retired?null:read.data,can=p?.can as Row|undefined,pendingEdit=pmPendingDraftKeys('receipt:party-editor:'+id).length>0,pendingActions=pmPendingDraftKeys('receipt:party-command:'+id+':').map(key=>key.slice(('receipt:party-command:'+id+':').length) as PartyCommandKind);
 const retire=()=>{setRetired(true);setMode(null);onUnavailable();},readView=retired?{data:null,error:t('لم يعد هذا الشخص متاحاً. أعد المحاولة لقراءته.','This person is no longer available. Try reading it again.'),retry:async()=>{await read.retry();setRetired(false);}}:read;
 useEffect(()=>{if(!retired&&read.error&&!read.data&&partyReadLost(readFailure.current))retire();},[retired,read.error,read.data]);
 const pendingLabel=(kind:PartyCommandKind)=>t('التحقق من الإجراء السابق','Check the earlier action')+': '+(kind==='client'?t('ربط بعميل في المبيعات','Link a Sales client'):kind==='shared'?t('ربط بقائمة الموردين المشتركة','Link the shared supplier'):kind==='portal'?t('ربط بحساب بوابة','Link a portal sign-in'):kind==='unportal'?t('إيقاف البوابة','End the portal sign-in'):t('أرشفة الشخص','Archive person'));
 const changed=()=>{setMode(null);void read.reload();void history.reload();onChanged();},open=(kind:'edit'|'ejar'|PartyCommandKind)=>{capture();setMode(kind);};
 // The person's Ejar details take the page while open; a save reads the person again (their history shows it).
 if(mode==='ejar'&&p)return <EjarDetailsTask entity="party" id={id} name={String(p.name??'')} organisation={p.kind==='organisation'?true:p.kind==='person'?false:undefined} onClose={()=>setMode(null)} onSaved={()=>{void read.reload();void history.reload();}}/>;
 if(mode==='edit'&&p)return <PartyEditor party={p} onUnavailable={retire} onReadCurrent={read.setData} allowed={()=>!!can?.manage||pendingEdit} onClose={()=>setMode(null)} onSaved={changed}/>;
 // P13.K1 (owner approved 7 Dec 2026): the record's header row holds the name, its kind, its roles, «تعديل» and the one
 // «إجراءات أخرى» menu; the person's own pages are a compact switch at the top of the body (TaskPage's header has no
 // slot for it); then two columns from 1200 px: the details and lists, and the side cards.
 const roles=(p?.roles as string[]??[]),
  views=p?[{key:'person',label:t('الشخص','Person')},...(canTenant&&(roles.includes('tenant')||role==='tenant')?[{key:'tenant',label:t('كمستأجر','As tenant')}]:[]),...(canOwner&&(roles.includes('owner')||role==='owner')?[{key:'owner',label:t('كمالك','As owner')}]:[]),...(canContractor&&(p.is_contractor||role==='contractor')?[{key:'contractor',label:t('كمقاول','As contractor')}]:[])]:[],
  selected=views.some(view=>view.key===role)?role:'person',switchId='pm-person-pages-'+id,panelId=switchId+'-panel',
  menu:ActionsMenuItem[]=p&&can?.manage?[
   {key:'client',label:p.client?t('تغيير ربط المبيعات','Change the Sales link'):t('ربط بعميل في المبيعات','Link a Sales client'),onClick:()=>open('client')},
   {key:'portal',label:p.has_portal?t('إيقاف البوابة','End the portal sign-in'):t('ربط بحساب بوابة','Link a portal sign-in'),onClick:()=>open(p.has_portal?'unportal':'portal')},
   {key:'archive',label:t('أرشفة','Archive'),onClick:()=>open('archive')}]:[],
  refresh=()=>{void read.reload();void history.reload();},
  ownership=(p?.ownership as Row[]??[]).map(row=>({...row,id:String(row.id)})),
  historyRows=(history.data??[]).map(row=>({...row,id:String(row.id)}));
 const details=p&&<div className="pm-people__record"><div className="pm-people__top pm-people__top--two">
  <div className="pm-people__main">
   <PmCard title={t('بيانات الشخص','Person details')} actions={<Button tone="quiet" busy={read.loading} onClick={refresh}>{t('تحديث','Refresh')}</Button>}><dl className="pm-standard__grid pm-people__facts">{[
   [t('الاسم بالعربية','Name in Arabic'),p.name_ar],[t('الاسم بالإنجليزية','Name in English'),p.name_en],[t('الجوال أو الهاتف','Mobile or telephone'),p.phone],[t('البريد','Email'),p.email],[t('المهنة','Trade'),p.trade],[t('نوع الهوية','Identity type'),identityType(p.id_type,t)],[t('رقم الهوية','Identity number'),p.id_number],[t('عميل المبيعات','Sales client'),(p.client as Row)?.name],[t('البوابة','Portal'),p.has_portal?t('مرتبطة','Linked'):t('غير مرتبطة','Not linked')],[t('الأدوار','Roles'),roles.map(role=>word(ROLES,role,isAr)).join(isAr?'، ':', ')]
   ].map(([label,value])=><div key={String(label)}><dt>{String(label)}</dt><dd><bdi>{String(value??'—')}</bdi></dd></div>)}</dl>{!!p.notes&&<p className="pm-standard__text">{String(p.notes)}</p>}</PmCard>
  </div>
  <div className="pm-people__side">
   {!!p.is_contractor&&<PmCard title={t('قائمة الموردين المشتركة','Shared supplier list')} actions={p.can_link_shared?<Button tone="secondary" onClick={()=>open('shared')}>{p.shared_party?t('تغيير الربط','Change link'):t('ربط','Link')}</Button>:undefined}><p>{p.shared_party?partyName(p.shared_party as Parameters<typeof partyName>[0],isAr):t('غير مربوط','Not linked')}</p>{!!(p.shared_party as Row)?.cr_number&&<p>{t('السجل التجاري','CR')}: <bdi>{String((p.shared_party as Row).cr_number)}</bdi></p>}{!p.shared_party&&!p.can_link_shared&&<p className="pm-standard__note">{t('يربطه من يدير أشخاص الأملاك ويرى قائمة الموردين المشتركة؛ تُحال تكلفة إصلاح تدفعه الشركة إلى المالية بعد ربطه.','Someone who manages Property people and can read the shared supplier list links it. A company-paid repair’s cost can go to Finance once linked.')}</p>}</PmCard>}
   <PmCard title={t('بيانات إيجار','Ejar details')} actions={<HelpButton topic={t('بيانات إيجار','Ejar details')}><p>{t(...EJAR_DETAILS_INTRO.party)}</p></HelpButton>}><Button tone="secondary" onClick={()=>open('ejar')}>{t('بيانات إيجار للشخص','The person’s Ejar details')}</Button></PmCard>
   <PmCard title={t('الأوراق','Papers')}><RecordPapers entity="party" id={id}/></PmCard>
  </div>
 </div>
 <div className="pm-people__wide">
   {ownership.length?<PmCard title={t('الملكية','Ownership')}><DataList<Row & {id:string}> {...list('ownership')} rows={ownership} columns={[{key:'unit',label:t('الوحدة','Unit'),kind:'text',primary:true,phone:'title'},{key:'share',label:t('الحصة ٪','Share %'),kind:'number',phone:'number'},{key:'since',label:t('من','Since'),kind:'date',phone:'fact'},{key:'until',label:t('حتى','Until'),kind:'date',phone:'fact',render:row=>row.until?pmDay(row.until,language):t('مستمرة','Ongoing')}]}/></PmCard>:<EmptyLine message={t('الملكية: لا يملك وحدات.','Ownership: owns no units.')}/>}
   {canHistory&&<PmCard title={t('سجل التغييرات','Change history')} actions={<HelpButton topic={t('سجل التغييرات','Change history')}><p>{t('تُظهر القراءة آخر 100 تغيير متاح.','This read shows up to the latest 100 changes.')}</p></HelpButton>}><ReadState read={history}>{historyRows.length?<DataList<Row & {id:string}> {...list('history')} rows={historyRows} columns={[{key:'at',label:t('الوقت','Time'),kind:'date',primary:true,phone:'title',render:row=>pmMoment(row.at,language)},{key:'action',label:t('التغيير','Change'),kind:'text',phone:'fact',value:row=>word(HISTORY_ACTIONS,String(row.action),isAr)},{key:'actor',label:t('بواسطة','By'),kind:'text',phone:'fact',value:row=>(row.actor as Row)?.name??'—'},{key:'reason',label:t('السبب','Reason'),kind:'text',phone:'fact'}]}/>:<EmptyLine message={t('لا توجد تغييرات بعد.','No changes yet.')}/>}</ReadState></PmCard>}
 </div></div>;
 return <TaskPage title={p?String(p.name):t('الشخص','Person')} kind={p?t('شخص','Person'):undefined} tags={roles.slice(0,3).map(key=>({key,label:word(ROLES,key,isAr)}))} menu={menu} onClose={onClose} primary={can?.manage&&!mode?{label:t('تعديل','Edit'),onClick:()=>open('edit')}:undefined}><div className="pm-standard pm-people">{mode&&mode!=='edit'&&mode!=='ejar'&&p&&<PartyCommand kind={mode} party={p} onUnavailable={retire} onReadCurrent={read.setData} onClose={()=>setMode(null)} onSaved={changed}/>}<ReadState read={readView}>{p&&<>
 {(views.length>1||pendingEdit||pendingActions.length>0)&&<div className="pm-people__bar">{views.length>1&&<ViewSwitch label={t('صفحات الشخص','Person pages')} items={views} value={selected} onChange={onRole} id={switchId} panelId={panelId}/>}{pendingEdit&&<Button tone="secondary" onClick={()=>open('edit')}>{t('التحقق من الحفظ السابق','Check the earlier save')}</Button>}{pendingActions.map(kind=><Button key={kind} tone="secondary" onClick={()=>open(kind)}>{pendingLabel(kind)}</Button>)}</div>}
 <div className="pm-people__panel" {...(views.length>1?{role:'tabpanel',id:panelId,'aria-labelledby':viewSwitchTabId(switchId,selected)}:{})}>{selected==='tenant'?<TenantPage party={id}/>:selected==='owner'?<OwnerPage party={id}/>:selected==='contractor'?<PmContractorWork partyId={id}/>:details}</div>
 </>}</ReadState></div></TaskPage>;
}
