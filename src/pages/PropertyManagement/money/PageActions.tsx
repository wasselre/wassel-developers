/**
 * A page's constant action row (owner rule, 6 Dec: tabs and chips only choose the list; page actions stay the same on
 * every section, limited only by permission). On a computer every action shows in the top row, the first as the main
 * one. On a phone the first is the main button in the bottom bar and the rest open from "More" in a sheet, so no action
 * is hidden.
 */
import {useState} from 'react';
import {MoreHorizontal} from 'lucide-react';
import {Button} from '@/components/ui/standard/Button';
import {Overlay} from '@/components/ui/standard/Overlay';
import {usePmText} from '../standardPm';
import './money.css';

/** disabledReason: the action stays on screen, grey, with why (P1.5). */
export interface PageAction {key:string;label:string;onClick:()=>void;disabledReason?:string}

/** The top-row part: every action on a computer, nothing on a phone (the bottom bar holds them there). */
export function PageActionsTop({actions,phone}:{actions:PageAction[];phone:boolean}){
 if(phone||actions.length===0)return null;
 return <span className="pm-money__page-actions">{actions.map((action,index)=><Button key={action.key} tone={index===0?'main':'secondary'} disabledReason={action.disabledReason} onClick={action.onClick}>{action.label}</Button>)}</span>;
}

/** The phone bottom bar: the first action, and "More" for the rest. */
export function PageActionsPhone({actions,phone}:{actions:PageAction[];phone:boolean}){
 const {t}=usePmText(),[open,setOpen]=useState(false);
 const [first,...rest]=actions;
 if(!phone||!first)return null;
 return <><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action pm-money__phone-actions">
  <Button tone="main" disabledReason={first.disabledReason} onClick={first.onClick}>{first.label}</Button>
  {rest.length>0&&<Button tone="secondary" icon={<MoreHorizontal aria-hidden="true"/>} aria-haspopup="dialog" onClick={()=>setOpen(true)}>{t('إجراءات أخرى','More actions')}</Button>}
 </div></div>
 {rest.length>0&&<Overlay open={open} onClose={()=>setOpen(false)} title={t('إجراءات أخرى','Other actions')}><div className="pm-money__sheet-actions">{rest.map(action=><Button key={action.key} tone="secondary" disabledReason={action.disabledReason} onClick={()=>{setOpen(false);action.onClick();}}>{action.label}</Button>)}</div></Overlay>}
 </>;
}
