/** Project standard components, with property-specific words and no business calculations. */
import {useId,useLayoutEffect,useRef,type ReactNode} from 'react';
import {useStandardLanguage} from '@/components/ui/standard/language';
import {formatDate,formatFull} from '@/components/ui/standard/dates';
import {useT} from './parts';
import {joinBoard} from './pmBoardPack';
import {PageTop,usesPageRow,type PageRowParts} from '@/components/ui/standard/PageTop';
import {Button} from '@/components/ui/standard/Button';
import {RefreshCw} from 'lucide-react';
import '@/components/ui/standard/tokens.css';
import './standardPm.css';
export function usePmText(){const language=useStandardLanguage(),t=useT();return {language,isAr:language==='ar',t};}
/**
 * A Property management page's title row (L1.1, L1.2): the title and its line, with Refresh beside the page's one main
 * button instead of alone on a line under the title. On a phone the title row shows only the title (F2), so Refresh sits
 * under it and the main button stays where the page puts it.
 *
 * P13.S1 (owner approved 7 Dec 2026): a page that passes any part of the one-row header (help, kind, tags, views,
 * primary, secondaryButton, menu) gets PageTop's one row instead, with Refresh as its quiet icon and, on a phone, the
 * main button and «إجراءات أخرى» in the fixed bottom bar. A page that passes none of them is drawn as before. `action`
 * is the old row's main-button slot and never mixes with those parts (TypeScript refuses it): a P13 page passes
 * `primary`, `secondaryButton` and `menu`, or splitPageActions(its action list), and draws no bottom bar of its own.
 */
type PmRowParts=Omit<PageRowParts,'refresh'>;
export type PmTopProps={phone:boolean;title:ReactNode;count?:number;subtitle?:ReactNode;refresh:{busy?:boolean;onClick:()=>void}}&(({action?:ReactNode}&{[Part in keyof PmRowParts]?:undefined})|({action?:undefined}&PmRowParts));
export function PmTop({phone,title,count,subtitle,action,refresh,...row}:PmTopProps){const {t}=usePmText();if(usesPageRow(row))return <PageTop phone={phone} title={title} count={count} subtitle={subtitle} refresh={refresh} {...row}/>;const button=<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={refresh.busy} onClick={refresh.onClick}>{t('تحديث','Refresh')}</Button>;return <><PageTop phone={phone} title={title} count={count} subtitle={subtitle} action={<div className="pm-standard__top-tools">{button}{!phone&&action}</div>}/>{phone&&<div className="pm-standard__top-tools">{button}</div>}</>;}
/**
 * A card's width on a record board (`pm-standard pm-standard--board`, owner request 6 Dec 2026: compact cards, several in
 * one row, side cards beside the main ones). From 900 px of board width: small 4 of 12 columns, medium 6, wide 8, full 12;
 * from 700 px medium takes half a row and the others the whole row; below that every card takes the whole row. Without a size, or outside a
 * board, a card takes the whole row as before.
 */
export type PmCardSize='small'|'medium'|'wide'|'full';
/** On a board the cards pack with no holes under the short ones (owner, 8 Dec 2026; pmBoardPack.ts). */
export function PmCard({title,actions,size,tall,children}:{title:string;actions?:ReactNode;size?:PmCardSize;/** Spans two rows on a wide board, so small side cards stack beside it; a packed board stacks them by height anyway. */tall?:boolean;children:ReactNode}){const id=useId();const ref=useRef<HTMLElement>(null);useLayoutEffect(()=>joinBoard(ref.current),[]);return <section ref={ref} className="pm-standard__card" data-pm-size={size} data-pm-tall={tall?'':undefined} aria-labelledby={id}><div className="pm-standard__head"><h2 id={id}>{title}</h2>{actions}</div>{children}</section>;}
export function pmDay(day:unknown,language:'ar'|'en'){if(!day)return '—';const value=String(day).slice(0,10);try{return formatDate(value,new Date(),language);}catch{return value;}}
export function pmMoment(value:unknown,language:'ar'|'en'){if(!value)return '—';const date=new Date(String(value));return Number.isNaN(date.getTime())?'—':formatFull(date,new Date(),language);}
