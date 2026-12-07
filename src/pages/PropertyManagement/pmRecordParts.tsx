/**
 * Presentation pieces shared by the Property finance and Maintenance records (owner feedback 6 Dec 2026): the same
 * look as the contract request record (header with stat tiles, next step, progress with who/when, timeline history).
 * They only lay out values already read; nothing here reads, calculates or saves.
 */
import {useId,type ReactNode} from 'react';
import type {Row} from '@/lib/propertyManagement/api';
import {HISTORY_ACTIONS,word} from '@/lib/propertyManagement/labels';
import {icons} from '@/components/ui/standard/icons';
import {Num} from '@/components/ui/standard/format';
import type {DataColumn,DataRow} from '@/components/ui/standard/DataList';
import {pmMoment,usePmText} from './standardPm';
import './ContractRequestRecord.css';
import './PmFinMaint.css';

export interface PmStep{key:string;title:string;line?:ReactNode;state:'done'|'current'|'todo'|'stopped'}

/** Record header: the name, a line of chips and context, and up to four stat tiles. */
export function PmRecordHead({title,identity,stats}:{title:ReactNode;identity?:ReactNode;stats:Array<[string,ReactNode]>}){
 return <header className="crr-head pmx-head"><div className="crr-head__who"><h2 className="crr-head__owner">{title}</h2>{identity&&<div className="pm-standard__identity">{identity}</div>}</div>
  {stats.length>0&&<dl className="crr-stats pmx-stats">{stats.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}</header>;
}

/** The next-step card (L2.2): what to do and why. The main button itself stays in the page's title row. */
export function PmNextStep({title,why,children}:{title:ReactNode;why?:ReactNode;children?:ReactNode}){
 const id=useId(),{t}=usePmText();
 return <section className="pm-standard__card pm-standard__card--next" aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{t('الخطوة التالية','Next step')}</h2></div>
  <p className="pm-standard__next-title">{title}</p>{why&&<p className="pm-standard__next-why">{why}</p>}{children}</section>;
}

/** Vertical progress after 21st.dev «Steps», drawn with the contract request's classes. */
export function PmProgress({title,steps}:{title:string;steps:PmStep[]}){
 const id=useId();
 return <section className="pm-standard__card" aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{title}</h2></div>
  <ol className="crr-steps">{steps.map((step,index)=><li key={step.key} className={'crr-step crr-step--'+step.state} aria-current={step.state==='current'?'step':undefined}>
   <span className="crr-step__mark" aria-hidden="true">{step.state==='done'?<icons.check/>:step.state==='stopped'?<icons.close/>:index+1}</span>
   <div className="crr-step__words"><p className="crr-step__title">{step.title}</p>{step.line!==undefined&&step.line!==''&&<p className="crr-step__line">{step.line}</p>}</div></li>)}</ol></section>;
}

/** A compact grid of facts (label over value), two to four per row. */
export function PmFacts({facts}:{facts:Array<[string,ReactNode]|false|null|undefined>}){
 const shown=facts.filter(Boolean) as Array<[string,ReactNode]>;
 return shown.length?<dl className="pmx-facts">{shown.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>:null;
}

/** Change history as a timeline after «Process Timeline»: what, when, who, and the reason under it. */
export function PmHistoryTimeline({events,empty}:{events:Row[];empty:string}){
 const {isAr,language}=usePmText();
 return events.length?<ol className="crr-timeline">{events.map((event,index)=><li key={String(event.id??index)}><span className="crr-timeline__dot" aria-hidden="true"/><div><p className="crr-timeline__what">{word(HISTORY_ACTIONS,String(event.action),isAr)}</p><p className="crr-timeline__meta">{pmMoment(event.at,language)}{(event.actor as Row|null)?.name?' · '+String((event.actor as Row).name):''}</p>{!!event.reason&&<p className="pm-standard__text">{String(event.reason)}</p>}</div></li>)}</ol>:<p className="pm-standard__note">{empty}</p>;
}

/** Steps along a fixed order: everything before the current one is done; a stopped record marks where it stopped. */
export function pmStepsAlong(order:Array<Omit<PmStep,'state'>>,reached:number,stopped=false):PmStep[]{
 return order.map((step,index)=>({...step,state:index<reached?'done':index===reached?(stopped?'stopped':'current'):'todo'}));
}

/** The key to the tint on Finance and Maintenance forms; hidden by CSS when a form has no box its save needs. */
export function PmFormKey(){
 const {t}=usePmText();
 return <p className="pmx-key"><span className="pmx-key__swatch" aria-hidden="true"/>{t('المربعات الملوّنة مطلوبة للحفظ، والبيضاء اختيارية.','Tinted boxes are needed to save; white boxes are optional.')}</p>;
}

/**
 * One money format on the Finance and Maintenance screens (owner feedback 7 Dec 2026): «1,234.50 SAR», always two
 * decimals, the amount first and the currency after it, as the rest of PM writes it. Display only.
 */
export function pmSar(value:unknown,isAr:boolean):string{
 const amount=Number(value);
 if(value===null||value===undefined||value===''||!Number.isFinite(amount))return '—';
 return amount.toLocaleString(isAr?'ar-SA-u-nu-latn':'en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+(isAr?'ر.س':'SAR');
}
/** A list's money columns in that same format; sorting and names still use the column's value. */
export function pmSarColumns<T extends DataRow>(columns:Array<DataColumn<T>>,isAr:boolean):Array<DataColumn<T>>{
 return columns.map(column=>column.kind!=='money'||column.render?column:{...column,render:(row:T)=><Num>{pmSar(column.value?column.value(row):row[column.key],isAr)}</Num>});
}
