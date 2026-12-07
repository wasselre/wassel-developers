/**
 * P13 parts for Property management's own places (owner UI rule 16, docs/design-standard.md): Settings (P13.K5) and the
 * agreement record (P13.K1). They draw the same card and header as `PmCard` and `PmTop`; what differs is where the
 * explanation sits, behind an ⓘ beside the title (P13.S7.1), and the refresh, a quiet icon in the header row
 * (P13.S1.2). Today keeps its own header, which also carries its views and the time of the read.
 */
import {useId,type ReactNode} from 'react';
import {RefreshCw} from 'lucide-react';
import {IconButton} from '@/components/ui/standard/Button';
import {HelpButton} from '@/components/ui/standard/HelpButton';
import {PageTop} from '@/components/ui/standard/PageTop';
import {usePmText,type PmCardSize} from './standardPm';
import './placesLayout.css';

export function PlaceRefresh({busy,onClick}:{busy?:boolean;onClick:()=>void}){
 const {t}=usePmText();
 return <IconButton label={t('تحديث','Refresh')} icon={<RefreshCw aria-hidden="true"/>} disabled={busy} aria-busy={busy||undefined} onClick={onClick}/>;
}

/** One header row: the title with its ⓘ, then the page's main button and the refresh icon; on a phone the refresh sits beside the title. */
export function PlaceTop({phone,title,help,refresh,action}:{phone:boolean;title:string;help?:ReactNode;refresh?:{busy?:boolean;onClick:()=>void};action?:ReactNode}){
 const button=refresh?<PlaceRefresh busy={refresh.busy} onClick={refresh.onClick}/>:null;
 const heading=<span className="pm-places__title">{title}{help?<HelpButton topic={title}>{help}</HelpButton>:null}{phone?button:null}</span>;
 const tools=phone?action:action||button?<div className="pm-standard__top-tools">{action}{button}</div>:undefined;
 return <PageTop phone={phone} title={heading} action={tools}/>;
}

/** `PmCard` with its explanation behind an ⓘ beside the title instead of a sentence under it. */
export function PlaceCard({title,help,actions,size,id,className,children}:{title:string;help?:ReactNode;actions?:ReactNode;size?:PmCardSize;id?:string;className?:string;children:ReactNode}){
 const heading=useId();
 return <section id={id} className={'pm-standard__card'+(className?' '+className:'')} data-pm-size={size} aria-labelledby={heading}>
  <div className="pm-standard__head"><span className="pm-places__title"><h2 id={heading}>{title}</h2>{help?<HelpButton topic={title}>{help}</HelpButton>:null}</span>{actions}</div>
  {children}
 </section>;
}

/**
 * A two-column block of cards (P13.K5): each column a stack, so a short card never leaves a hole beside a tall one.
 * A phone reads the first column, then the second, which keeps the cards in their order. A column with no card takes
 * no space, and the other then takes the whole width.
 */
export function PlaceColumns({first,second}:{first:ReactNode[];second:ReactNode[]}){
 const a=first.filter(Boolean),b=second.filter(Boolean);
 if(!a.length&&!b.length)return null;
 return <div className="pm-settings__cols">{a.length?<div className="pm-settings__col">{a}</div>:null}{b.length?<div className="pm-settings__col">{b}</div>:null}</div>;
}
