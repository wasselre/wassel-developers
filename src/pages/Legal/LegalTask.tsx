import type {ReactNode} from 'react';
import {Overlay,type OverlayProps} from '@/components/ui/standard/Overlay';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {StandardForm,type StandardFormHandle} from '@/components/ui/standard/Field';
import {useT} from './parts';
/** A long Legal form uses the current page host; short tasks use the same shared overlay family. */
export function LegalTask({title,page=false,form,busy=false,pending=false,saved=false,onSavedEnd,disabledReason,action,onClose,onSubmit,children,danger=false}:{title:string;page?:boolean;form:StandardFormHandle;busy?:boolean;pending?:boolean;saved?:boolean;onSavedEnd?:()=>void;disabledReason?:string;action:string;onClose:()=>void;onSubmit:()=>Promise<boolean>;children:ReactNode;danger?:boolean}){
 const t=useT(),blocked=busy||pending,close=()=>{if(!blocked){if(saved)onSavedEnd?.();else onClose();}};
 const props:OverlayProps={open:true,title,onClose:close,closeBlocked:blocked,primary:{label:action,busy,result:saved?'saved':undefined,onResultEnd:onSavedEnd,tone:danger?'danger':undefined,disabledReason:pending?t('أكمل الملف المختار أو أزله أولاً.','Finish the selected file or remove it first.'):disabledReason,onClick:async()=>{await onSubmit();}},secondary:{label:t('رجوع','Back'),onClick:close,disabledReason:blocked?t('انتظر اكتمال الإجراء أو الملف.','Wait for the action or file to finish.'):undefined},children:<StandardForm form={form} className="legal-form" onSubmit={()=>{void onSubmit();}}>{children}</StandardForm>};
 return page?<TaskPage {...props}/>:<Overlay {...props}/>;
}
