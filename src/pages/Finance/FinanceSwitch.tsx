/** Workspace routing keeps the original switch call; an unknown reply is recovered by reading its state. */
import {useEffect,useRef,useState} from 'react';
import type {FinanceSettings} from '@/lib/finance/api';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {Overlay} from '@/components/ui/standard/Overlay';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {financeMay} from './designForms';
import {FinanceReceiptFailure,financeRetry,useFinanceReceipt} from './receiptDesign';
import {useFinApi,useT} from './parts';
export function FinanceSwitch({settings,onDone}:{settings:FinanceSettings;onDone:()=>Promise<boolean>}){
 const api=useFinApi(),t=useT(),form=useStandardForm(),[off,setOff]=useState(false),[reason,setReason]=useState(''),[acknowledged,setAcknowledged]=useState<boolean|null>(null),target=useRef(settings.enabled);
 const allowed=()=>settings.can.settings&&financeMay('finance.settings');
 const command=useFinanceReceipt<unknown>(allowed,async()=>{setAcknowledged(target.current);setOff(false);setReason('');await onDone();});
 useEffect(()=>{if(acknowledged!==null&&settings.enabled===acknowledged)setAcknowledged(null);},[settings.enabled,acknowledged]);
 const request=async(on:boolean)=>{
  if(command.busy||command.uncertain||acknowledged!==null||!allowed()||!on&&!form.check())return false;
  target.current=on;const why=on?null:reason.trim();
  return command.run(()=>api.switchFinance(on,why),async()=>{const current=await api.settings();if(current.enabled!==on)throw new UserFacingError(t('لم تتأكد حالة المالية المطلوبة. إعادة المحاولة تقرأ فقط.','The requested Finance state is not confirmed. Retry only reads.'));return current;});
 };
 const enabled=acknowledged??settings.enabled;
 const blocked=acknowledged!==null?t('سُجّل التغيير؛ حدّث قراءة الإعدادات.','The change was recorded; refresh settings.'):command.uncertain?t('تحقق من النتيجة السابقة أولاً.','Check the previous result first.'):!allowed()?t('تحتاج صلاحية إعدادات المالية.','Finance settings permission is required.'):undefined;
 const failure=<FinanceReceiptFailure command={command} retry={()=>financeRetry(()=>request(target.current))}/>;
 return <><div className="finance-control-actions"><StatusChip tone={enabled?'success':'quiet'}>{enabled?t('المالية تعمل','Finance is on'):t('المالية متوقفة','Finance is off')}</StatusChip><p>{t('عند الإيقاف تُسجّل الجهات المرسِلة موافقات المالية خارج التطبيق مع تاريخها.',"While off, the sending workspaces record Finance's approvals from outside the app, with their date.")}</p>
 {enabled?<Button tone="secondary" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={acknowledged!==null?blocked:!allowed()?blocked:undefined} onClick={()=>setOff(true)}>{t('إيقاف المالية','Switch Finance off')}</Button>:<Button tone="secondary" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={blocked} onClick={async()=>{await request(true);}}>{t('تشغيل المالية','Switch Finance on')}</Button>}
 {!off&&failure}</div>
 <Overlay open={off} title={t('إيقاف المالية','Switch Finance off')} closeBlocked={command.busy} onClose={()=>{if(!command.busy)setOff(false);}} primary={{label:t('إيقاف المالية','Switch Finance off'),tone:'danger',busy:command.busy,disabledReason:blocked,onClick:async()=>{await request(false);}}} secondary={{label:t('تراجع','Back'),initialFocus:true,disabledReason:command.busy?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined,onClick:()=>{if(!command.busy)setOff(false);}}}><StandardForm form={form} className="finance-controls-form" onSubmit={()=>{void request(false);}}>{failure}<p>{t('تتوقف موافقات المالية داخل التطبيق. تُسجّل الجهات المرسِلة الموافقات الخارجية بإثبات مؤرخ؛ لا تختفي تلك الإثباتات عند إعادة التشغيل.','In-app Finance approvals stop. Sending workspaces record outside approvals with dated evidence; those records remain when Finance is switched back on.')}</p><TextField label={t('سبب الإيقاف','Why it is switched off')} required maxLength={500} value={reason} disabled={command.busy||command.uncertain||acknowledged!==null} onChange={setReason} validate={value=>value.trim().length>=3?undefined:t('اكتب 3 أحرف على الأقل.','Write at least 3 characters.')}/></StandardForm></Overlay></>;
}
