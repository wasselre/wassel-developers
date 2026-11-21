/** Settings use the original partial-patch API. An absent response is resolved with a read, never a blind retry. */
import { useContext, useEffect, useRef, useState } from 'react';
import { HrApiContext, type Row } from '@/lib/hr/api';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { confirmedHrRefusal, hrMay, hrRetry, useHrPageCommand } from './availabilityDesign';
export function useHrSettingsWrite(allowed: () => boolean, onSaved: (row: Row) => void, onBusy: (busy: boolean) => void) {
  const api = useContext(HrApiContext), ar = useStandardLanguage() === 'ar', command = useHrPageCommand(() => allowed() && hrMay('hr.settings'));
  const [uncertain, setUncertain] = useState(false), [unsaved, setUnsaved] = useState(false);
  const pending = useRef<{patch:Row;enabled:boolean|null;reason:string|null}|null>(null), uncertainIntent=useRef(false), active=useRef(false), canonical=useRef<Row|null>(null);
  const latest = useRef({ onSaved, onBusy }); latest.current = { onSaved, onBusy };
  useEffect(() => { latest.current.onBusy(command.busy); return () => latest.current.onBusy(false); }, [command.busy]);
  const save = async (patch:Row,enabled:boolean|null=null,reason:string|null=null) => {
    if(active.current)return false;
    active.current=true;
    try{return await command.run(async()=>{
      if(uncertainIntent.current&&pending.current){
        const current=await api.settings(),intent=pending.current;
        if(!Object.entries(intent.patch).every(([key,value])=>JSON.stringify(current[key])===JSON.stringify(value))||intent.enabled!=null&&current.enabled!==intent.enabled||intent.enabled===false&&intent.reason!=null&&(current.switch as Row|null)?.reason!==intent.reason)throw new UserFacingError(ar?'لم تتأكد النتيجة بعد. راجع الإعداد والسجل؛ إعادة المحاولة تقرأ فقط.':'The result is still not confirmed. Check the setting and history; retry only reads.');
        uncertainIntent.current=false;setUncertain(false);setUnsaved(false);pending.current=null;return current;
      }
      pending.current={patch,enabled,reason};setUnsaved(true);
      try{const result=await api.saveSettings(patch,enabled,reason);setUnsaved(false);pending.current=null;return result;}
      catch(error){if(!confirmedHrRefusal(error)){uncertainIntent.current=true;setUncertain(true);}throw error;}
    },result=>{canonical.current=result;latest.current.onSaved(result);});}
    finally{active.current=false;}
  };
  return {...command,uncertain,unsaved,save,isBusy:()=>active.current,isUncertain:()=>uncertainIntent.current,snapshot:()=>canonical.current,retry:()=>hrRetry(()=>pending.current?save(pending.current.patch,pending.current.enabled,pending.current.reason):Promise.resolve(false))};
}
/** Read receipts and current server values decide whether Undo is already complete; rendering timing does not. */
export async function settingsUndoCommand(live:{current:ReturnType<typeof useHrSettingsWrite>|null},message:string){
 let command=live.current;
 if(!command||command.isBusy())throw new UserFacingError(message);
 if(command.isUncertain()){await command.retry();command=live.current;}
 if(!command||command.isBusy()||command.isUncertain())throw new UserFacingError(message);
 return command;
}
export function SettingsSaveState({ command }: { command: ReturnType<typeof useHrSettingsWrite> }) {
  const ar = useStandardLanguage() === 'ar';
  return <div className="hr-availability-section"><span role="status" className="hr-availability-metadata">{command.busy ? ar ? 'جارٍ الحفظ…' : 'Saving…' : command.saved ? ar ? 'تم الحفظ' : 'Saved' : command.unsaved ? ar ? 'لم تُحفظ التغييرات بعد.' : 'Changes are not saved yet.' : ar ? 'تُحفظ التغييرات تلقائياً.' : 'Changes save automatically.'}</span>{command.unsaved && !command.error && !command.busy && <Button tone="quiet" onClick={command.retry}>{ar ? 'إعادة المحاولة' : 'Try again'}</Button>}{command.error && <FailureBanner message={command.uncertain ? ar ? 'لم يتأكد الحفظ. إعادة المحاولة تقرأ الإعدادات دون تكرار التغيير.' : 'Saving was not confirmed. Retry reads the settings without repeating the change.' : command.error} attempt={command.attempt} onClose={command.closeError} onRetry={command.retry} />}</div>;
}
