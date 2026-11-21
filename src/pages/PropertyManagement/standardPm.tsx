/** Project standard components, with property-specific words and no business calculations. */
import {useId,type ReactNode} from 'react';
import {useStandardLanguage} from '@/components/ui/standard/language';
import {formatDate,formatFull} from '@/components/ui/standard/dates';
import {useT} from './parts';
import '@/components/ui/standard/tokens.css';
import './standardPm.css';
export function usePmText(){const language=useStandardLanguage(),t=useT();return {language,isAr:language==='ar',t};}
export function PmCard({title,actions,children}:{title:string;actions?:ReactNode;children:ReactNode}){const id=useId();return <section className="pm-standard__card" aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{title}</h2>{actions}</div>{children}</section>;}
export function pmDay(day:unknown,language:'ar'|'en'){if(!day)return '—';const value=String(day).slice(0,10);try{return formatDate(value,new Date(),language);}catch{return value;}}
export function pmMoment(value:unknown,language:'ar'|'en'){if(!value)return '—';const date=new Date(String(value));return Number.isNaN(date.getTime())?'—':formatFull(date,new Date(),language);}
