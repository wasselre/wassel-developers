/** Small layout pieces for People, Papers, Ejar, Settings and the portal (owner feedback 6 Dec 2026). */
import {useId,type ReactNode} from 'react';
import './PmPeopleScreens.css';
/** A titled section card with an icon tile, as on the contract request form. */
export function PpSection({id,icon,title,line,actions,children}:{id?:string;icon:ReactNode;title:string;line?:ReactNode;actions?:ReactNode;children:ReactNode}){const own=useId(),head=(id??own)+'-title';return <section className="pp-section" id={id} aria-labelledby={head}><div className="pp-section__head"><span className="pp-section__icon" aria-hidden="true">{icon}</span><div className="pp-section__words"><h2 id={head}>{title}</h2>{line&&<p>{line}</p>}</div>{actions&&<div className="pp-section__actions">{actions}</div>}</div>{children}</section>;}
/** A cell of the 12-column grid. */
export function PpCell({span,tick,id,children}:{span?:3|4|6|8|12;tick?:boolean;id?:string;children:ReactNode}){return <div className={'pp-cell'+(tick?' pp-cell--tick':'')} data-span={span} id={id} data-field-holder={id?'':undefined}>{children}</div>;}
/** Counter tiles: a number and what it means (L3.1). */
export function PpCounters({items,spaced}:{items:{key:string;icon:ReactNode;label:string;value:ReactNode}[];spaced?:boolean}){return <div className={"pp-counters"+(spaced?" pp-counters--spaced":"")}>{items.map(item=><div key={item.key}><span className="pp-counters__icon" aria-hidden="true">{item.icon}</span><dl className="pp-counters__words"><dt>{item.label}</dt><dd>{item.value}</dd></dl></div>)}</div>;}
