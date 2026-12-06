/**
 * A page's constant action row (owner rule, 6 Dec: tabs and chips only choose the list; page actions stay the same on
 * every section, limited only by permission). The first action is the main button (top row on a computer, bottom bar
 * on a phone); the rest open from one "More actions" menu (owner rule 11), so no action is hidden.
 */
import {useState} from 'react';
import {MoreHorizontal} from 'lucide-react';
import {Button} from '@/components/ui/standard/Button';
import {Overlay} from '@/components/ui/standard/Overlay';
import {usePmText} from '../standardPm';
import './money.css';

/** disabledReason: the action stays on screen, grey, with why (P1.5). */
export interface PageAction {key:string;label:string;onClick:()=>void;disabledReason?:string}

/** The other actions in one menu (owner rule 11): a "More actions" button opening a sheet. */
function MoreActions({actions}:{actions:PageAction[]}){
 const {t}=usePmText(),[open,setOpen]=useState(false);
 if(actions.length===0)return null;
 return <><Button tone="secondary" icon={<MoreHorizontal aria-hidden="true"/>} aria-haspopup="dialog" onClick={()=>setOpen(true)}>{t('إجراءات أخرى','More actions')}</Button>
 <Overlay open={open} onClose={()=>setOpen(false)} title={t('إجراءات أخرى','Other actions')}><div className="pm-money__sheet-actions">{actions.map(action=><Button key={action.key} tone="secondary" disabledReason={action.disabledReason} onClick={()=>{setOpen(false);action.onClick();}}>{action.label}</Button>)}</div></Overlay></>;
}

/** The top row on a computer: the first action as the main button and the rest in one menu (rule 11). */
export function PageActionsTop({actions,phone}:{actions:PageAction[];phone:boolean}){
 const [first,...rest]=actions;
 if(phone||!first)return null;
 return <span className="pm-money__page-actions"><Button tone="main" disabledReason={first.disabledReason} onClick={first.onClick}>{first.label}</Button><MoreActions actions={rest}/></span>;
}

/** The phone bottom bar: the first action, and the same menu for the rest. */
export function PageActionsPhone({actions,phone}:{actions:PageAction[];phone:boolean}){
 const [first,...rest]=actions;
 if(!phone||!first)return null;
 return <><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action pm-money__phone-actions">
  <Button tone="main" disabledReason={first.disabledReason} onClick={first.onClick}>{first.label}</Button>
  <MoreActions actions={rest}/>
 </div></div></>;
}
