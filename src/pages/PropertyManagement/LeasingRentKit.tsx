/**
 * The Leasing and Rent screens' record pieces (owner feedback 6 Dec 2026: the whole workspace takes the contract request
 * record's look). A header with who/what and stat tiles, the next step card, progress with who and when, compact fact
 * grids, the change history as a timeline, and counters over lists. Display only: no read, save or permission lives here.
 */
import {useId,useState,type ReactNode} from 'react';
import {RefreshCw} from 'lucide-react';
import type {Row} from '@/lib/propertyManagement/api';
import {HISTORY_ACTIONS,word} from '@/lib/propertyManagement/labels';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip,type StatusTone} from '@/components/ui/standard/Chips';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {ScreenState} from '@/components/ui/standard/States';
import {icons} from '@/components/ui/standard/icons';
import {pmMoment,usePmText} from './standardPm';
import './LeasingRent.css';

export type LrFact=[label:string,value:ReactNode];

/** Who or what the record is, where it stands, and its key numbers (L2.1). */
export function LrHead({title,chip,meta,stats,refresh}:{title:ReactNode;chip?:{tone:StatusTone;label:string};meta?:ReactNode;stats?:LrFact[];refresh?:{busy?:boolean;onClick:()=>void}}){
 const {t}=usePmText();
 return <header className="lr-head">
  <div className="lr-head__who"><p className="lr-head__title">{title}</p>
   <div className="pm-standard__identity">{chip&&<StatusChip tone={chip.tone}>{chip.label}</StatusChip>}{meta}{refresh&&<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={refresh.busy} onClick={refresh.onClick}>{t('تحديث','Refresh')}</Button>}</div></div>
  {!!stats?.length&&<dl className="lr-stats" data-count={Math.min(stats.length,4)}>{stats.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
 </header>;
}

/** A main column and a side column; one column below 1200 px. */
export function LrBody({main,side,sideFirst}:{main:ReactNode;side?:ReactNode;sideFirst?:boolean}){
 return <div className={'lr-body'+(side?'':' lr-body--single')+(sideFirst?' lr-body--side-first':'')}><div className="lr-main">{main}</div>{side&&<aside className="lr-side">{side}</aside>}</div>;
}

/** The next step right after the top (L2.2): what to do, why, then the actions. */
export function LrNext({title,why,children}:{title?:ReactNode;why?:ReactNode;children?:ReactNode}){
 const {t}=usePmText(),id=useId();
 return <section className="pm-standard__card pm-standard__card--next" aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{t('الخطوة التالية','Next step')}</h2></div>
  {title&&<p className="pm-standard__next-title">{title}</p>}{why&&<p className="pm-standard__next-why">{why}</p>}{children}</section>;
}

export type LrStep={key:string;title:string;line:ReactNode;state:'done'|'current'|'todo'|'stopped'};
/** Where the record stands, step by step, with who and when (after 21st.dev «Steps», as on the contract request). */
export function LrSteps({title,steps}:{title:string;steps:LrStep[]}){
 const id=useId();
 return <section className="pm-standard__card" aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{title}</h2></div>
  <ol className="lr-steps">{steps.map((step,index)=><li key={step.key} className={'lr-step lr-step--'+step.state} aria-current={step.state==='current'?'step':undefined}>
   <span className="lr-step__mark" aria-hidden="true">{step.state==='done'?<icons.check/>:step.state==='stopped'?<icons.close/>:index+1}</span>
   <div className="lr-step__words"><p className="lr-step__title">{step.title}</p><p className="lr-step__line">{step.line}</p></div></li>)}</ol>
 </section>;
}

/** A compact grid of facts, three or four to a row on a computer. */
export function LrFacts({facts,wide}:{facts:LrFact[];wide?:boolean}){
 return <dl className={'lr-facts'+(wide?' lr-facts--wide':'')}>{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

/** Counters over a list (L1.1, L3.1): each a number and what it means. */
export function LrCounts({items,label}:{items:Array<{label:string;value:number;late?:boolean}>;label:string}){
 return <dl className="lr-counts" aria-label={label}>{items.map(item=><div key={item.label} className={item.late&&item.value>0?'lr-counts--late':undefined}><dt>{item.label}</dt><dd><bdi>{item.value.toLocaleString('en-US')}</bdi></dd></div>)}</dl>;
}

const FIRST=8;
/** The change history as a timeline (after «Process Timeline»), newest first; the rest one tap away. */
/** Event names the database builds from a status ('application_' || status …) and the shared word list does not cover yet. */
const LR_HISTORY={...HISTORY_ACTIONS,
 enquiry_contacted:['تم التواصل مع المستفسر','Enquirer contacted'],enquiry_lost:['أُغلق الاستفسار دون تأجير','Enquiry lost'],
 viewing_done:['تمت المعاينة','Viewing done'],viewing_no_show:['لم يحضر للمعاينة','No-show at the viewing'],viewing_cancelled:['أُلغيت المعاينة','Viewing cancelled'],
 application_approved:['اعتُمد الطلب','Application approved'],application_rejected:['رُفض الطلب','Application rejected'],application_withdrawn:['سُحب الطلب','Application withdrawn'],
 lease_ended:['انتهى العقد','Lease ended'],lease_terminated:['أُنهي العقد مبكراً','Lease terminated early'],
 promise_kept:['التُزم بوعد السداد','Promise to pay kept'],promise_broken:['لم يُلتزم بوعد السداد','Promise to pay broken'],promise_cancelled:['أُلغي وعد السداد','Promise to pay cancelled'],
 dispute_resolved:['حُلّ الاعتراض','Dispute resolved'],dispute_withdrawn:['سُحب الاعتراض','Dispute withdrawn']} as Record<string,[string,string]>;

export function LrTimeline({read,title,empty}:{read:{data?:Row[]|null;error?:string;retry:()=>Promise<unknown>|void};title?:string;empty?:string}){
 const {t,isAr,language}=usePmText(),id=useId(),[all,setAll]=useState(false),events=read.data??[],shown=all?events:events.slice(0,FIRST);
 return <section className="pm-standard__card" aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{title??t('سجل التغييرات','Change history')}</h2></div>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={()=>{void read.retry();}}/>}
  <ScreenState status={!read.data?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error??'',onRetry:()=>{void read.retry();}}}>
   {events.length?<><ol className="lr-timeline">{shown.map((event,index)=><li key={String(event.id??index)}><span className="lr-timeline__dot" aria-hidden="true"/><div className="lr-timeline__words"><p className="lr-timeline__what">{word(LR_HISTORY,String(event.action),isAr)}</p><p className="lr-timeline__meta">{pmMoment(event.at,language)}{(event.actor as Row|null)?.name?' · '+String((event.actor as Row).name):''}</p>{!!event.reason&&<p className="pm-standard__text">{String(event.reason)}</p>}</div></li>)}</ol>
    {events.length>FIRST&&<Button tone="quiet" onClick={()=>setAll(value=>!value)}>{all?t('عرض أقل','Show fewer'):t('عرض كل التغييرات','Show every change')+' ('+events.length+')'}</Button>}</>
   :<p className="pm-standard__note">{empty??t('لا توجد تغييرات في هذه القراءة (حتى 100).','There are no changes in this read (up to 100).')}</p>}
  </ScreenState>
 </section>;
}

/** Who and when on one line: «Sunday 1 November · SYNTHETIC colleague». */
export function lrWhoWhen(at:unknown,who:unknown,language:'ar'|'en'){
 const name=typeof who==='object'&&who?String((who as Row).name??''):typeof who==='string'?'':'';
 return at?pmMoment(at,language)+(name?' · '+name:''):name||'—';
}
